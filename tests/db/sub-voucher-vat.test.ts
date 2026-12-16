import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * His VAT on each voucher (piece 2b, Abdulaziz's sheet rules 5–6 on Saleh's answers, Dec 2026): a voucher
 * covers his work in date order from where earlier vouchers stopped; its VAT is the share of the VAT of the
 * lines it covers; beyond the recorded work (an advance) it carries rate/(100+rate) only if he was registered
 * on the voucher's day (an advance before his registration stays VAT-free — Saleh). Frozen at insert.
 * The agreement's value (recorded + what is left at today's VAT) caps all his vouchers.
 */
let owner: string, fin: string, org: string, contract: string;
const VAT = "300000000000003";
const day = (offset: number) =>
  as({ userId: owner }, async (q) => (await q<{ d: string }>("select (((now() at time zone 'Asia/Riyadh')::date) + $1::int)::text as d", [offset])).rows[0].d);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007401");
  fin = await createUser("966500007402");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org voucher VAT') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, fin]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511117981','1099999998') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',50000,50000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date - 30,60,50000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,50000,'custom')", [org, contract]);
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '30 days' where id = $1", [contract]));
});
afterAll(closePool);

const newSub = (name: string, vat: string | null, since: string | null) =>
  as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since, phone) values ($1,$2,$3,$4, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org, name, vat, since])).rows[0].id);
const newAgreement = (sub: string, basis: "per_m2" | "lump", rate: number, qty: number | null, inclusive = false) =>
  as({ userId: owner }, async (q) =>
    (await q<{ id: string }>(
      "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'أسقف',$4,$5,$6,'weekly',false,$7) returning id",
      [org, sub, contract, basis, rate, qty, inclusive],
    )).rows[0].id);
const work = (agreement: string, m2: number, on: string) =>
  as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,$3,$4,0)", [org, agreement, on, m2]));
const pay = (agreement: string, amount: number, on: string, invoice: string | null = null) =>
  as({ userId: fin }, async (q) => {
    const r = (await q<{ vat: string; taxable: string; invoice_number: string | null }>(
      "insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,$3,$4,'transfer',$5) returning vat, taxable, invoice_number",
      [org, agreement, on, amount, invoice],
    )).rows[0];
    return { vat: Number(r.vat), taxable: Number(r.taxable), invoice: r.invoice_number };
  });

const rows = (g: string) =>
  as({ userId: fin }, async (q) => (await q<{ vat: string; taxable: string; invoice_vat: string | null; invoice_review: boolean }>(
    "select vat, taxable, invoice_vat, invoice_review from public.subcontractor_payments where agreement_id = $1 order by paid_on, created_at", [g])).rows
    .map((r) => ({ vat: Number(r.vat), taxable: Number(r.taxable), invoice: r.invoice_vat == null ? null : Number(r.invoice_vat), review: r.invoice_review })));

describe("A. per m², registered, 400 m² × 15 before VAT", () => {
  let g = "";
  it("a voucher of 3,000 after 250 m² (4,312.50): VAT 391.30 (A3)", async () => {
    const s = await newSub("مؤسسة الإتقان", VAT, await day(-30));
    g = await newAgreement(s, "per_m2", 15, 400);
    await work(g, 150, await day(-10));
    await work(g, 100, await day(-8));
    expect(await pay(g, 3000, await day(-7), "INV-7781")).toEqual({ vat: 391.3, taxable: 3000, invoice: "INV-7781" });
  });
  it("after 400 m², a voucher of 3,900: VAT 508.70 — 900 in all (A4)", async () => {
    await work(g, 150, await day(-5));
    expect(await pay(g, 3900, await day(-4))).toEqual({ vat: 508.7, taxable: 3900, invoice: null });
  });
  it("100 more after 6,900 paid is refused: the agreement's value with his VAT (A5)", async () => {
    await expectDenied(pay(g, 100, await day(-3)), /more than the agreement/);
  });
  it("an advance: 6,900 after 250 m² is allowed, its unworked part carries VAT too (900)", async () => {
    const s = await newSub("مقاول مقدّم", VAT, await day(-30));
    const g2 = await newAgreement(s, "per_m2", 15, 400);
    await work(g2, 250, await day(-6));
    expect(await pay(g2, 6900, await day(-5))).toEqual({ vat: 900, taxable: 6900, invoice: null });
  });
  it("users never set a voucher's VAT: the database computes it", async () => {
    const s = await newSub("مقاول تلاعب", VAT, await day(-30));
    const g2 = await newAgreement(s, "per_m2", 10, 100);
    await work(g2, 10, await day(-2));
    const r = await as({ userId: fin }, async (q) =>
      (await q<{ vat: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, vat, taxable) values ($1,$2,$3,115,'cash',0,0) returning vat", [org, g2, await day(-1)])).rows[0]);
    expect(Number(r.vat)).toBe(15);
  });
});

describe("C. registered half way (300 m² × 12 before VAT)", () => {
  it("a voucher of 2,000 covers 1,440 without VAT and 560 of a line with VAT: 73.04 on 560 (C3)", async () => {
    const s = await newSub("ورشة المنتصف", null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await work(g, 120, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    await work(g, 100, await day(-6));
    expect(await pay(g, 2000, await day(-5))).toEqual({ vat: 73.04, taxable: 560, invoice: null });
  });
  it("an advance before his registration stays VAT-free (Saleh)", async () => {
    const s = await newSub("مقاول مقدّم قبل التسجيل", null, null);
    const g = await newAgreement(s, "lump", 10000, null);
    expect(await pay(g, 3000, await day(-10))).toEqual({ vat: 0, taxable: 0, invoice: null });
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-9)]));
    // and stays so (frozen)
    const v = await as({ userId: fin }, async (q) => Number((await q<{ v: string }>("select vat as v from public.subcontractor_payments where agreement_id = $1", [g])).rows[0].v));
    expect(v).toBe(0);
  });
  it("a subcontractor without a VAT number: no VAT on any voucher", async () => {
    const s = await newSub("عمالة بالمتر", null, null);
    const g = await newAgreement(s, "per_m2", 15, 100);
    await work(g, 50, await day(-3));
    expect(await pay(g, 750, await day(-2))).toEqual({ vat: 0, taxable: 0, invoice: null });
  });
});

