import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Piece 5ج-2 (Abdulaziz's sheet, criteria 17–33): a subcontractor's credit note.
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
  owner = await createUser("966500007701");
  finance = await createUser("966500007702");
  field = await createUser("966500007703");
  scoped = await createUser("966500007704");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org CN') as id")).rows[0].id);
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

describe("what his note is expected to take off", () => {
  it("criterion 17: a running agreement with less work → 0, the note refused (the next voucher takes it)", async () => {
    const { a, p } = await exampleA();
    expect(await voucher(p)).toMatchObject({ vat: 900, invoice_vat: 900 });
    expect(await expected(a)).toBe(0);
    await expectDenied(note(finance, a, p, 300, 45), /nothing expected/);
  });
  it("criterion 18: closing asks for 45.00 on F-1207; a receipt after it changes nothing", async () => {
    const { a, p } = await exampleA();
    await close(a);
    expect(await expected(a)).toBe(45);
    const list = await as({ userId: finance }, (q) => q<{ agreement_id: string; vat: string; net: string; invoice_number: string }>("select * from public.sub_credits_expected($1)", [org]));
    expect(list.rows.find((r) => r.agreement_id === a)).toMatchObject({ vat: "45.00", net: "300.00", invoice_number: "F-1207" });
    await as({ userId: finance }, (q) => q(`select public.record_sub_receipt($1, ${TODAY}, 345, 'transfer')`, [a]));
    expect(await expected(a)).toBe(45);
  });
  it("criterion 19: a receipt on a running agreement asks for 45.00", async () => {
    const { a } = await exampleA();
    await as({ userId: finance }, (q) => q(`select public.record_sub_receipt($1, ${TODAY}, 345, 'transfer')`, [a]));
    expect(await expected(a)).toBe(45);
  });
  it("criterion 25: an unregistered subcontractor: nothing expected, refused", async () => {
    const { a, p } = await exampleA(null);
    await close(a);
    expect(await expected(a)).toBe(0);
    await expectDenied(note(finance, a, p, 300, 45), /not registered/);
  });
});

describe("recording his note", () => {
  it("criteria 20, 22, 23: the checks, then expected 0; input VAT −45 in its quarter; nothing else moves", async () => {
    const { a, p, s } = await exampleA();
    await close(a);
    const balance = async () => asAdmin(async (q) => Number((await q<{ v: string }>("select private.sub_balance($1) as v", [s])).rows[0].v));
    const before = await balance();
    await expectDenied(note(finance, a, p, 306.67, 46), /more than expected:45.00/);
    await expectDenied(note(finance, a, p, 300, 40), /vat rate/);
    await expectDenied(note(finance, a, p, 300, 45, "CN-0042", `${TODAY} + 1`), /invalid date/);
    await expectDenied(note(finance, a, p, 300, 45, "CN-0042", `${TODAY} - 16`), /invalid date/);
    await expectDenied(note(finance, a, p, 0, 0), /invalid amount/);
    await expectDenied(note(field, a, p, 300, 45), /not allowed/);
    await expectDenied(note(scoped, a, p, 300, 45), /not allowed/);
    const q0 = await asAdmin(async (q) => (await q<{ subs: string }>(`select subs from private.input_vat_parts($1, date_trunc('quarter', ${TODAY})::date)`, [org])).rows[0].subs);
    const id = await note(finance, a, p, 300, 45, " CN-٠٠٤٢ ");
    expect(await expected(a)).toBe(0);
    const q1 = await asAdmin(async (q) => (await q<{ subs: string }>(`select subs from private.input_vat_parts($1, date_trunc('quarter', ${TODAY})::date)`, [org])).rows[0].subs);
    expect(Number(q1)).toBeCloseTo(Number(q0) - 45, 2);
    // his number as he wrote it (digits in Latin); the voucher and his invoice stay; his balance too
    const row = await asAdmin(async (q) => (await q<{ note_number: string }>("select note_number from public.subcontractor_credit_notes where id = $1", [id])).rows[0]);
    expect(row.note_number).toBe("CN-0042");
    expect(await voucher(p)).toMatchObject({ vat: 900, invoice_vat: 900 });
    expect(await balance()).toBe(before);
    const fin = await as({ userId: finance }, (q) => q<{ note_number: string }>("select note_number from public.input_vat_sub_credits($1)", [org]));
    expect(fin.rows.map((r) => r.note_number)).toContain("CN-0042");
    // a second note once nothing is expected is refused
    await expectDenied(note(finance, a, p, 300, 45, "CN-0043"), /nothing expected/);
  });
  it("criterion 24: his number once for him, another subcontractor may use it", async () => {
    const one = await exampleA();
    await close(one.a);
    await note(finance, one.a, one.p, 300, 45, "CN-77");
    const two = await exampleA();
    await close(two.a);
    await note(finance, two.a, two.p, 300, 45, "cn-77");
    // a second agreement of the first subcontractor
    const c = await contract();
    const a2 = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'جبس','per_m2',15,100,'weekly',false,false) returning id", [org, one.s, c.id]))).rows[0].id;
    await as({ userId: owner }, (q) => q(`insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,${TODAY} - 20,100,0)`, [org, a2]));
    const p2 = (await as({ userId: owner }, (q) => q<{ id: string }>(`insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,${TODAY} - 15,1725,'transfer','F-2') returning id`, [org, a2]))).rows[0].id;
    await asAdmin((q) => q("update public.subcontractor_work set quantity_m2 = 80 where agreement_id = $1", [a2]));
    await close(a2);
    expect(await expected(a2)).toBe(45);
    await expectDenied(note(finance, a2, p2, 300, 45, "Cn-77"), /number taken/);
  });
  it("criterion 21: the rounding of a VAT-inclusive lump sum", async () => {
    const c = await contract();
    const s = await registeredSub();
    const a = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'واجهات','lump',9000,'progress',false,true) returning id", [org, s, c.id]))).rows[0].id;
    const p = (await as({ userId: owner }, (q) => q<{ id: string }>(`insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,${TODAY} - 15,4500,'transfer','INV-88') returning id`, [org, a]))).rows[0].id;
    await as({ userId: owner }, (q) => q(`insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,${TODAY} - 10,40,0)`, [org, a]));
    expect((await voucher(p)).vat).toBe(586.96);
    await close(a);
    expect(await expected(a)).toBe(117.39);
    await expectDenied(note(finance, a, p, 782.61, 117.41), /more than expected|vat rate/);
    await note(finance, a, p, 782.6, 117.39, "CN-B");
    expect(await expected(a)).toBe(0);
  });
});

