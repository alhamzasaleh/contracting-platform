import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * Transfer receipts from the client page (owner, Nov 2026): after transferring, the client uploads the
 * bank's receipt for a payment asked for. It never records the payment by itself (receipts are easy to
 * fake): finance is told, checks the bank, then confirms — which records the money exactly like
 * «تسجيل استلام» — or rejects it with a reason the client reads on his page.
 */
let owner: string, viewer: string, fin: string, org: string, client: string;
const IBAN = "SA0380000000608010167519";
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const PAY = JSON.stringify([
  { label: "عند التوقيع", percent: 40, due_event: "signing" },
  { label: "عند التسليم", percent: 60, due_event: "handover" },
]);

type Ctx = { id: string; number: string; payment: string; org: string };

async function acceptedContract(letter: string): Promise<Ctx> {
  const qt = await as({ userId: owner }, async (q: Q) => {
    const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id, number", [org, client]);
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}','{\"workTypes\":[]}',10000,0,0,10000)", [org, r.rows[0].id]);
    await q("select public.issue_quote($1, current_date + 7)", [r.rows[0].id]);
    return r.rows[0];
  });
  await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok(letter))]));
  const c = await as({ userId: owner }, (q) => q<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date + 5, 20, 6, null, $2::jsonb) as r", [qt.id, PAY])).then((r) => r.rows[0].r);
  await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
  await as("service_role", (q) => q("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','ua')", [c.number, tok(letter)]));
  const payment = await asAdmin((q) => q<{ id: string }>("select id from public.contract_payments where contract_id = $1 and seq = 1", [c.id])).then((r) => r.rows[0].id);
  return { ...c, payment, org };
}

const path = (c: Ctx, ext = "jpg") => `${c.org}/${c.id}/${crypto.randomUUID()}.${ext}`;
let fileNo = 0;
const add = (c: Ctx, letter: string, o: Partial<{ target: string; amount: number; date: string; reference: string | null; path: string; type: string; flags: string[]; hash: string; aiRef: string | null }> = {}) =>
  as("service_role", (q) =>
    q<{ id: string | null }>(
      "select public.portal_add_transfer_proof($1,$2,$3,$4,$5::date,$6,$7,$8,$9::jsonb,$10::text[],'1.1.1.1','ua',$11) as id",
      [
        c.number, tok(letter), o.target ?? c.payment, o.amount ?? 4000, o.date ?? new Date().toISOString().slice(0, 10), o.reference === undefined ? `FT${++fileNo}` : o.reference,
        o.path ?? path(c), o.type ?? "image/jpeg", JSON.stringify({ amount: 4000, reference: o.aiRef ?? null }), o.flags ?? [], o.hash ?? hash(`file-${++fileNo}`),
      ],
    ),
  ).then((r) => r.rows[0].id);
const flagsOf = (id: string | null) => asAdmin((q) => q<{ flags: string[] }>("select flags from public.transfer_proofs where id = $1", [id])).then((r) => r.rows[0].flags.sort());
const bank = (c: Ctx, letter: string) =>
  as("service_role", (q) => q<{ b: { due: { target: string; amount: number }[]; proofs: { target: string; status: string; reason: string | null; amount: number; label: string; recorded: boolean | null }[] } }>("select public.portal_bank($1,$2) as b", [c.number, tok(letter)])).then((r) => r.rows[0].b);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009601");
  viewer = await createUser("966500009602");
  fin = await createUser("966500009603");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer'), ($1,$3,'finance')", [org, viewer, fin]);
    await q("update public.organizations set bank_name = 'البنك الأهلي', bank_account_name = 'مؤسسة لاست كوت', bank_iban = $2 where id = $1", [org, IBAN]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511119601','1000000008') returning id", [org])).rows[0].id;
  });
});
afterAll(closePool);