/**
 * Munira's review (Dec 2026): a voucher's VAT is cumulative — the VAT of what all his live vouchers cover,
 * less what the vouchers before it already carry — and vouchers not yet in Qoyod are worked out again when a
 * voucher is cancelled, his registration date is corrected or the agreement's basis changes.
 */
const vatOf = (agreement: string) =>
  as({ userId: fin }, async (q) => (await q<{ number: string; vat: string }>("select number, vat from public.subcontractor_payments where agreement_id = $1 order by created_at, id", [agreement])).rows.map((r) => Number(r.vat)));
const payId = (agreement: string, amount: number, on: string) =>
  as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,$4,'transfer') returning id", [org, agreement, on, amount])).rows[0].id);
const halfway = async (name: string) => {
  const s = await newSub(name, null, null);
  const g = await newAgreement(s, "per_m2", 12, 300);
  await work(g, 120, await day(-14));
  await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
  await work(g, 100, await day(-6));
  return { s, g };
};

describe("cumulative VAT (Munira)", () => {
  it("cancelling a voucher and recording its replacement never counts VAT twice: 203.48 in all (case 1)", async () => {
    const { g } = await halfway("حالة الإلغاء");
    const a = await payId(g, 2000, await day(-5));
    await payId(g, 1000, await day(-4));
    // the second covers only its own work and carries those lines' VAT (130.44, a rounding above the whole
    // figure 130.43): the two add up to the work's 203.48, as after the cancellation (Munira, 2d round 4)
    expect(await vatOf(g)).toEqual([73.04, 130.44]);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'مكرر بالخطأ')", [a]));
    // B covered only work without VAT once A was gone
    expect(await vatOf(g)).toEqual([0]);
    await pay(g, 2000, await day(-3));
    const all = await vatOf(g);
    expect(all).toEqual([0, 203.48]);
  });
  it("a voucher dated back keeps the VAT of the work it pays: 180 (case 2)", async () => {
    const { g } = await halfway("حالة التاريخ السابق");
    await pay(g, 1440, await day(-2));
    await pay(g, 1380, await day(-5));
    // by date: the voucher of -5 pays the older work (no VAT), the one of -2 the line with VAT — 180 in all
    expect(await vatOf(g)).toEqual([180, 0]);
  });
  it("correcting his estimated registration date corrects his vouchers not yet in Qoyod (case 3)", async () => {
    const s = await newSub("حالة التاريخ المقدّر", VAT, await day(-30));
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
    const g = await newAgreement(s, "lump", 500, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-10)]));
    await pay(g, 500, await day(-9));
    expect(await vatOf(g)).toEqual([65.22]);
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-5)]));
    expect(await vatOf(g)).toEqual([0]);
  });
  it("seven vouchers of 1,150 with 150 VAT carry 150.00 in all, never 150.01 (rounding)", async () => {
    const s = await newSub("حالة التقريب", VAT, await day(-30));
    const g = await newAgreement(s, "lump", 1150, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-10)]));
    for (let i = 0; i < 6; i++) await pay(g, 164.29, await day(-9));
    await pay(g, 164.26, await day(-9));
    const v = await vatOf(g);
    expect(Math.round(v.reduce((a, b) => a + b, 0) * 100) / 100).toBe(150);
  });
  it("the cancelled copy keeps the voucher's VAT and invoice number", async () => {
    const s = await newSub("حالة النسخة الملغاة", VAT, await day(-30));
    const g = await newAgreement(s, "lump", 1150, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-10)]));
    const id = await as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,$3,1150,'transfer','F-4471') returning id", [org, g, await day(-9)])).rows[0].id);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'إلغاء للتجربة')", [id]));
    const r = await as({ userId: owner }, async (q) => (await q<{ vat: string; invoice_number: string }>("select vat, invoice_number from public.subcontractor_payments_void where id = $1", [id])).rows[0]);
    expect([Number(r.vat), r.invoice_number]).toEqual([150, "F-4471"]);
  });
});

