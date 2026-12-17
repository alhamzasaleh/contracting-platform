import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";

/**
 * His VAT on his own page (piece 2d, Abdulaziz's sheet, Dec 2026): `subcontractor_portal_view` carries what he
 * needs to see his account with VAT — and nothing more (criterion 19: the keys are an allow-list). Never his
 * invoice's review state, our recount, Qoyod, closed quarters, staff notes, client prices or our costs.
 */
let owner: string, fin: string, org: string, contract: string, sub: string, subNumber: string, g: string, t: string;
const VAT = "300000000000003";
const token = () => randomBytes(12).toString("base64url");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007701");
  fin = await createUser("966500007702");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org portal VAT') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, fin]);
    await q("update public.organizations set legal_name = 'مؤسسة لاست كوت', vat_number = '311111111111113', cr_number = '7012345678', address = 'حي النرجس، الرياض' where id = $1", [org]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511117981','1099999998') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',50000,50000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date - 30,60,50000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,50000,'custom')", [org, contract]);
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '30 days' where id = $1", [contract]));
  const s = await as({ userId: owner }, async (q) =>
    (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since, phone) values ($1,'مؤسسة الجبس',$2,current_date - 40, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id, number", [org, VAT])).rows[0]);
  sub = s.id;
  subNumber = s.number;
  g = await as({ userId: owner }, async (q) =>
    (await q<{ id: string }>(
      "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'أسقف','per_m2',15,400,'weekly',false,false) returning id",
      [org, sub, contract],
    )).rows[0].id);
  await as({ userId: owner }, async (q) => {
    for (const [m2, d] of [[150, 20], [100, 15], [150, 10]] as const)
      await q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount, note) values ($1,$2,current_date - $3::int,$4,0,'ملاحظة داخلية')", [org, g, d, m2]);
  });
  await as({ userId: fin }, async (q) => {
    await q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number, note) values ($1,$2,current_date - 14,3000,'transfer','INV-7781','ملاحظة')", [org, g]);
    await q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date - 5,3900,'transfer')", [org, g]);
  });
  t = token();
  await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [sub, hash(t)]));
});
afterAll(closePool);

type View = {
  org: Record<string, unknown>;
  vat_rate: number;
  buyer: Record<string, unknown>;
  subcontractor: Record<string, unknown>;
  agreements: (Record<string, unknown> & {
    work: Record<string, unknown>[];
    payments: Record<string, unknown>[];
  })[];
};
const view = () => as("service_role", async (q) => (await q<{ v: View }>("select public.subcontractor_portal_view($1,$2) as v", [subNumber, t])).rows[0].v);
const keys = (o: Record<string, unknown>) => Object.keys(o).sort();

