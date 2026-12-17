import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Piece 5ج-3 (Abdulaziz's sheet, criteria 34–35): his receipt and his credit note go into the Qoyod queue held — never
 * claimed until their form is confirmed with the accountant; cancelling / removing withdraws them.
 * Example (أ) «مؤسسة الجبس الحديث», VAT-registered: 15.00 / m² before VAT on 400 m² = 6,000.00 + 900.00; paid
 * 6,900.00 with his invoice F-1207 (VAT 900.00); a measurement trimmed his work to 380 m² = 5,700.00 + 855.00,
 * so 345.00 is paid ahead. While the agreement runs, no note is expected (the next voucher takes it); once it is
 * closed, or he gives the 345.00 back, 45.00 is.
 */
let owner: string, finance: string, field: string, scoped: string, org: string;
const SUB_VAT = "300000000000003";
const TODAY = "((now() at time zone 'Asia/Riyadh')::date)";
const day = (offset: number) =>
  as({ userId: owner }, async (q) => (await q<{ d: string }>(`select (${TODAY} + $1::int)::text as d`, [offset])).rows[0].d);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007801");
  finance = await createUser("966500007802");
  field = await createUser("966500007803");
  scoped = await createUser("966500007804");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org CN Q') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]);
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]);
    await q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, scoped]);
    await q("update public.organizations set vat_number = '311111111111113' where id = $1", [org]);
  });
  // registered long before the examples
  await asAdmin(async (q) => {
    await q("set local session_replication_role = replica");
    await q(`update public.organizations set vat_since = (${TODAY} - 400)::timestamp at time zone 'Asia/Riyadh' where id = $1`, [org]);
  });
});
afterAll(closePool);

let k = 0;
async function contract() {
  const c = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو سلطان القحطاني','966511118888','1099999997') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',20000,23000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const row = (await q<{ id: string }>(`insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',${TODAY} - 60,30,23000,'sent') returning id`, [org, quote, client])).rows[0];
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,23000,'custom')", [org, row.id]);
    return row;
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '60 days' where id = $1", [c.id]));
  return c;
}
async function registeredSub(vat: string | null = SUB_VAT) {
  k++;
  const since = vat ? await day(-200) : null;
  return (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone, vat_number, vat_since) values ($1,$2,$3,$4,$5) returning id", [org, `مؤسسة الجبس الحديث ${k}`, `96655430${String(k).padStart(3, "0")}`, vat, since]))).rows[0].id;
}

/** example (أ); `closed` closes the agreement before anything else */
async function exampleA(vat: string | null = SUB_VAT) {
  const c = await contract();
  const s = await registeredSub(vat);
  const a = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'جبس','per_m2',15,400,'weekly',false,false) returning id", [org, s, c.id]))).rows[0].id;
  const w = (await as({ userId: owner }, (q) => q<{ id: string }>(`insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,${TODAY} - 20,400,0) returning id`, [org, a]))).rows[0].id;
  const p = (await as({ userId: owner }, (q) => q<{ id: string }>(`insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,${TODAY} - 15,$4,'transfer',$3) returning id`, [org, a, vat ? "F-1207" : null, vat ? 6900 : 6000]))).rows[0].id;
  await asAdmin((q) => q("update public.subcontractor_work set quantity_m2 = 380 where id = $1", [w]));
  return { c, s, a, w, p };
}
const expected = (a: string) => asAdmin(async (q) => Number((await q<{ v: string }>("select private.sub_credit_expected($1) as v", [a])).rows[0].v));
const close = (a: string) => as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'closed' where id = $1", [a]));
const note = (user: string, a: string, p: string, net: number, vat: number, number = "CN-0042", date = TODAY, key: string | null = null) =>
  as({ userId: user }, async (q) => (await q<{ id: string }>(`select public.record_sub_credit_note($1, $2, $3, ${date}, $4, $5, $6) as id`, [a, p, number, net, vat, key])).rows[0].id);
const voucher = (p: string) => asAdmin(async (q) => {
  const r = (await q<{ vat: string; invoice_vat: string; invoice_review: boolean }>("select vat, invoice_vat, invoice_review from public.subcontractor_payments where id = $1", [p])).rows[0];
  return { vat: Number(r.vat), invoice_vat: Number(r.invoice_vat), review: r.invoice_review };
});

const jobs = () => asAdmin(async (q) => (await q<{ kind: string; ref: string; status: string; amount: string }>("select kind, ref, status, amount::text from public.qoyod_sync_jobs where organization_id = $1 and kind in ('sub_refund','sub_credit_note') order by kind", [org])).rows);
const sending = (on: boolean) => asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled, invoice_status) values ($1, $2, 'Approved') on conflict (organization_id) do update set enabled = excluded.enabled, invoice_status = 'Approved'", [org, on]));
const receive = (a: string, amount: number) =>
  as({ userId: owner }, async (q) => (await q<{ n: string }>(`select public.record_sub_receipt($1, ${TODAY}, $2, 'transfer', null, null) as n`, [a, amount])).rows[0].n);
const receiptId = (n: string) => asAdmin(async (q) => (await q<{ id: string }>("select id from public.subcontractor_receipts where number = $1", [n])).rows[0].id);

describe("Qoyod: held, never claimed", () => {
  it("criterion 34: sending off → nothing queued for a receipt or a note", async () => {
    await sending(false);
    const { a, p } = await exampleA();
    await close(a);
    await receive(a, 345);
    await note(owner, a, p, 300, 45);
    expect(await jobs()).toEqual([]);
  });

  it("criterion 35: sending on → sr: / scn: queued, the worker never claims them even on Approved; cancelling / removing withdraws them", async () => {
    await sending(true);
    const { a, p } = await exampleA();
    await close(a);
    const sr = await receive(a, 345);
    const cn = await note(owner, a, p, 300, 45, "CN-0050");
    const q1 = await jobs();
    expect(q1.map((j) => [j.kind, j.ref.split(":")[0], j.status, Number(j.amount)])).toEqual([
      ["sub_credit_note", "scn", "queued", 345],
      ["sub_refund", "sr", "queued", 345],
    ]);
    const claimed = await as("service_role", (q) => q<{ kind: string }>("select kind from public.qoyod_claim_jobs(50)"));
    expect(claimed.rows.map((r) => r.kind)).not.toContain("sub_refund");
    expect(claimed.rows.map((r) => r.kind)).not.toContain("sub_credit_note");
    expect((await jobs()).every((j) => j.status === "queued")).toBe(true);
    // held = never in Qoyod: removing the note and cancelling the receipt stay allowed, and their jobs go
    await as({ userId: owner }, (q) => q("select public.remove_sub_credit_note($1, 'رقم غلط')", [cn]));
    const rid = await receiptId(sr);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_receipt($1, 'حوالة رجعت')", [rid]));
    expect(await jobs()).toEqual([]);
  });

  it("«send earlier from a date» queues the live ones held", async () => {
    await sending(false);
    const { a, p } = await exampleA();
    await close(a);
    await receive(a, 345);
    await note(owner, a, p, 300, 45, "CN-0060");
    expect(await jobs()).toEqual([]);
    await sending(true);
    await as({ userId: owner }, (q) => q(`select public.qoyod_backfill($1, ${TODAY} - 30)`, [org]));
    // these two and the first test's (recorded while off, still live); the second test's were cancelled / removed
    expect((await jobs()).map((j) => [j.kind, j.status])).toEqual([["sub_credit_note", "queued"], ["sub_credit_note", "queued"], ["sub_refund", "queued"], ["sub_refund", "queued"]]);
  });
});