describe("his invoice number after the voucher (Sara / Munira)", () => {
  let id = "";
  it("finance adds it once when it is empty, Arabic digits written in Latin", async () => {
    const s = await newSub("حالة الفاتورة اللاحقة", VAT, await day(-30));
    const g = await newAgreement(s, "lump", 1150, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-10)]));
    id = await payId(g, 1150, await day(-9));
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, ' ف-١٢٣٤ ')", [id]));
    const r = await as({ userId: fin }, async (q) => (await q<{ invoice_number: string; vat: string }>("select invoice_number, vat from public.subcontractor_payments where id = $1", [id])).rows[0]);
    expect([r.invoice_number, Number(r.vat)]).toEqual(["ف-1234", 150]);
  });
  it("a typo can be corrected while the voucher isn't in Qoyod (Sara)", async () => {
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, 'F-1235')", [id]));
    const r = await as({ userId: fin }, async (q) => (await q<{ invoice_number: string }>("select invoice_number from public.subcontractor_payments where id = $1", [id])).rows[0]);
    expect(r.invoice_number).toBe("F-1235");
  });
  it("written on the wrong voucher: removed the same way (Sara, round 3)", async () => {
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, null)", [id]));
    const r = await as({ userId: fin }, async (q) => (await q<{ invoice_number: string | null }>("select invoice_number from public.subcontractor_payments where id = $1", [id])).rows[0]);
    expect(r.invoice_number).toBeNull();
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, 'F-1235')", [id]));
  });
  it("never replaced once the voucher may be in Qoyod", async () => {
    await asAdmin((q) => q("insert into public.qoyod_sync_jobs (organization_id, kind, entity_type, entity_id, ref, status, first_claimed_at) values ($1,'bill','subcontractor_payment',$2,$3,'done',now())", [org, id, "sb:" + id]));
    await expectDenied(as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, 'F-9')", [id])), /invoice already set/);
  });
  it("not by someone without finance.manage", async () => {
    const viewer = await createUser("966500007403");
    await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]));
    await expectDenied(as({ userId: viewer }, (q) => q("select public.set_sub_invoice_number($1, 'F-9')", [id])), /not allowed/);
  });
  it("users still can't write it directly", async () => {
    await expectDenied(as({ userId: fin }, (q) => q("update public.subcontractor_payments set invoice_number = 'X' where id = $1 returning id", [id]).then((r) => { if (!r.rowCount) throw new Error("permission denied"); })), /permission denied|denied/);
  });
});

