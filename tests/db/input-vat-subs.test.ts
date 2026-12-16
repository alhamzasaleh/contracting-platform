import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Piece 2c-1 (Abdulaziz's sheet, Dec 2026): a subcontractor's VAT on a voucher carrying his tax invoice
 * counts in «ضريبة المشتريات» — in the quarter of his invoice's date, from the company's own VAT
 * registration — and a quarter's closing takes it in. A voucher without his invoice never counts; a
 * cancelled one drops out; a voucher a closed quarter covered can't change until the quarter is reopened.
 * The project's cost is untouched (his work is counted before VAT while the company is registered).
 */
let owner: string, fin: string, org: string, contract: string;
let Q = ""; // the quarter that ended last (YYYY-MM-01)
let today = "";
const VAT = "300000000000003";
const SUPPLIER_VAT = "310000000000003";
const plus = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007501");
  fin = await createUser("966500007502");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org input VAT subs') as id")).rows[0].id);
  const d = await asAdmin(async (q) => (await q<{ q: string; t: string }>(
    "select (date_trunc('quarter', (now() at time zone 'Asia/Riyadh')::date) - interval '3 months')::date::text as q, ((now() at time zone 'Asia/Riyadh')::date)::text as t")).rows[0]);
  Q = d.q;
  today = d.t;
  // registered for VAT 30 days before that quarter (the trigger stamps now(): set back by the admin)
  await asAdmin(async (q) => {
    await q("update public.organizations set vat_number = '311111111111113' where id = $1", [org]);
    await q("set local session_replication_role = replica");
    await q("update public.organizations set vat_since = ($2::date - 30)::timestamp at time zone 'Asia/Riyadh' where id = $1", [org, Q]);
  });
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, fin]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511117991','1099999998') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',50000,50000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',$4::date - 60,200,50000,'sent') returning id", [org, quote, client, Q])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,50000,'custom')", [org, contract]);
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '200 days' where id = $1", [contract]));
});
afterAll(closePool);

const newSub = (name: string, since: string) =>
  as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since, phone) values ($1,$2,$3,$4, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org, name, VAT, since])).rows[0].id);
const newAgreement = (sub: string, rate: number, qty: number) =>
  as({ userId: owner }, async (q) =>
    (await q<{ id: string }>(
      "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'أسقف','per_m2',$4,$5,'weekly',false,false) returning id",
      [org, sub, contract, rate, qty],
    )).rows[0].id);
const work = (agreement: string, m2: number, on: string) =>
  as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,$3,$4,0)", [org, agreement, on, m2]));
const pay = (agreement: string, amount: number, on: string, invoice: string | null = null) =>
  as({ userId: fin }, async (q) => (await q<{ id: string }>(
    "insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,$3,$4,'transfer',$5) returning id",
    [org, agreement, on, amount, invoice])).rows[0].id);
const setInvoice = (u: string, p: string, number: string | null, vat: number | null = null, date: string | null = null) =>
  as({ userId: u }, (q) => q("select public.set_sub_invoice_number($1,$2,$3,$4)", [p, number, vat, date]));
const expected = (period: string) => asAdmin((q) => q<{ v: string }>("select private.input_vat_expected($1,$2) as v", [org, period])).then((r) => Number(r.rows[0].v));
const close = (u: string, period: string, amount: number) =>
  as({ userId: u }, (q) => q<{ id: string }>("select public.close_input_vat_period($1,$2,$3,$4,null) as id", [org, period, amount, today])).then((r) => r.rows[0].id);
const voucher = (p: string) =>
  asAdmin((q) => q<{ vat: string; set_at: string | null; created_at: string }>("select vat, invoice_set_at as set_at, created_at from public.subcontractor_payments where id = $1", [p])).then((r) => r.rows[0]);

let main = "", noInv = "", period = "";