describe("the client uploads a transfer receipt", () => {
  it("for a payment asked for: kept pending, finance told, the payment untouched", async () => {
    const c = await acceptedContract("a");
    const id = await add(c, "a");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const p = await asAdmin((q) => q<{ status: string; paid_amount: string | null }>("select status, paid_amount from public.contract_payments where id = $1", [c.payment])).then((r) => r.rows[0]);
    expect(p.status).toBe("requested");
    expect(p.paid_amount).toBeNull();
    const n = await asAdmin((q) => q<{ user_id: string; link: string }>("select user_id, link from public.notifications where kind = 'transfer_proof' and organization_id = $1", [org])).then((r) => r.rows);
    // finance.manage only (owner + finance), never the viewer; the link opens the payments card
    expect(n.map((x) => x.user_id).sort()).toEqual([owner, fin].sort());
    expect(n.map((x) => x.link)).toEqual([`/projects/${c.number}?tab=payments#payments`, `/projects/${c.number}?tab=payments#payments`]);
    // the client sees it waiting on his page, next to the payment it is for
    const b = await bank(c, "a");
    expect(b.due[0].target).toBe(c.payment);
    // named after its payment, also once that payment is paid and no longer due
    expect(b.proofs).toEqual([expect.objectContaining({ target: c.payment, status: "pending", amount: 4000, reason: null, label: "عند التوقيع", seq: 1, due_event: "signing", name: "عند التوقيع" })]);
    // the client page's upload is written in the audit log as the client's own action
    const audit = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.audit_log where action = 'client_transfer_proof' and record_id = $1", [id])).then((r) => r.rows[0].n);
    expect(audit).toBe(1);
  });

  it("refused: a wrong token, a payment not asked for, a file outside the contract's folder, silly amounts and dates", async () => {
    const c = await acceptedContract("b");
    expect(await add(c, "x")).toBeNull();
    const later = await asAdmin((q) => q<{ id: string }>("select id from public.contract_payments where contract_id = $1 and seq = 2", [c.id])).then((r) => r.rows[0].id);
    await expectDenied(add(c, "b", { target: later }), /nothing due/);
    await expectDenied(add(c, "b", { path: `${org}/${crypto.randomUUID()}/${crypto.randomUUID()}.jpg` }), /invalid/);
    await expectDenied(add(c, "b", { path: `${org}/${c.id}/../x.jpg` }), /invalid/);
    await expectDenied(add(c, "b", { amount: 0 }), /invalid/);
    await expectDenied(add(c, "b", { date: "2020-01-01" }), /invalid/);
    await expectDenied(add(c, "b", { type: "text/html" }), /invalid/);
    // a payment of another contract is never this link's
    const other = await acceptedContract("c");
    await expectDenied(add(c, "b", { target: other.payment }), /nothing due/);
  });

  it("only known flags are kept; a reference used on another receipt and an amount over what is left are flagged", async () => {
    const c = await acceptedContract("d");
    const first = await add(c, "d", { reference: "DUP-77", amount: 1000, flags: ["iban_differs", "<script>"] });
    const second = await add(c, "d", { reference: " dup77 ", amount: 9000 });
    expect(await flagsOf(first)).toEqual(["iban_differs"]);
    // the same reference written another way (case, dashes, spaces) is the same transfer
    expect(await flagsOf(second)).toEqual(["duplicate_reference", "over_due"]);
  });

  it("the same transfer can't pass twice unnoticed: same file, the AI's reference, a reference already recorded by hand", async () => {
    const c = await acceptedContract("dd");
    const h = hash("one-receipt-photo");
    await add(c, "dd", { reference: null, hash: h, amount: 100 });
    // the same photo again, the reference left blank: still caught by the file
    expect(await flagsOf(await add(c, "dd", { reference: null, hash: h, amount: 100 }))).toEqual(["duplicate_file"]);
    // blank typed reference, but the AI read one already on another receipt
    await add(c, "dd", { reference: "RJ-5501", amount: 100 });
    expect(await flagsOf(await add(c, "dd", { reference: null, aiRef: "RJ5501", amount: 100 }))).toEqual(["duplicate_reference"]);
    // a reference finance recorded by hand on a receipt voucher
    const other = await acceptedContract("de");
    await as({ userId: fin }, (q) => q("select public.record_client_payment($1, current_date, 1000, 'transfer', 'ALINMA-9001')", [other.payment]));
    expect(await flagsOf(await add(c, "dd", { reference: "alinma 9001", amount: 100 }))).toEqual(["duplicate_reference"]);
  });

  it("at most 5 receipts waiting per contract (a page can't flood finance)", async () => {
    const c = await acceptedContract("e");
    for (let i = 0; i < 5; i++) await add(c, "e", { reference: `R${i}` });
    await expectDenied(add(c, "e", { reference: "R9" }), /too many/);
  });
});