describe("Munira, round 2", () => {
  it("the same vouchers carry the same VAT whatever order they were entered in: by date (180)", async () => {
    const s = await newSub("ترتيب الإدخال", null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await work(g, 120, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-10)]));
    await work(g, 100, await day(-9));
    await pay(g, 2640, await day(-2));
    await pay(g, 180, await day(-12));
    const v = await vatOf(g);
    expect(Math.round(v.reduce((a, b) => a + b, 0) * 100) / 100).toBe(180);
  });
  it("a voucher dated back next to one with his invoice: the invoiced one keeps his invoice's VAT and is flagged (Saleh, «أ» — replaces Munira round 3's rule)", async () => {
    const { g } = await halfway("فاتورة وتاريخ سابق");
    await as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,$3,1440,'transfer','F-9')", [org, g, await day(-2)]));
    expect(await vatOf(g)).toEqual([0]);
    // dated back, it comes first and pays the VAT-free work: the invoiced one's estimate moves to 180
    await pay(g, 1380, await day(-5));
    expect(await vatOf(g)).toEqual([0, 0]);
    const flagged = await as({ userId: fin }, async (q) => (await q<{ invoice_review: boolean }>("select invoice_review from public.subcontractor_payments where invoice_number = 'F-9' and agreement_id = $1", [g])).rows[0].invoice_review);
    expect(flagged).toBe(true);
  });
  it("his estimated date corrected to after an invoiced voucher: it may carry no VAT then — 0 and flagged (Munira, round 11)", async () => {
    const s = await newSub("مقدّر عليه فاتورة", VAT, await day(-30));
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
    const g = await newAgreement(s, "lump", 1150, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-10)]));
    await as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,$3,1150,'transfer','F-1')", [org, g, await day(-9)]));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-5)]));
    expect(await vatOf(g)).toEqual([0]);
    const flagged = await as({ userId: fin }, async (q) => (await q<{ invoice_review: boolean }>("select invoice_review from public.subcontractor_payments where agreement_id = $1", [g])).rows[0].invoice_review);
    expect(flagged).toBe(true);
  });
  it("work recorded after a voucher works it out again: the same VAT whichever came first", async () => {
    const s = await newSub("أعمال بعد السند", null, null);
    const g = await newAgreement(s, "per_m2", 10, 300);
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    await pay(g, 1000, await day(-3));
    expect(await vatOf(g)).toEqual([130.43]);
    await work(g, 100, await day(-12));
    expect(await vatOf(g)).toEqual([0]);
  });
  it("correcting his registration date is refused when it would change a voucher already in Qoyod", async () => {
    const s = await newSub("مقدّر وصل قيود", VAT, await day(-30));
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
    const g = await newAgreement(s, "lump", 1150, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,50,0)", [org, g, await day(-10)]));
    const p = await payId(g, 575, await day(-9));
    // with his invoice (a voucher sent without one has no VAT in Qoyod — round 12)
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, 'F-20', 75)", [p]));
    await asAdmin((q) => q("insert into public.qoyod_sync_jobs (organization_id, kind, entity_type, entity_id, ref, status, first_claimed_at) values ($1,'bill','subcontractor_payment',$2,$3,'done',now())", [org, p, "sb:" + p]));
    await expectDenied(as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-5)])), /vat change in qoyod/);
  });
});

describe("Munira, round 4", () => {
  it("a work line moved to another agreement works out both agreements' vouchers", async () => {
    const s = await newSub("نقل سطر", null, null);
    const a = await newAgreement(s, "per_m2", 10, 300);
    const b = await newAgreement(s, "per_m2", 10, 300);
    await work(b, 100, await day(-10));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    await pay(a, 1000, await day(-5));
    expect(await vatOf(a)).toEqual([130.43]);
    // put on A by mistake: A's voucher now covers it (VAT-free)…
    await as({ userId: owner }, async (q) => q("update public.subcontractor_work set agreement_id = $2 where agreement_id = $1", [b, a]));
    expect(await vatOf(a)).toEqual([0]);
    // …and moved back: A is worked out again, a true advance once more
    await as({ userId: owner }, async (q) => q("update public.subcontractor_work set agreement_id = $2 where agreement_id = $1", [a, b]));
    expect(await vatOf(a)).toEqual([130.43]);
  });
  it("each voucher keeps whether the work to its day carries his VAT, readable with the voucher itself", async () => {
    const s = await newSub("شامل الضريبة", null, null);
    const g = await newAgreement(s, "per_m2", 10, 300);
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    await work(g, 50, await day(-10));
    await pay(g, 500, await day(-8));
    await work(g, 50, await day(-4));
    await pay(g, 575, await day(-2));
    const flags = await as({ userId: fin }, async (q) =>
      (await q<{ earned_vat: boolean }>("select earned_vat from public.subcontractor_payments where agreement_id = $1 order by paid_on", [g])).rows.map((r) => r.earned_vat));
    expect(flags).toEqual([false, true]);
    await expectDenied(as({ userId: fin }, async (q) => {
      await q("update public.subcontractor_payments set earned_vat = false where agreement_id = $1 and earned_vat", [g]);
      const left = (await q<{ n: string }>("select count(*)::text as n from public.subcontractor_payments where agreement_id = $1 and earned_vat", [g])).rows[0].n;
      if (left !== "1") throw new Error("changed");
      throw new Error("permission denied: kept");
    }), /permission denied|kept/);
  });
});

/**
 * Saleh, 15 Dec 2026 (option «أ»): a voucher's VAT follows his tax invoice — ZATCA accepts no recovery without
 * it. With his invoice number the voucher carries the VAT printed on it (filled with the estimate, corrected by
 * the accountant) and keeps it whatever changes after; a later change of the work that moves the estimate only
 * flags it «راجع فاتورته». Without his invoice it shows the estimate (not recovered — 2c). No memory of work.
 */