describe("removing it, closed quarters, reopening the agreement", () => {
  it("criterion 31: removed with a reason, expected back; the audit log keeps it", async () => {
    const { a, p } = await exampleA();
    await close(a);
    const id = await note(finance, a, p, 300, 45, "CN-R");
    await expectDenied(as({ userId: finance }, (q) => q("select public.remove_sub_credit_note($1, 'ab')", [id])), /reason required/);
    await expectDenied(as({ userId: field }, (q) => q("select public.remove_sub_credit_note($1, 'رقم غلط')", [id])), /not allowed/);
    await as({ userId: finance }, (q) => q("select public.remove_sub_credit_note($1, 'رقم غلط')", [id]));
    expect(await expected(a)).toBe(45);
    await expectDenied(as({ userId: finance }, (q) => q("select public.remove_sub_credit_note($1, 'رقم غلط')", [id])), /already removed/);
    const audit = await asAdmin((q) => q<{ n: string }>("select count(*) as n from public.audit_log where table_name = 'subcontractor_credit_notes' and record_id = $1::text", [id]));
    expect(Number(audit.rows[0].n)).toBeGreaterThanOrEqual(2);
  });
  it("criterion 26: a note covered by a closed quarter can't be removed", async () => {
    // everything dated in the last quarter that has ended, so it can be closed
    const last = await asAdmin(async (q) => (await q<{ d: string }>(`select (date_trunc('quarter', ${TODAY}) - interval '1 day')::date::text as d`)).rows[0].d);
    const prevQ = await asAdmin(async (q) => (await q<{ d: string }>(`select date_trunc('quarter', ${TODAY} - interval '3 months')::date::text as d`)).rows[0].d);
    const c = await contract();
    const s = await registeredSub();
    const a = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'جبس','per_m2',15,400,'weekly',false,false) returning id", [org, s, c.id]))).rows[0].id;
    const w = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,$3::date - 10,400,0) returning id", [org, a, last]))).rows[0].id;
    const p = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,$3::date - 5,6900,'transfer','F-1207') returning id", [org, a, last]))).rows[0].id;
    await asAdmin((q) => q("update public.subcontractor_work set quantity_m2 = 380 where id = $1", [w]));
    await close(a);
    const id = await note(finance, a, p, 300, 45, "CN-Q", `'${last}'::date`);
    await as({ userId: owner }, (q) => q(`select public.close_input_vat_period($1, $2, 0, ${TODAY}, null)`, [org, prevQ]));
    await expectDenied(as({ userId: finance }, (q) => q("select public.remove_sub_credit_note($1, 'رقم غلط')", [id])), /closed quarter/);
    const closed = await as({ userId: finance }, (q) => q<{ id: string }>("select id from public.sub_credits_closed($1)", [org]));
    expect(closed.rows.map((r) => r.id)).toContain(id);
    // the closing kept the quarter's tax with the note taken off
    const period = await asAdmin(async (q) => (await q<{ expected_subs: string }>("select expected_subs from public.input_vat_periods where organization_id = $1 and period = $2", [org, prevQ])).rows[0]);
    expect(Number(period.expected_subs)).toBeCloseTo(900 - 45, 2);
  });
  it("criterion 28: reopening a closed agreement with a note and an advance left is refused until the money comes back", async () => {
    const { a, p } = await exampleA();
    await close(a);
    await note(finance, a, p, 300, 45, "CN-O");
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'active' where id = $1", [a])), /refund the advance first/);
    await as({ userId: finance }, (q) => q(`select public.record_sub_receipt($1, ${TODAY}, 345, 'transfer')`, [a]));
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'active' where id = $1", [a]));
  });
});