describe("before reading a receipt (AI costs money; the page is public)", () => {
  const ctx = (c: Ctx, letter: string) =>
    as("service_role", (q) => q<{ x: { allow_read: boolean; pending: number } | null }>("select public.portal_transfer_context($1,$2,null) as x", [c.number, tok(letter)])).then((r) => r.rows[0].x);
  it("only with something to pay, under 5 waiting, and at most 15 readings a day per contract", async () => {
    const c = await acceptedContract("r");
    expect((await ctx(c, "r"))!.allow_read).toBe(true);
    for (let i = 0; i < 15; i++) {
      await as("service_role", (q) => q("select public.portal_keep_transfer_read($1,$2,$3,'{\"failed\":true}'::jsonb)", [c.number, tok("r"), hash(`read-${i}`)]));
    }
    expect((await ctx(c, "r"))!.allow_read).toBe(false);
    // nothing asked for: no reading at all
    const p = await acceptedContract("s");
    await as({ userId: fin }, (q) => q("select public.record_client_payment($1, current_date, 4000, 'transfer', null)", [p.payment]));
    expect((await ctx(p, "s"))!.allow_read).toBe(false);
  });
});

describe("staff check it", () => {
  it("finance sees it; a viewer and another organization don't; nobody writes it directly", async () => {
    const c = await acceptedContract("f");
    const id = await add(c, "f");
    expect((await as({ userId: fin }, (q) => q("select id from public.transfer_proofs where id = $1", [id]))).rowCount).toBe(1);
    expect((await as({ userId: viewer }, (q) => q("select id from public.transfer_proofs where id = $1", [id]))).rowCount).toBe(0);
    await expectDenied(as({ userId: owner }, (q) => q("update public.transfer_proofs set status = 'confirmed' where id = $1", [id])));
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.transfer_proofs (organization_id, contract_id, payment_id, amount, transfer_date, file_path, file_type) values ($1,$2,$3,1,current_date,'x','image/jpeg')", [org, c.id, c.payment])));
    await expectDenied(as({ userId: viewer }, (q) => q("select public.confirm_transfer_proof($1, true, current_date, 4000, null)", [id])), /not allowed/);
  });

  it("confirming records the money like «تسجيل استلام» (receipt voucher), once", async () => {
    const c = await acceptedContract("g");
    const id = await add(c, "g");
    const res = await as({ userId: fin }, (q) => q<{ r: string }>("select public.confirm_transfer_proof($1, true, current_date, 4000, 'FT123') as r", [id])).then((r) => r.rows[0].r);
    expect(res).toBe("paid");
    const p = await asAdmin((q) => q<{ status: string; paid_amount: string; paid_method: string }>("select status, paid_amount, paid_method from public.contract_payments where id = $1", [c.payment])).then((r) => r.rows[0]);
    expect(p).toEqual({ status: "paid", paid_amount: "4000.00", paid_method: "transfer" });
    const rv = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.client_receipts where payment_id = $1", [c.payment])).then((r) => r.rows[0].n);
    expect(rv).toBe(1);
    const proof = await asAdmin((q) => q<{ status: string; recorded: boolean; decided_by: string }>("select status, recorded, decided_by from public.transfer_proofs where id = $1", [id])).then((r) => r.rows[0]);
    expect(proof).toEqual({ status: "confirmed", recorded: true, decided_by: fin });
    await expectDenied(as({ userId: fin }, (q) => q("select public.confirm_transfer_proof($1, true, current_date, 4000, null)", [id])), /not pending/);
    expect((await bank(c, "g")).proofs[0].status).toBe("confirmed");
  });

  it("a payment already recorded another way: close the receipt without recording again", async () => {
    const c = await acceptedContract("h");
    const id = await add(c, "h");
    await as({ userId: fin }, (q) => q("select public.record_client_payment($1, current_date, 4000, 'transfer', null)", [c.payment]));
    // recording again would be refused — closing it records nothing
    await expectDenied(as({ userId: fin }, (q) => q("select public.confirm_transfer_proof($1, true, current_date, 4000, null)", [id])), /already paid|recorded since/);
    expect(await as({ userId: fin }, (q) => q<{ r: string }>("select public.confirm_transfer_proof($1, false, null, null, null) as r", [id])).then((r) => r.rows[0].r)).toBe("closed");
    const rv = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.client_receipts where payment_id = $1", [c.payment])).then((r) => r.rows[0].n);
    expect(rv).toBe(1);
  });

  it("money recorded on the payment after the receipt came: confirming is refused (it may be this transfer) — close it instead", async () => {
    const c = await acceptedContract("hh");
    const id = await add(c, "hh", { amount: 1000 });
    // finance saw it in the bank and recorded it from the usual dialog; 3,000 still left on the payment
    await as({ userId: fin }, (q) => q("select public.record_client_payment($1, current_date, 1000, 'transfer', null)", [c.payment]));
    await expectDenied(as({ userId: fin }, (q) => q("select public.confirm_transfer_proof($1, true, current_date, 1000, null)", [id])), /recorded since/);
    expect(await as({ userId: fin }, (q) => q<{ r: string }>("select public.confirm_transfer_proof($1, false, null, null, null) as r", [id])).then((r) => r.rows[0].r)).toBe("closed");
    const paid = await asAdmin((q) => q<{ paid_amount: string }>("select paid_amount from public.contract_payments where id = $1", [c.payment])).then((r) => r.rows[0].paid_amount);
    expect(paid).toBe("1000.00");
    // the client sees it confirmed, recorded before
    expect((await bank(c, "hh")).proofs[0]).toEqual(expect.objectContaining({ status: "confirmed", recorded: false }));
  });

  it("rejecting needs a reason the client reads; he can then upload another", async () => {
    const c = await acceptedContract("i");
    const id = await add(c, "i");
    await expectDenied(as({ userId: fin }, (q) => q("select public.reject_transfer_proof($1, ' ')", [id])), /reason/);
    await as({ userId: fin }, (q) => q("select public.reject_transfer_proof($1, 'المبلغ ما وصل الحساب')", [id]));
    const b = await bank(c, "i");
    expect(b.proofs[0]).toEqual(expect.objectContaining({ status: "rejected", reason: "المبلغ ما وصل الحساب" }));
    expect(await add(c, "i", { reference: "NEW-1" })).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("additional works asked for take a receipt too (target ad:<id>), confirmed through record_addendum_payment", async () => {
    const c = await acceptedContract("j");
    const ad = await as({ userId: owner }, async (q) => {
      const a = (await q<{ id: string }>("insert into public.addenda (organization_id, contract_id, title, description, amount, vat, total) values ($1,$2,'غرفة إضافية','غرفة إضافية',2000,0,2000) returning id", [org, c.id])).rows[0].id;
      await q("select public.submit_addendum($1)", [a]);
      await q("update public.addenda set status = 'sent' where id = $1", [a]);
      return a;
    });
    await as("service_role", (q) => q("select public.portal_accept_addendum($1,$2,$3,'أبو فهد',null,'1.1.1.1','x')", [c.number, tok("j"), ad]));
    const b = await bank(c, "j");
    expect(b.due.map((d) => d.target)).toContain(`ad:${ad}`);
    const id = await add(c, "j", { target: `ad:${ad}`, amount: 2000, reference: "AD-REF" });
    expect(await as({ userId: owner }, (q) => q<{ r: string }>("select public.confirm_transfer_proof($1, true, current_date, 2000, 'AD-REF') as r", [id])).then((r) => r.rows[0].r)).toBe("paid");
    const a = await asAdmin((q) => q<{ payment_status: string }>("select payment_status from public.addenda where id = $1", [ad])).then((r) => r.rows[0]);
    expect(a.payment_status).toBe("paid");
  });

  it("a member limited to other projects neither sees nor decides it", async () => {
    const c = await acceptedContract("k");
    const id = await add(c, "k");
    await asAdmin((q) => q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, fin]));
    try {
      expect((await as({ userId: fin }, (q) => q("select id from public.transfer_proofs where id = $1", [id]))).rowCount).toBe(0);
      await expectDenied(as({ userId: fin }, (q) => q("select public.reject_transfer_proof($1, 'لا')", [id])), /not allowed/);
    } finally {
      await asAdmin((q) => q("update public.memberships set project_scope = 'all' where organization_id = $1 and user_id = $2", [org, fin]));
    }
  });
});