describe("his invoice's VAT (Saleh, option «أ»)", () => {
  const sheet = (g: string, m2: number) =>
    as({ userId: owner }, async (q) => {
      await q("select set_config('app.measure_sub', 'on', true)");
      await q("update public.subcontractor_work set quantity_m2 = $2 where agreement_id = $1", [g, m2]);
    });
  const setInvoice = (id: string, number: string, vat: number | null = null) =>
    as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, $2, $3)", [id, number, vat]));
  const beforeReg = async (name: string) => {
    const s = await newSub(name, null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await work(g, 120, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    return g;
  };

  it("without his invoice: the estimate — work cut after paying for it shows 31.30 on the 240 paid ahead", async () => {
    const g = await beforeReg("بدون فاتورة");
    await pay(g, 1440, await day(-2));
    await sheet(g, 100);
    expect(await rows(g)).toEqual([{ vat: 31.3, taxable: 240, invoice: null, review: false }]);
  });
  it("with his invoice (no VAT on it): stays 0 after the sheet, flagged «راجع فاتورته»", async () => {
    const g = await beforeReg("فاتورة بدون ضريبة");
    const a = await payId(g, 1440, await day(-2));
    await setInvoice(a, "F-77", 0);
    expect(await rows(g)).toEqual([{ vat: 0, taxable: 0, invoice: 0, review: false }]);
    await sheet(g, 100);
    expect(await rows(g)).toEqual([{ vat: 0, taxable: 0, invoice: 0, review: true }]);
    // saved again (the accountant looked at it): the flag goes, the VAT stays as on his invoice
    await setInvoice(a, "F-77", 0);
    expect(await rows(g)).toEqual([{ vat: 0, taxable: 0, invoice: 0, review: false }]);
  });
  it("his invoice number typed with the voucher and no VAT: the estimate is taken as his invoice's", async () => {
    const s = await newSub("مع السند", VAT, await day(-30));
    const g = await newAgreement(s, "per_m2", 10, 300);
    await work(g, 100, await day(-10));
    expect(await pay(g, 1150, await day(-2), "INV-9")).toEqual({ vat: 150, taxable: 1150, invoice: "INV-9" });
    expect((await rows(g))[0]).toEqual({ vat: 150, taxable: 1150, invoice: 150, review: false });
  });
  it("the accountant's figure from his invoice wins over the estimate; the vouchers after follow it", async () => {
    const g = await beforeReg("فاتورة تختلف");
    const a = await payId(g, 1440, await day(-3));
    await sheet(g, 100);
    await setInvoice(a, "F-80", 0);
    await pay(g, 1150, await day(-1));
    // a true advance after it: 150 (the invoiced voucher's 0 is what it carries)
    expect((await rows(g)).map((r) => r.vat)).toEqual([0, 150]);
  });
  it("never more VAT than the voucher's amount holds; removing the number goes back to the estimate", async () => {
    const g = await beforeReg("سقف الضريبة");
    const a = await payId(g, 1440, await day(-2));
    await sheet(g, 100);
    await expectDenied(setInvoice(a, "F-81", 187.84), /invalid invoice vat/);
    await setInvoice(a, "F-81", 0);
    await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, '', null)", [a]));
    expect(await rows(g)).toEqual([{ vat: 31.3, taxable: 240, invoice: null, review: false }]);
  });
  it("a typed VAT above the amount's share is refused with the voucher too", async () => {
    const g = await beforeReg("سقف مع السند");
    await expectDenied(as({ userId: fin }, (q) => q(
      "insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number, invoice_vat) values ($1,$2,current_date,1150,'transfer','F-1',150.01)", [org, g])), /invalid invoice vat/);
  });
  it("users write neither his invoice's VAT nor its flag directly", async () => {
    const g = await beforeReg("كتابة مباشرة");
    const a = await payId(g, 1440, await day(-2));
    await setInvoice(a, "F-82", 0);
    await as({ userId: fin }, (q) => q("update public.subcontractor_payments set invoice_vat = 10, invoice_review = true where id = $1", [a]).catch(() => null));
    expect(await rows(g)).toEqual([{ vat: 0, taxable: 0, invoice: 0, review: false }]);
  });
  it("cancelling a voucher and recording it again: the advance after it keeps 150 (no memory needed)", async () => {
    const g = await beforeReg("إلغاء وإعادة");
    const a = await payId(g, 1440, await day(-5));
    await pay(g, 1150, await day(-3));
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'تصحيح المبلغ')", [a]));
    await pay(g, 1440, await day(-5));
    expect((await rows(g)).map((r) => r.vat)).toEqual([0, 150]);
  });
  it("the same vouchers in either entry order: 0 and 187.83", async () => {
    const one = await beforeReg("ترتيب أ");
    await pay(one, 1440, await day(-2));
    await pay(one, 1440, await day(-5));
    const two = await beforeReg("ترتيب ب");
    await pay(two, 1440, await day(-5));
    await pay(two, 1440, await day(-2));
    expect((await rows(one)).map((r) => r.vat)).toEqual([0, 187.83]);
    expect((await rows(two)).map((r) => r.vat)).toEqual([0, 187.83]);
  });
  it("no VAT on his invoice when he has no VAT number, or before his registration day (Munira, round 11)", async () => {
    const s0 = await newSub("بدون رقم ضريبي", null, null);
    const g0 = await newAgreement(s0, "lump", 1150, null, true);
    await expectDenied(as({ userId: fin }, async (q) => q(
      "insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number, invoice_vat) values ($1,$2,$3,1150,'transfer','F-1',150)", [org, g0, await day(-2)])), /invalid invoice vat/);
    const a0 = await payId(g0, 1150, await day(-2));
    await expectDenied(setInvoice(a0, "F-2", 150), /invalid invoice vat/);
    await setInvoice(a0, "F-2", 0);
    expect(await rows(g0)).toEqual([{ vat: 0, taxable: 0, invoice: 0, review: false }]);
    // registered from −5: a voucher of −9 may carry none; one of −2 may
    const s1 = await newSub("قبل التسجيل", VAT, await day(-5));
    const g1 = await newAgreement(s1, "lump", 2300, null, true);
    const early = await payId(g1, 1150, await day(-9));
    await expectDenied(setInvoice(early, "F-3", 150), /invalid invoice vat/);
    const late = await payId(g1, 1150, await day(-2));
    await setInvoice(late, "F-4", 150);
    expect((await rows(g1)).map((r) => r.vat)).toEqual([0, 150]);
  });
  it("his invoice above what it may carry stays flagged: saving it again as it is is refused", async () => {
    const s = await newSub("مراجعة إجبارية", VAT, await day(-30));
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
    const g = await newAgreement(s, "lump", 1150, null, true);
    const a = await payId(g, 1150, await day(-9));
    await setInvoice(a, "F-5", 150);
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-5)]));
    expect(await rows(g)).toEqual([{ vat: 0, taxable: 0, invoice: 150, review: true }]);
    await expectDenied(setInvoice(a, "F-5", 150), /invalid invoice vat/);
    await setInvoice(a, "F-5", 0);
    expect(await rows(g)).toEqual([{ vat: 0, taxable: 0, invoice: 0, review: false }]);
  });
  it("in Qoyod a voucher with his invoice is judged by its invoice: a date correction that changes nothing passes (Munira, round 11)", async () => {
    const s = await newSub("فاتورة في قيود", VAT, await day(-30));
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
    const g = await newAgreement(s, "lump", 1150, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-10)]));
    const a = await payId(g, 1150, await day(-9));
    await setInvoice(a, "F-6", 140);
    await asAdmin((q) => q("insert into public.qoyod_sync_jobs (organization_id, kind, entity_type, entity_id, ref, status, first_claimed_at) values ($1,'bill','subcontractor_payment',$2,$3,'done',now())", [org, a, "sb:" + a]));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-25)]));
    expect((await rows(g))[0]).toMatchObject({ vat: 140, invoice: 140 });
    // a correction that would make it carry none is refused
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
    await expectDenied(as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-5)])), /vat change in qoyod/);
  });
  it("in Qoyod, a change of its work after his invoice still flags it; its VAT stays his invoice's (Abdulaziz's match)", async () => {
    const g = await beforeReg("في قيود وتغيّر");
    const a = await payId(g, 1440, await day(-2));
    await setInvoice(a, "INV-1", 0);
    await asAdmin((q) => q("insert into public.qoyod_sync_jobs (organization_id, kind, entity_type, entity_id, ref, status, first_claimed_at) values ($1,'bill','subcontractor_payment',$2,$3,'done',now())", [org, a, "sb:" + a]));
    await sheet(g, 100);
    const r = await as({ userId: fin }, async (q) => (await q<{ vat: string; n: string; review: boolean }>("select vat, invoice_vat_now as n, invoice_review as review from public.subcontractor_payments where id = $1", [a])).rows[0]);
    expect(r).toEqual({ vat: "0.00", n: "31.30", review: true });
  });
  it("the recount now is kept for the review, and the flag clears if the work comes back to it", async () => {
    const g = await beforeReg("رجوع الأعمال");
    const a = await payId(g, 1440, await day(-2));
    await setInvoice(a, "F-7", 0);
    const now = () => as({ userId: fin }, async (q) => (await q<{ n: string | null; r: boolean }>("select invoice_vat_now as n, invoice_review as r from public.subcontractor_payments where id = $1", [a])).rows[0]);
    expect(await now()).toEqual({ n: "0.00", r: false });
    await sheet(g, 100);
    expect(await now()).toEqual({ n: "31.30", r: true });
    await sheet(g, 120);
    expect(await now()).toEqual({ n: "0.00", r: false });
  });
});