describe("vouchers with his tax invoice in «ضريبة المشتريات»", () => {
  it("a voucher of 6,900 with his invoice (VAT 900) joins the supplier's 3,450: the quarter expects 4,350", async () => {
    await as({ userId: owner }, async (q) => {
      const p = (await q<{ id: string }>(
        "insert into public.purchases (organization_id, contract_id, supplier_name, supplier_vat, invoice_date, subtotal, vat, total) values ($1,$2,'مورد',$3,$4,23000,3450,26450) returning id",
        [org, contract, SUPPLIER_VAT, plus(Q, 5)])).rows[0];
      await q("insert into public.purchase_lines (organization_id, purchase_id, seq, kind, description, quantity, unit_price, amount) values ($1,$2,1,'expense','مواد',1,23000,23000)", [org, p.id]);
      await q("select public.submit_purchase($1)", [p.id]);
    });
    const s = await newSub("مؤسسة الإتقان للجبس", plus(Q, -60));
    const g = await newAgreement(s, 15, 400);
    await work(g, 400, plus(Q, 5));
    main = await pay(g, 6900, plus(Q, 10), "INV-778");
    expect(Number((await voucher(main)).vat)).toBe(900);
    expect(await expected(Q)).toBe(4350);
  });

  it("a voucher without his invoice never counts; once his invoice is written (dated in the quarter) it does", async () => {
    const s = await newSub("مؤسسة الضوء", plus(Q, -60));
    const g = await newAgreement(s, 10, 300);
    await work(g, 300, plus(Q, 20));
    noInv = await pay(g, 3450, plus(Q, 25));
    expect(Number((await voucher(noInv)).vat)).toBe(450);
    expect(await expected(Q)).toBe(4350);
    await setInvoice(fin, noInv, "INV-801", null, plus(Q, 26));
    expect(await expected(Q)).toBe(4800);
  });

  it("his invoice's date decides the quarter, not the voucher's", async () => {
    await setInvoice(fin, noInv, "INV-801", null, today);
    expect(await expected(Q)).toBe(4350);
    expect(await expected(`${today.slice(0, 4)}-${String(Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`)).toBe(450);
    await setInvoice(fin, noInv, "INV-801", null, plus(Q, 26));
  });

  it("the VAT the accountant corrects on his invoice is the one counted", async () => {
    await setInvoice(fin, main, "INV-778", 899.99);
    expect(await expected(Q)).toBeCloseTo(4799.99, 2);
    await setInvoice(fin, main, "INV-778", 900);
    expect(await expected(Q)).toBe(4800);
  });

  it("an invoice dated before the company's VAT registration isn't counted", async () => {
    const s = await newSub("مقاول قديم", plus(Q, -120));
    const g = await newAgreement(s, 10, 100);
    await work(g, 100, plus(Q, -50));
    const p = await pay(g, 1150, plus(Q, -45), "INV-5");
    expect(Number((await voucher(p)).vat)).toBe(150);
    const prev = (await asAdmin((q) => q<{ p: string }>("select (date_trunc('quarter', $1::date))::date::text as p", [plus(Q, -45)]))).rows[0].p;
    expect(await expected(prev)).toBe(0);
  });

  it("a cancelled voucher drops out", async () => {
    const s = await newSub("مقاول ملغى", plus(Q, -60));
    const g = await newAgreement(s, 10, 200);
    await work(g, 200, plus(Q, 30));
    const p = await pay(g, 2300, plus(Q, 31), "INV-790");
    expect(await expected(Q)).toBe(5100);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'سند مكرر')", [p]));
    expect(await expected(Q)).toBe(4800);
  });
});

describe("when his invoice was written (the closing's cut)", () => {
  it("stamped by the database: on insert with a number, kept when saved unchanged, moved when it changes; users can't write it", async () => {
    const m = await voucher(main);
    expect(m.set_at).not.toBeNull();
    const before = m.set_at;
    await setInvoice(fin, main, "INV-778", 900);
    expect((await voucher(main)).set_at).toEqual(before);
    await setInvoice(fin, main, "INV-778B", 900);
    expect((await voucher(main)).set_at).not.toEqual(before);
    await setInvoice(fin, main, "INV-778", 900);
    await as({ userId: fin }, (q) => q("update public.subcontractor_payments set invoice_set_at = '2000-01-01' where id = $1", [main])).catch(() => undefined);
    expect((await voucher(main)).set_at).not.toEqual("2000-01-01T00:00:00.000Z");
  });
});