describe("finance is told, and reminded", () => {
  it("only members who can see the receipt (finance.manage with finance.view) are told", async () => {
    const nofv = await createUser("966500009604");
    await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, permission_overrides) values ($1,$2,'finance','{\"grant\":[],\"deny\":[\"finance.view\"]}'::jsonb)", [org, nofv]));
    const c = await acceptedContract("m");
    await add(c, "m");
    const told = await asAdmin((q) => q<{ user_id: string }>("select user_id from public.notifications where kind = 'transfer_proof' and params->>'number' = $1", [c.number])).then((r) => r.rows.map((x) => x.user_id));
    expect(told).not.toContain(nofv);
  });

  it("a receipt waiting a day or more is reminded once per step (1, 3, 7 days)", async () => {
    const c = await acceptedContract("w");
    const id = await add(c, "w");
    await asAdmin((q) => q("update public.transfer_proofs set created_at = now() - interval '26 hours' where id = $1", [id]));
    await as("service_role", (q) => q("select public.run_transfer_reminders()"));
    await as("service_role", (q) => q("select public.run_transfer_reminders()"));
    const n = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.notifications where dedupe_key like $1 and user_id = $2", [`transfer_proof:${id}:%`, owner])).then((r) => r.rows[0].n);
    expect(n).toBe(1);
    await expectDenied(as({ userId: owner }, (q) => q("select public.run_transfer_reminders()")));
  });
});