describe("Qoyod waits for his invoice (Abdulaziz on Munira's round 11)", () => {
  it("a voucher without his invoice isn't sent until the end of the month after it; then with none of it addable here", async () => {
    await asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled, invoice_status) values ($1, true, 'Approved') on conflict (organization_id) do update set enabled = true, invoice_status = 'Approved'", [org]));
    try {
      const s = await newSub("ينتظر فاتورته", VAT, await day(-120));
      const g = await newAgreement(s, "lump", 5000, null, true);
      const waiting = await payId(g, 1150, await day(-1));
      const invoiced = await payId(g, 1150, await day(-1));
      await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, 'F-10', 150)", [invoiced]));
      const old = await payId(g, 1150, await day(-70));
      const claimed = await as("service_role", async (q) => (await q<{ entity_id: string; kind: string }>("select entity_id, kind from public.qoyod_claim_jobs(50)")).rows);
      const of = (id: string) => claimed.filter((c) => c.entity_id === id).map((c) => c.kind).sort();
      expect(of(waiting)).toEqual([]);
      expect(of(invoiced)).toEqual(["bill", "bill_payment"]);
      expect(of(old)).toEqual(["bill", "bill_payment"]);
      // the waiting one can still take his invoice; the one sent without it can't
      await as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, 'F-11', 150)", [waiting]));
      await expectDenied(as({ userId: fin }, (q) => q("select public.set_sub_invoice_number($1, 'F-12', 150)", [old])), /vat change in qoyod/);
      // sent without his invoice: Qoyod has no VAT on it, ours says the same
      expect((await rows(g)).find((x, i) => i === 0)).toMatchObject({ vat: 0, taxable: 0, invoice: null });
    } finally {
      await asAdmin((q) => q("update public.qoyod_settings set enabled = false where organization_id = $1", [org]));
    }
  });
});