describe("closing a quarter takes them in", () => {
  it("expected = suppliers + subcontractors, kept apart; more than that is refused", async () => {
    await expectDenied(close(fin, Q, 4800.01), /more than/);
    const id = await close(fin, Q, 4800);
    period = id;
    const r = await asAdmin((q) => q<{ expected: string; p: string; s: string }>("select expected, expected_purchases as p, expected_subs as s from public.input_vat_periods where id = $1", [id])).then((x) => x.rows[0]);
    expect([Number(r.expected), Number(r.p), Number(r.s)]).toEqual([4800, 3450, 1350]);
  });

  it("a voucher the closed quarter covers can't be cancelled or have its invoice changed — saving it unchanged still works", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'خطأ في المبلغ')", [main])), /closed quarter/);
    await expectDenied(setInvoice(fin, main, "INV-778", 850), /closed quarter/);
    await expectDenied(setInvoice(fin, main, "INV-779", 900), /closed quarter/);
    await expectDenied(setInvoice(fin, main, "INV-778", 900, plus(Q, 11)), /closed quarter/);
    await expectDenied(setInvoice(fin, main, null), /closed quarter/);
    await setInvoice(fin, main, "INV-778", 900);
  });

  it("an invoice written after the closing (dated in that quarter) isn't covered: it can change, and the saved expectation stays", async () => {
    const s = await newSub("مقاول متأخر", plus(Q, -60));
    const g = await newAgreement(s, 10, 100);
    await work(g, 100, plus(Q, 40));
    const p = await pay(g, 1150, plus(Q, 41));
    await setInvoice(fin, p, "INV-900", null, plus(Q, 41));
    const r = await asAdmin((q) => q<{ set_at: string; closed_at: string }>("select v.invoice_set_at as set_at, p.closed_at from public.subcontractor_payments v, public.input_vat_periods p where v.id = $1 and p.id = $2", [p, period])).then((x) => x.rows[0]);
    expect(new Date(r.set_at).getTime()).toBeGreaterThan(new Date(r.closed_at).getTime());
    await setInvoice(fin, p, "INV-900", 140);
    const kept = await asAdmin((q) => q<{ e: string }>("select expected as e from public.input_vat_periods where id = $1", [period])).then((x) => Number(x.rows[0].e));
    expect(kept).toBe(4800);
  });

  it("automatic recounts keep a covered voucher as it is (a lower VAT rate, then new work): no refusal; a registration change that would move it is refused", async () => {
    const g = await asAdmin((q) => q<{ g: string }>("select agreement_id as g from public.subcontractor_payments where id = $1", [main])).then((r) => r.rows[0].g);
    await asAdmin((q) => q("update public.pricing_settings set vat_percent = 10 where organization_id = $1", [org]));
    try {
      // his work moved a day (the agreement is fully done: a recount without new area)
      await asAdmin((q) => q("update public.subcontractor_work set work_date = $2 where agreement_id = $1", [g, plus(Q, 6)]));
      expect(Number((await voucher(main)).vat)).toBe(900);
    } finally {
      await asAdmin((q) => q("update public.pricing_settings set vat_percent = 15 where organization_id = $1", [org]));
    }
    const sub = await asAdmin((q) => q<{ s: string }>("select subcontractor_id as s from public.subcontractor_agreements where id = $1", [g])).then((r) => r.rows[0].s);
    // an estimated registration day may be corrected once over vouchers (2a) — not over a closed quarter's
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [sub]));
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [sub, plus(Q, 15)])), /closed quarter/);
  });

  it("the card learns which vouchers a closed quarter covers", async () => {
    const rows = await as({ userId: fin }, (q) => q<{ id: string; period: string }>("select id, period::text from public.sub_vouchers_closed($1)", [org])).then((r) => r.rows);
    expect(rows.map((r) => r.id).sort()).toEqual([main, noInv].sort());
    expect(rows.every((r) => r.period === Q)).toBe(true);
  });

  it("removing the company's VAT number never unlocks a covered voucher", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set vat_number = null where id = $1", [org]));
    try {
      await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'خطأ في المبلغ')", [main])), /closed quarter/);
    } finally {
      await asAdmin(async (q) => {
        await q("update public.organizations set vat_number = '311111111111113' where id = $1", [org]);
        await q("set local session_replication_role = replica");
        await q("update public.organizations set vat_since = ($2::date - 30)::timestamp at time zone 'Asia/Riyadh' where id = $1", [org, Q]);
      });
    }
  });

  it("an invoice dated before the registration, in a closed quarter, was never counted: not covered, can be cancelled (Munira)", async () => {
    const prev = (await asAdmin((q) => q<{ p: string }>("select (date_trunc('quarter', $1::date))::date::text as p", [plus(Q, -45)]))).rows[0].p;
    const s = await newSub("مقاول قبل التسجيل", plus(Q, -120));
    const g = await newAgreement(s, 10, 100);
    await work(g, 100, plus(Q, -50));
    const p = await pay(g, 1150, plus(Q, -44), "INV-6");
    const id = await close(fin, prev, 0);
    const saved = await asAdmin((q) => q<{ s: string; d: string | null }>("select expected_subs as s, vat_since::text as d from public.input_vat_periods where id = $1", [id])).then((r) => r.rows[0]);
    expect([Number(saved.s), saved.d]).toEqual([0, plus(Q, -30)]);
    const closedIds = await as({ userId: fin }, (q) => q<{ id: string }>("select id from public.sub_vouchers_closed($1)", [org])).then((r) => r.rows.map((x) => x.id));
    expect(closedIds).not.toContain(p);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'قبل التسجيل')", [p]));
    await as({ userId: fin }, (q) => q("select public.reopen_input_vat_period($1)", [id]));
  });

  it("after reopening the quarter it can change again", async () => {
    await as({ userId: fin }, (q) => q("select public.reopen_input_vat_period($1)", [period]));
    await setInvoice(fin, main, "INV-778", 850);
    expect(Number((await voucher(main)).vat)).toBe(850);
    await setInvoice(fin, main, "INV-778", 900);
  });

  it("the project's cost counts his work before VAT, before and after a closing", async () => {
    const subs = () => asAdmin((q) => q<{ s: string }>("select subcontractors as s from private.project_actuals($1)", [contract])).then((r) => Number(r.rows[0].s));
    const before = await subs();
    const id = await close(fin, Q, await expected(Q));
    expect(await subs()).toBe(before);
    await as({ userId: fin }, (q) => q("select public.reopen_input_vat_period($1)", [id]));
  });
});