describe("staff attach the transfer proof when recording the money (owner, Dec 2026)", () => {
  const obj = (c: Ctx, ext = "jpg") => asAdmin(async (q) => {
    const name = path(c, ext);
    await q("insert into storage.buckets (id, name, public) values ('transfer-proofs','transfer-proofs',false) on conflict do nothing");
    await q("insert into storage.objects (bucket_id, name) values ('transfer-proofs', $1)", [name]);
    return name;
  });
  const record = (user: string, target: string, file: string, o: Partial<{ amount: number; ref: string | null; type: string; hash: string }> = {}) =>
    as({ userId: user }, (q) =>
      q<{ r: string }>("select public.record_payment_with_proof($1, current_date, $2, $3, $4, $5, $6) as r", [target, o.amount ?? 4000, o.ref === undefined ? "BANK-77" : o.ref, file, o.type ?? "image/jpeg", o.hash ?? hash(file)]),
    ).then((r) => r.rows[0].r);

  it("records the money and keeps the file as a confirmed receipt of that payment", async () => {
    const c = await acceptedContract("x");
    const file = await obj(c);
    await record(fin, c.payment, file);
    const p = await asAdmin((q) => q<{ status: string; paid_amount: string; paid_method: string }>("select status, paid_amount, paid_method from public.contract_payments where id = $1", [c.payment])).then((r) => r.rows[0]);
    expect(p.status).toBe("paid");
    expect(Number(p.paid_amount)).toBe(4000);
    expect(p.paid_method).toBe("transfer");
    const t = await asAdmin((q) => q<{ status: string; recorded: boolean; created_by: string; file_path: string; payment_id: string; by_staff: boolean }>("select status, recorded, created_by, file_path, payment_id, by_staff from public.transfer_proofs where file_path = $1", [file])).then((r) => r.rows[0]);
    expect(t).toMatchObject({ status: "confirmed", recorded: true, created_by: fin, payment_id: c.payment, by_staff: true });
    // staff's own proof never shows among the client's receipts on his page
    expect((await bank(c, "x")).proofs).toEqual([]);
    // a receipt voucher like any recorded money
    const rv = await asAdmin((q) => q<{ n: string }>("select count(*)::text as n from public.client_receipts where payment_id = $1", [c.payment])).then((r) => r.rows[0].n);
    expect(rv).toBe("1");
  });

  it("refuses a file of another contract, one not uploaded, a reused one, and a viewer", async () => {
    const c = await acceptedContract("t");
    const other = await acceptedContract("u");
    const theirs = await obj(other);
    await expectDenied(record(fin, c.payment, theirs), /invalid proof file/);
    await expectDenied(record(fin, c.payment, path(c)), /invalid proof file/);
    await expectDenied(record(fin, c.payment, await obj(c), { type: "application/pdf" }), /invalid proof file/);
    await expectDenied(record(viewer, c.payment, await obj(c)), /not allowed/);
    const used = await obj(c);
    await record(fin, c.payment, used, { amount: 1000 });
    await expectDenied(record(fin, c.payment, used, { amount: 1000, ref: "X2" }), /invalid proof file/);
  });

  it("a refused amount records nothing and keeps no receipt", async () => {
    const c = await acceptedContract("v");
    const file = await obj(c);
    await expectDenied(record(fin, c.payment, file, { amount: 999999 }), /more than|exceed|over/i);
    const n = await asAdmin((q) => q<{ n: string }>("select count(*)::text as n from public.transfer_proofs where file_path = $1", [file])).then((r) => r.rows[0].n);
    expect(n).toBe("0");
  });

  it("the same file or bank reference twice is flagged", async () => {
    const c = await acceptedContract("y");
    await record(fin, c.payment, await obj(c), { amount: 1000, hash: hash("same"), ref: "REF-9" });
    const second = await obj(c);
    await record(fin, c.payment, second, { amount: 1000, hash: hash("same"), ref: "ref 9" });
    const f = await asAdmin((q) => q<{ flags: string[] }>("select flags from public.transfer_proofs where file_path = $1", [second])).then((r) => r.rows[0].flags.sort());
    expect(f).toEqual(["duplicate_file", "duplicate_reference"]);
  });
});