describe("Qoyod waits only for a voucher that may carry his VAT (Munira, round 12)", () => {
  const enable = () => asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled, invoice_status) values ($1, true, 'Approved') on conflict (organization_id) do update set enabled = true, invoice_status = 'Approved'", [org]));
  const disable = () => asAdmin((q) => q("update public.qoyod_settings set enabled = false where organization_id = $1", [org]));
  const claim = async () => (await as("service_role", async (q) => (await q<{ entity_id: string; kind: string }>("select entity_id, kind from public.qoyod_claim_jobs(50)")).rows));
  it("no VAT number, or before his registration: sent at once", async () => {
    await enable();
    try {
      const s0 = await newSub("عمالة بدون سجل", null, null);
      const g0 = await newAgreement(s0, "per_m2", 10, 300);
      await work(g0, 100, await day(-3));
      const a = await payId(g0, 1000, await day(-1));
      const s1 = await newSub("قبل تسجيله", VAT, await day(-2));
      const g1 = await newAgreement(s1, "lump", 2000, null, true);
      const b = await payId(g1, 1000, await day(-5));
      const claimed = await claim();
      expect(claimed.filter((c) => c.entity_id === a).map((c) => c.kind).sort()).toEqual(["bill", "bill_payment"]);
      expect(claimed.filter((c) => c.entity_id === b).map((c) => c.kind).sort()).toEqual(["bill", "bill_payment"]);
    } finally {
      await disable();
    }
  });
  it("a voucher after one sent with no VAT keeps its own share: the lost VAT never moves onto it (Munira, round 13)", async () => {
    await enable();
    try {
      const s = await newSub("سلسلة بعد صفر", VAT, await day(-120));
      const g = await newAgreement(s, "lump", 4600, null, true);
      await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-80)]));
      const a = await payId(g, 1150, await day(-70));
      expect((await claim()).filter((c) => c.entity_id === a).length).toBe(2);
      await payId(g, 1150, await day(-1));
      expect((await rows(g)).map((x) => x.vat)).toEqual([0, 150]);
    } finally {
      await disable();
    }
  });
  it("sent without his invoice: correcting his estimated registration date isn't refused (Qoyod has no VAT on it)", async () => {
    await enable();
    try {
      const s = await newSub("مقدّر بدون فاتورة", VAT, await day(-120));
      await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
      const g = await newAgreement(s, "lump", 2300, null, true);
      await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-80)]));
      const a = await payId(g, 1150, await day(-70));
      expect((await claim()).filter((c) => c.entity_id === a).length).toBe(2);
      expect((await rows(g))[0]).toMatchObject({ vat: 0, taxable: 0 });
      await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-60)]));
      expect((await rows(g))[0]).toMatchObject({ vat: 0, taxable: 0 });
      // his work (−80) is now before his registration (−60): the next voucher carries none either
      await payId(g, 1150, await day(-1));
      expect((await rows(g)).map((x) => x.vat)).toEqual([0, 0]);
    } finally {
      await disable();
    }
  });
});