describe("his page carries his VAT (2d)", () => {
  it("returns exactly the allowed keys (criterion 19)", async () => {
    // filled values that must never reach him: our recount and his invoice's review state
    await asAdmin((q) => q("update public.subcontractor_payments set invoice_review = true, invoice_vat_now = 1 where agreement_id = $1", [g]));
    const v = await view();
    expect(keys(v)).toEqual(["agreements", "buyer", "expires_at", "org", "payday", "subcontractor", "vat_rate"].sort());
    expect(keys(v.org)).toEqual(["bank_account_name", "bank_iban", "bank_name", "brand", "id", "legal_name", "logo_path", "name", "phone"].sort());
    expect(keys(v.buyer)).toEqual(["address", "city", "cr_number", "legal_name", "name", "vat_number"].sort());
    expect(keys(v.subcontractor)).toEqual(["name", "number", "vat_number", "vat_since", "vat_since_estimated"].sort());
    expect(keys(v.agreements[0])).toEqual(
      // piece 5ب: its number, his signature state, what changed after he signed, his warranty once signed
      ["basis", "changed", "city", "client", "contract", "created_at", "credit_expected", "credit_notes", "district", "dues", "id", "number", "offsets", "payments", "price_includes_vat", "quantity_m2", "rate", "refunds", "schedule", "scope", "sign", "status", "taken", "title", "vat_review", "warranty", "work"].sort(),
    );
    for (const w of v.agreements[0].work) expect(keys(w)).toEqual(["amount", "net", "percent", "quantity_m2", "raises", "recorded", "vat", "work_date"].sort());
    for (const p of v.agreements[0].payments)
      expect(keys(p)).toEqual(["amount", "at", "estimated", "invoice_date", "invoice_number", "method", "number", "paid_on", "proof", "taxable", "vat"].sort());
    const all = JSON.stringify(v);
    for (const bad of ["invoice_review", "invoice_vat_now", "invoice_vat_estimate", "ملاحظة", "966511117981", "1099999998"]) expect(all).not.toContain(bad);
  });

  it("A: 400 m² × 15 before VAT — lines, vouchers and the basis (criteria 1–3)", async () => {
    const v = await view();
    expect(Number(v.vat_rate)).toBe(15);
    expect(v.subcontractor.vat_number).toBe(VAT);
    expect(v.subcontractor.vat_since_estimated).toBe(false);
    const a = v.agreements[0];
    expect(a.price_includes_vat).toBe(false);
    expect(a.vat_review).toBe(false);
    expect(a.work.map((w) => [Number(w.net), Number(w.vat), Number(w.amount)])).toEqual([
      [2250, 337.5, 2587.5],
      [1500, 225, 1725],
      [2250, 337.5, 2587.5],
    ]);
    const [p1, p2] = a.payments;
    expect([Number(p1.vat), p1.invoice_number, p1.estimated]).toEqual([391.3, "INV-7781", false]);
    // his invoice's VAT on a fully taxable voucher: all of it is taxable — never 2,999.97 worked back from
    // the rounded VAT (Munira, 2d: «الخاضع للضريبة 2,999.97» contradicted his invoice)
    expect([Number(p1.taxable), Number(p2.taxable)]).toEqual([3000, 3900]);
    expect([Number(p2.vat), p2.invoice_number, p2.estimated]).toEqual([508.7, null, true]);
    expect(v.buyer).toMatchObject({ legal_name: "مؤسسة لاست كوت", vat_number: "311111111111113", cr_number: "7012345678", address: "حي النرجس، الرياض" });
  });

  it("a voucher without VAT is never «estimated» (criterion 18)", async () => {
    const s2 = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'عمالة يومية', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id, number", [org])).rows[0]);
    const g2 = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule, auto_progress) values ($1,$2,$3,'دهان','lump',1000,'weekly',false) returning id", [org, s2.id, contract])).rows[0].id);
    await as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,400,'cash')", [org, g2]));
    const t2 = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [s2.id, hash(t2)]));
    const v = await as("service_role", async (q) => (await q<{ v: View }>("select public.subcontractor_portal_view($1,$2) as v", [s2.number, t2])).rows[0].v);
    expect(v.subcontractor.vat_number).toBeNull();
    expect([Number(v.agreements[0].payments[0].vat), v.agreements[0].payments[0].estimated]).toEqual([0, false]);
  });

  it("typing his invoice with the VAT we estimated never moves the taxable part (Munira, 2d)", async () => {
    // registered after part of the work: 200 m² before, then a voucher partly taxable
    const s3 = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since, phone) values ($1,'ورشة الدقة','300765432100003',current_date - 3, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id);
    const g3 = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>(
        "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'دهان','per_m2',10,300,'weekly',false,false) returning id",
        [org, s3, contract],
      )).rows[0].id);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,current_date - 4,123.481,0)", [org, g3]));
    const id = await as({ userId: fin }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date - 1,2654.81,'cash') returning id", [org, g3])).rows[0].id);
    const read = () => as({ userId: fin }, async (q) => (await q<{ taxable: string; vat: string }>("select taxable, vat from public.subcontractor_payments where id = $1", [id])).rows[0]);
    const before = await read();
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1,'INV-55',$2,null)", [id, Number(before.vat)]));
    const after = await read();
    // the advance beyond 1,234.80 of untaxed work: 1,420.01 — before and after his invoice
    expect([Number(before.taxable), Number(after.taxable), Number(after.vat)]).toEqual([1420.01, 1420.01, Number(before.vat)]);
  });

  it("a voucher covering two work lines whose VAT was rounded line by line stays fully taxable (Munira, 2d round 2)", async () => {
    // 12.35 / m² before VAT: 50.7 m² (626.15 + 93.92) and 59.5 m² (734.83 + 110.22) = 1,565.12 with VAT 204.14;
    // 1,565.12 alone would give 204.15 — the base is never worked back from the VAT
    const s4 = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since, phone) values ($1,'مقاول خطين','300000000000103',current_date - 40, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id);
    const g4 = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>(
        "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'دهان','per_m2',12.35,300,'weekly',false,false) returning id",
        [org, s4, contract],
      )).rows[0].id);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,current_date - 20,50.7,0), ($1,$2,current_date - 10,59.5,0)", [org, g4]));
    const id = await as({ userId: fin }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,1565.12,'transfer') returning id", [org, g4])).rows[0].id);
    const read = () => as({ userId: fin }, async (q) => (await q<{ taxable: string; vat: string }>("select taxable, vat from public.subcontractor_payments where id = $1", [id])).rows[0]);
    const before = await read();
    expect([Number(before.taxable), Number(before.vat)]).toEqual([1565.12, 204.14]);
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1,'A-1',204.14,null)", [id]));
    const after = await read();
    expect([Number(after.taxable), Number(after.vat)]).toEqual([1565.12, 204.14]);
  });

  it("his invoice's VAT a halala off our lines' rounding keeps the covered part, and the next voucher keeps its own (Munira, 2d round 3)", async () => {
    // 100 m² before his registration (1,235, no VAT), then 50.7 + 59.5 m² after it (1,565.12 with VAT 204.14).
    // His system writes 15% of the net we told him (1,360.98) = 204.15: the untaxed part stays 1,235.00, and a
    // second voucher covering 40 m² exactly (494 + 74.10) stays fully taxable at 568.10 with 74.10.
    const s5 = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since, phone) values ($1,'مقاول مختلط','300000000000203',current_date - 15, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id);
    const g5 = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>(
        "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'دهان','per_m2',12.35,400,'weekly',false,false) returning id",
        [org, s5, contract],
      )).rows[0].id);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,current_date - 30,100,0), ($1,$2,current_date - 10,50.7,0), ($1,$2,current_date - 5,59.5,0)", [org, g5]));
    const p1 = await as({ userId: fin }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,2800.12,'transfer') returning id", [org, g5])).rows[0].id);
    const read = (id: string) => as({ userId: fin }, async (q) => {
      const r = (await q<{ taxable: string; vat: string }>("select taxable, vat from public.subcontractor_payments where id = $1", [id])).rows[0];
      return [Number(r.taxable), Number(r.vat)];
    });
    expect(await read(p1)).toEqual([1565.12, 204.14]);
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1,'A-1',204.15,null)", [p1]));
    expect(await read(p1)).toEqual([1565.12, 204.15]);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,current_date - 2,40,0)", [org, g5]));
    const p2 = await as({ userId: fin }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,568.10,'transfer') returning id", [org, g5])).rows[0].id);
    expect(await read(p2)).toEqual([568.10, 74.10]);
    expect(await read(p1)).toEqual([1565.12, 204.15]);
    // correcting his invoice later never takes more than the amount holds (Munira, round 5: after 365.23 —
    // the whole amount's VAT — 389.40 passed, 15 % of the stored part's net against the work's VAT)
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1,'A-1',365.23,null)", [p1]));
    await expect(as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1,'A-1',389.40,null)", [p1]))).rejects.toThrow(/invalid invoice vat/);
  });

  it("his invoice may carry the covered work's VAT rounded upward — 15% of the net we told him, or his lines' own VAT (Munira, 2d round 4)", async () => {
    const mk = async (name: string, vatNo: string) => {
      const s6 = await as({ userId: owner }, async (q) =>
        (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since, phone) values ($1,$2,$3,current_date - 40, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org, name, vatNo])).rows[0].id);
      return as({ userId: owner }, async (q) =>
        (await q<{ id: string }>(
          "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'دهان','per_m2',12.35,300,'weekly',false,false) returning id",
          [org, s6, contract],
        )).rows[0].id);
    };
    const read = (id: string) => as({ userId: fin }, async (q) => {
      const r = (await q<{ taxable: string; vat: string }>("select taxable, vat from public.subcontractor_payments where id = $1", [id])).rows[0];
      return [Number(r.taxable), Number(r.vat)];
    });
    // 1) a fully taxable voucher of 1,000 carries 130.43; his system writes 15% of 869.57 = 130.44
    const ga = await mk("مقاول ألف", "300000000000303");
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,current_date - 20,50.7,0), ($1,$2,current_date - 10,59.5,0)", [org, ga]));
    const pa = await as({ userId: fin }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,1000,'transfer') returning id", [org, ga])).rows[0].id);
    expect(await read(pa)).toEqual([1000, 130.43]);
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1,'B-1',130.44,null)", [pa]));
    expect(await read(pa)).toEqual([1000, 130.44]);
    // 2) two lines of 30 m² (55.58 VAT each): a voucher of 852.16 carries 111.16, typed at once with the payment
    const gb = await mk("مقاول باء", "300000000000403");
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,current_date - 20,30,0), ($1,$2,current_date - 10,30,0)", [org, gb]));
    const pb = await as({ userId: fin }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number, invoice_vat) values ($1,$2,current_date,852.16,'transfer','C-1',111.16) returning id", [org, gb])).rows[0].id);
    expect(await read(pb)).toEqual([852.16, 111.16]);
    // beyond rounding is still refused
    await expect(as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1,'C-1',111.30,null)", [pb]))).rejects.toThrow(/invalid invoice vat/);
  });

  it("a bill that stopped on «vat_split» never reached Qoyod: his invoice can still be corrected (Munira, 2d round 7)", async () => {
    const s7 = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since, phone) values ($1,'مقاول قيود','300000000000503',current_date - 40, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id);
    const g7 = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>(
        "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'دهان','per_m2',12.35,300,'weekly',false,false) returning id",
        [org, s7, contract],
      )).rows[0].id);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,current_date - 20,50.7,0), ($1,$2,current_date - 10,59.5,0)", [org, g7]));
    const id = await as({ userId: fin }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,current_date,1565.12,'transfer','D-1') returning id", [org, g7])).rows[0].id);
    await asAdmin((q) => q("insert into public.qoyod_sync_jobs (organization_id, kind, entity_type, entity_id, ref, status, first_claimed_at, last_error) values ($1,'bill','subcontractor_payment',$2,$3,'failed',now(),'vat_split: 204.14 on 1565.12')", [org, id, "sb:" + id]));
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1,'D-1',204.15,null)", [id]));
    const r = await as({ userId: fin }, async (q) => (await q<{ vat: string }>("select vat from public.subcontractor_payments where id = $1", [id])).rows[0]);
    expect(Number(r.vat)).toBe(204.15);
  });
});