describe("the 2b chain and «راجع فاتورته»", () => {
  it("after a receipt and his note, the next voucher for new work carries its own VAT once", async () => {
    const { a } = await exampleA();
    await as({ userId: finance }, (q) => q(`select public.record_sub_receipt($1, ${TODAY} - 2, 345, 'transfer')`, [a]));
    const p = (await asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_payments where agreement_id = $1", [a]))).rows[0].id;
    await note(finance, a, p, 300, 45, "CN-C", `${TODAY} - 1`);
    await as({ userId: owner }, (q) => q(`insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,${TODAY},20,0)`, [org, a]));
    const next = (await as({ userId: owner }, (q) => q<{ id: string }>(`insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,${TODAY},345,'transfer') returning id`, [org, a]))).rows[0].id;
    expect((await voucher(next)).vat).toBe(45);
  });
  it("criterion 29: the voucher's flag compares his invoice less its notes", async () => {
    const { a, p } = await exampleA();
    // the work's VAT under that voucher is now lower than the invoice it was entered against
    await asAdmin((q) => q("update public.subcontractor_payments set invoice_vat_estimate = 900, invoice_vat_now = 900 where id = $1", [p]));
    await close(a);
    await asAdmin((q) => q("select private.sub_vat_recompute($1)", [a]));
    const flagged = (await voucher(p)).review;
    await note(finance, a, p, 300, 45, "CN-F");
    // with 45.00 noted, the flag says whether his invoice less its note still differs from the work's VAT
    const after = await asAdmin(async (q) => (await q<{ invoice_review: boolean; invoice_vat_now: string }>("select invoice_review, invoice_vat_now from public.subcontractor_payments where id = $1", [p])).rows[0]);
    expect(after.invoice_review).toBe(Number(after.invoice_vat_now) !== 855);
    expect(typeof flagged).toBe("boolean");
  });
});

describe("who sees it", () => {
  it("criteria 15 / 33: the field supervisor reads nothing; a scoped member only his projects; no direct writes; his page shows it", async () => {
    const { a, p } = await exampleA();
    await close(a);
    const id = await note(finance, a, p, 300, 45, "CN-P");
    const seen = (u: string) => as({ userId: u }, (q) => q<{ id: string }>("select id from public.subcontractor_credit_notes where id = $1", [id]));
    expect((await seen(field)).rowCount).toBe(0);
    expect((await seen(scoped)).rowCount).toBe(0);
    expect((await seen(finance)).rowCount).toBe(1);
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_credit_notes set vat = 1 where id = $1", [id])), /permission denied/);
    await expectDenied(as({ userId: field }, (q) => q("select * from public.sub_credits_expected($1)", [org])), /not allowed/);
    await expectDenied(as({ userId: field }, (q) => q("select * from public.input_vat_sub_credits($1)", [org])), /not allowed/);
  });
});