describe("the tab's list of vouchers", () => {
  it("finance.view + purchases.view read the vouchers carrying VAT with their subcontractor and project; others are refused", async () => {
    const rows = await as({ userId: fin }, (q) => q<{ number: string; sub_name: string; contract_id: string; vat: string }>("select number, sub_name, contract_id, vat from public.input_vat_vouchers($1)", [org])).then((r) => r.rows);
    expect(rows.find((r) => r.sub_name === "مؤسسة الإتقان للجبس")).toMatchObject({ contract_id: contract, vat: "900.00" });
    expect(rows.every((r) => Number(r.vat) > 0)).toBe(true);
    const viewer = await createUser("966500007503");
    await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]));
    await expectDenied(as({ userId: viewer }, (q) => q("select * from public.input_vat_vouchers($1)", [org])), /not allowed/);
  });
});

describe("the field supervisor never reads them (Munira)", () => {
  it("both functions refuse him (no finance.view, no costs.view)", async () => {
    const field = await createUser("966500007504");
    await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]));
    await expectDenied(as({ userId: field }, (q) => q("select * from public.input_vat_vouchers($1)", [org])), /not allowed/);
    await expectDenied(as({ userId: field }, (q) => q("select * from public.sub_vouchers_closed($1)", [org])), /not allowed/);
  });
});

describe("Abdulaziz's match: zero VAT and a member limited to some projects", () => {
  it("a voucher of a subcontractor without a VAT number (VAT 0) shows nowhere", async () => {
    const s = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'عمالة بالمتر', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id);
    const g = await newAgreement(s, 10, 50);
    await work(g, 50, plus(Q, 60));
    const before = await expected(Q);
    const p = await pay(g, 500, plus(Q, 61));
    expect(Number((await voucher(p)).vat)).toBe(0);
    expect(await expected(Q)).toBe(before);
    const ids = await as({ userId: fin }, (q) => q<{ id: string }>("select id from public.input_vat_vouchers($1)", [org])).then((r) => r.rows.map((x) => x.id));
    expect(ids).not.toContain(p);
  });
  it("a member limited to other projects reads none of these vouchers", async () => {
    const limited = await createUser("966500007505");
    await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, limited]));
    const rows = await as({ userId: limited }, (q) => q("select * from public.input_vat_vouchers($1)", [org])).then((r) => r.rows);
    expect(rows).toEqual([]);
  });
});
