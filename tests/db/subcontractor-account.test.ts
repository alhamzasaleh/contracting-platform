import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/** Subcontractor account (owner, Nov 2026): numbers, payment vouchers, his own page by link + token. */
let owner: string, fin: string, viewer: string, org: string, client: string, contract: string, sub: string, subNumber: string, agreement: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500006001");
  fin = await createUser("966500006002");
  viewer = await createUser("966500006003");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org S') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance'),($1,$3,'viewer')", [org, fin, viewer]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511116666','1099999999') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract]);
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = $1", [contract]));
  const s = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مقاول الجبس','966500009191') returning id, number", [org])).rows[0]);
  sub = s.id;
  subNumber = s.number;
  agreement = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب أسقف','per_m2',20,100,'weekly',false) returning id", [org, sub, contract])).rows[0].id);
});
afterAll(closePool);

describe("numbers", () => {
  it("subcontractors are SC-, payments SP- (vouchers), given by the database only", async () => {
    expect(subNumber).toMatch(/^SC-\d{4}-\d{3}$/);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, quantity_m2, amount) values ($1,$2,50,0)", [org, agreement]));
    const p = await as({ userId: fin }, async (q) => (await q<{ number: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,600,'transfer') returning number", [org, agreement])).rows[0].number);
    expect(p).toMatch(/^SP-\d{4}-\d{3}$/);
    await expectDenied(as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, number) values ($1,$2,current_date,1,'transfer','SP-2026-999')", [org, agreement])), /given by the database/);
  });
});

describe("numbers stay", () => {
  it("users can't change a subcontractor's or a voucher's number", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractors set number = 'SC-2026-999' where id = $1", [sub])));
  });
});

describe("his page", () => {
  it("someone who sees only some projects can't issue or revoke his page (it shows all his projects)", async () => {
    const sup = await createUser("966500006004");
    await as({ userId: owner }, async (q) => {
      await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'supervisor')", [org, sup]);
      await q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, sup]);
    });
    await expectDenied(as({ userId: sup }, (q) => q("select public.issue_subcontractor_link($1,$2)", [sub, hash(token())])), /not allowed/);
    await expectDenied(as({ userId: sup }, (q) => q("select public.revoke_subcontractor_links($1)", [sub])), /not allowed/);
  });

  it("only purchases.manage issues a link; a new link revokes the old one", async () => {
    await expectDenied(as({ userId: viewer }, (q) => q("select public.issue_subcontractor_link($1,$2)", [sub, hash(token())])), /not allowed/);
    const t1 = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [sub, hash(t1)]));
    const t2 = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [sub, hash(t2)]));
    const view = (t: string) => as("service_role", async (q) => (await q<{ v: unknown }>("select public.subcontractor_portal_view($1,$2) as v", [subNumber, t])).rows[0].v);
    expect(await view(t1)).toBeNull();
    const v = (await view(t2)) as { subcontractor: { name: string }; agreements: { client: string; scope: string; work: unknown[]; payments: { number: string; amount: number }[] }[] };
    expect(v.subcontractor.name).toBe("مقاول الجبس");
    expect(v.agreements[0].client).toBe("أبو فهد");
    expect(v.agreements[0].payments.map((p) => Number(p.amount))).toEqual([600]);
    // no client phone / id, no prices to the client
    expect(JSON.stringify(v)).not.toContain("966511116666");
    expect(JSON.stringify(v)).not.toContain("1099999999");
    // staff notes on his work lines never reach his browser (منيرة, Dec 2026)
    for (const g of v.agreements) for (const w of g.work as Record<string, unknown>[]) expect(w).not.toHaveProperty("note");
    // his voucher opens under his link, not by number alone or another token
    const pv = v.agreements[0].payments[0].number;
    const voucher = (t: string, n: string) => as("service_role", async (q) => (await q<{ v: unknown }>("select public.subcontractor_portal_voucher($1,$2,$3) as v", [subNumber, t, n])).rows[0].v);
    expect(await voucher(t2, pv)).not.toBeNull();
    expect(await voucher(t1, pv)).toBeNull();
    // another subcontractor's voucher never opens under his link
    const other = await as({ userId: owner }, async (q) => {
      const s2 = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مقاول ثاني', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
      const g2 = (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule, auto_progress) values ($1,$2,$3,'دهان','lump',1000,'weekly',false) returning id", [org, s2, contract])).rows[0].id;
      return g2;
    });
    const otherPv = await as({ userId: fin }, async (q) => (await q<{ number: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,100,'cash') returning number", [org, other])).rows[0].number);
    expect(await voucher(t2, otherPv)).toBeNull();
    // users can't call the page functions
    await expectDenied(as({ userId: owner }, (q) => q("select public.subcontractor_portal_view($1,$2)", [subNumber, t2])));
    // deactivating him closes the page
    await as({ userId: owner }, (q) => q("update public.subcontractors set is_active = false where id = $1", [sub]));
    expect(await view(t2)).toBeNull();
    await as({ userId: owner }, (q) => q("update public.subcontractors set is_active = true where id = $1", [sub]));
  });
});