describe("his invoice's own date (Saleh, Dec 2026 — the Qoyod bill carries it, Abdulaziz)", () => {
  const dateOf = (id: string) =>
    as({ userId: fin }, async (q) => (await q<{ invoice_date: string | null }>("select invoice_date::text from public.subcontractor_payments where id = $1", [id])).rows[0].invoice_date);
  let g = "";
  it("with his invoice number at payment: the date typed, else the payment day", async () => {
    const s = await newSub("حالة تاريخ الفاتورة", VAT, await day(-30));
    g = await newAgreement(s, "lump", 2300, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-10)]));
    const a = await as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number, invoice_date) values ($1,$2,$3,1150,'transfer','F-31',$4) returning id", [org, g, await day(-8), await day(-12)])).rows[0].id);
    expect(await dateOf(a)).toBe(await day(-12));
    const b = await as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,$3,575,'transfer','F-32') returning id", [org, g, await day(-7)])).rows[0].id);
    expect(await dateOf(b)).toBe(await day(-7));
  });
  it("no invoice number: no date; a date after today is refused", async () => {
    const c = await as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_date) values ($1,$2,$3,100,'transfer',$4) returning id", [org, g, await day(-6), await day(-6)])).rows[0].id);
    expect(await dateOf(c)).toBeNull();
    await expectDenied(as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number, invoice_date) values ($1,$2,$3,100,'transfer','F-33',$4)", [org, g, await day(-6), await day(1)])), /invalid invoice date/);
  });
  it("added or corrected later with his number; removing the number removes it; users never write it directly", async () => {
    const c = await as({ userId: fin }, async (q) => (await q<{ id: string }>("select id from public.subcontractor_payments where agreement_id = $1 and invoice_number is null", [g])).rows[0].id);
    await as({ userId: fin }, async (q) => q("select public.set_sub_invoice_number($1, 'F-34', null, $2)", [c, await day(-3)]));
    expect(await dateOf(c)).toBe(await day(-3));
    await as({ userId: fin }, async (q) => q("select public.set_sub_invoice_number($1, 'F-34')", [c]));
    expect(await dateOf(c)).toBe(await day(-3));
    await expectDenied(as({ userId: fin }, async (q) => q("select public.set_sub_invoice_number($1, 'F-34', null, $2)", [c, await day(2)])), /invalid invoice date/);
    // users can't write it: refused (no UPDATE grant) or kept by the guard
    await as({ userId: fin }, async (q) => q("update public.subcontractor_payments set invoice_date = $2 where id = $1", [c, await day(-20)])).catch((e: Error) => expect(e.message).toMatch(/permission denied/));
    expect(await dateOf(c)).toBe(await day(-3));
    await as({ userId: fin }, async (q) => q("select public.set_sub_invoice_number($1, null)", [c]));
    expect(await dateOf(c)).toBeNull();
  });
  it("the cancelled copy keeps it", async () => {
    const a = await as({ userId: fin }, async (q) => (await q<{ id: string }>("select id from public.subcontractor_payments where agreement_id = $1 and invoice_number = 'F-31'", [g])).rows[0].id);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'مكرر')", [a]));
    const v = await as({ userId: fin }, async (q) => (await q<{ invoice_date: string | null }>("select invoice_date::text from public.subcontractor_payments_void where id = $1", [a])).rows[0].invoice_date);
    expect(v).toBe(await day(-12));
  });
  it("an invoice carrying VAT can't be dated before his registration (bug-hunter)", async () => {
    const s2 = await newSub("حالة فاتورة قبل التسجيل", VAT, await day(-10));
    const g2 = await newAgreement(s2, "lump", 1150, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g2, await day(-9)]));
    await expectDenied(as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number, invoice_date) values ($1,$2,$3,1150,'transfer','F-41',$4)", [org, g2, await day(-8), await day(-12)])), /invalid invoice date/);
    const p = await as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,1150,'transfer') returning id", [org, g2, await day(-8)])).rows[0].id);
    await expectDenied(as({ userId: fin }, async (q) => q("select public.set_sub_invoice_number($1, 'F-42', null, $2)", [p, await day(-12)])), /invalid invoice date/);
    // with no VAT on it, any day up to today
    await as({ userId: fin }, async (q) => q("select public.set_sub_invoice_number($1, 'F-42', 0, $2)", [p, await day(-12)]));
    expect(await dateOf(p)).toBe(await day(-12));
  });
});