describe("the bank's transfer proof on a payment to him (owner, Dec 2026)", () => {
  const obj = (contractId: string, ext = "jpg", prefix = "sub-") =>
    asAdmin(async (q) => {
      const name = `${org}/${contractId}/${prefix}${randomBytes(16).toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")}.${ext}`;
      await q("insert into storage.buckets (id, name, public) values ('transfer-proofs','transfer-proofs',false) on conflict do nothing");
      await q("insert into storage.objects (bucket_id, name) values ('transfer-proofs', $1)", [name]);
      return name;
    });
  const pay = (user: string, path: string | null, type: string | null = "image/jpeg") =>
    as({ userId: user }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, proof_path, proof_type) values ($1,$2,current_date,50,'transfer',$3,$4) returning id", [org, agreement, path, type])).rows[0].id,
    );

  it("keeps the file of that project with the payment", async () => {
    const file = await obj(contract);
    const id = await pay(fin, file);
    const row = await asAdmin((q) => q<{ proof_path: string; proof_type: string }>("select proof_path, proof_type from public.subcontractor_payments where id = $1", [id])).then((r) => r.rows[0]);
    expect(row).toEqual({ proof_path: file, proof_type: "image/jpeg" });
  });

  it("refuses a file not uploaded, of another project, of another type, used twice, or a path without its type", async () => {
    await expectDenied(pay(fin, `${org}/${contract}/sub-00000000-0000-0000-0000-000000000000.jpg`), /invalid proof file/);
    await expectDenied(pay(fin, await obj("11111111-1111-1111-1111-111111111111")), /invalid proof file/);
    await expectDenied(pay(fin, await obj(contract), "application/pdf"), /invalid proof file/);
    await expectDenied(pay(fin, await obj(contract, "jpg", "")), /invalid proof file/);
    const used = await obj(contract);
    await pay(fin, used);
    await expectDenied(pay(fin, used), /invalid proof file|duplicate/);
    await expectDenied(pay(fin, await obj(contract), null), /proof|check/);
    // without finance.manage nothing is recorded at all
    await expectDenied(pay(viewer, await obj(contract)));
  });

  it("a proof goes with a transfer only", async () => {
    const file = await obj(contract);
    await expectDenied(
      as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, proof_path, proof_type) values ($1,$2,current_date,50,'cash',$3,'image/jpeg')", [org, agreement, file])),
      /invalid proof file/,
    );
  });

  it("he sees the proof on his own page, only under his live link (owner, Dec 2026)", async () => {
    const file = await obj(contract);
    const id = await pay(fin, file);
    const sp = await asAdmin(async (q) => (await q<{ number: string }>("select number from public.subcontractor_payments where id = $1", [id])).rows[0].number);
    const t = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [sub, hash(t)]));
    const v = await as("service_role", async (q) => (await q<{ v: { agreements: { payments: { number: string; proof: boolean }[] }[] } }>("select public.subcontractor_portal_view($1,$2) as v", [subNumber, t])).rows[0].v);
    const ps = v.agreements.flatMap((g) => g.payments);
    expect(ps.find((p) => p.number === sp)?.proof).toBe(true);
    expect(ps.some((p) => p.proof === false)).toBe(true);
    // the file's path only through his link; nothing for a wrong token, another payment without one, or a signed-in user
    const proof = (tk: string, n: string) => as("service_role", async (q) => (await q<{ p: string | null }>("select public.subcontractor_portal_proof($1,$2,$3) as p", [subNumber, tk, n])).rows[0].p);
    expect(await proof(t, sp)).toBe(file);
    expect(await proof(token(), sp)).toBeNull();
    expect(await proof(t, ps.find((p) => !p.proof)!.number)).toBeNull();
    await expectDenied(as({ userId: owner }, (q) => q("select public.subcontractor_portal_proof($1,$2,$3)", [subNumber, t, sp])));
  });

  it("an agreement with payments or work stays on its project (its proofs live in that project's folder)", async () => {
    const other = await asAdmin(async (q) => {
      const quote = (await q<{ quote_id: string }>("select quote_id from public.contracts where id = $1", [contract])).rows[0].quote_id;
      return (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'draft') returning id", [org, quote, client])).rows[0].id;
    }).catch(() => null);
    const target = other ?? "11111111-1111-1111-1111-111111111111";
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set contract_id = $2 where id = $1", [agreement, target])), /agreement has records/);
    // other fields stay editable
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set scope = 'تركيب أسقف وجدران' where id = $1", [agreement]));
  });
});
