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
  as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since) values ($1,$2,$3,$4) returning id", [org, name, vat, since])).rows[0].id);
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
    expect(await vatOf(g)).toEqual([73.04, 130.43]);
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
  it("his invoice number freezes nothing: a voucher dated back next to one with an invoice still gets its VAT (Munira, round 3)", async () => {
    const { g } = await halfway("فاتورة وتاريخ سابق");
    await as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,$3,1440,'transfer','F-9')", [org, g, await day(-2)]));
    await pay(g, 1380, await day(-5));
    const v = await vatOf(g);
    expect(Math.round(v.reduce((a, b) => a + b, 0) * 100) / 100).toBe(180);
  });
  it("correcting his estimated date moves a voucher with his invoice number too (no Qoyod)", async () => {
    const s = await newSub("مقدّر عليه فاتورة", VAT, await day(-30));
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
    const g = await newAgreement(s, "lump", 1150, null, true);
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,$3,100,0)", [org, g, await day(-10)]));
    await as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, invoice_number) values ($1,$2,$3,1150,'transfer','F-1')", [org, g, await day(-9)]));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-5)]));
    expect(await vatOf(g)).toEqual([0]);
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
 * Abdulaziz's rule on Munira's round 4 (Dec 2026): a part of a voucher once covered by his work carrying no
 * VAT (before his registration) stays VAT-free when that work is reduced or deleted — it is an amount paid
 * ahead to us («دفعات مقدمة»), never a new advance with VAT. A true advance (never covered by VAT-free
 * work) keeps rate/(100+rate) when he was registered on its day.
 */
describe("work reduced after a voucher for work before his registration (Abdulaziz, round 4)", () => {
  const setWork = (g: string, m2: number) =>
    as({ userId: owner }, (q) => q("update public.subcontractor_work set quantity_m2 = $2 where agreement_id = $1", [g, m2]));
  const taxOf = (g: string) =>
    as({ userId: fin }, async (q) => (await q<{ vat: string; taxable: string }>("select vat, taxable from public.subcontractor_payments where agreement_id = $1 order by paid_on, created_at", [g])).rows.map((r) => [Number(r.vat), Number(r.taxable)]));
  const beforeReg = async (name: string, m2: number) => {
    const s = await newSub(name, null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await work(g, m2, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    return { s, g };
  };
  it("1. a measurement sheet cuts 120 m² to 100: the voucher stays 0, not 31.30", async () => {
    const { g } = await beforeReg("تقليص قبل التسجيل", 120);
    await pay(g, 1440, await day(-2));
    await setWork(g, 100);
    expect(await taxOf(g)).toEqual([[0, 0]]);
  });
  it("3. a line recorded twice by mistake is deleted: 0, not 187.83", async () => {
    const { g } = await beforeReg("سطر مكرر", 120);
    await work(g, 120, await day(-13));
    await pay(g, 2880, await day(-2));
    await as({ userId: owner }, async (q) => q("delete from public.subcontractor_work where id = (select id from public.subcontractor_work where agreement_id = $1 order by work_date desc limit 1)", [g]));
    expect(await taxOf(g)).toEqual([[0, 0]]);
  });
  it("4. a true advance keeps its VAT: 150 on 1,150", async () => {
    const s = await newSub("دفعة مقدمة حقيقية", VAT, await day(-7));
    const g = await newAgreement(s, "per_m2", 12, 300);
    expect(await pay(g, 1150, await day(-2))).toEqual({ vat: 150, taxable: 1150, invoice: null });
  });
  it("5. the voucher before the work: 187.83, then 0 with the work, still 0 after the sheet", async () => {
    const s = await newSub("السند قبل الأعمال", null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    await pay(g, 1440, await day(-2));
    expect(await taxOf(g)).toEqual([[187.83, 1440]]);
    await work(g, 120, await day(-14));
    expect(await taxOf(g)).toEqual([[0, 0]]);
    // a measurement sheet (the database's own path: app.measure_sub) — a real reduction, whatever the entry order
    await as({ userId: owner }, async (q) => {
      await q("select set_config('app.measure_sub', 'on', true)");
      await q("update public.subcontractor_work set quantity_m2 = 100 where agreement_id = $1", [g]);
    });
    expect(await taxOf(g)).toEqual([[0, 0]]);
  });
  it("6. work carrying VAT reduced: unchanged, 150 (120 on the work, 30 on the 230 paid ahead)", async () => {
    const s = await newSub("أعمال خاضعة تنقص", VAT, await day(-30));
    const g = await newAgreement(s, "per_m2", 10, 300);
    await work(g, 100, await day(-10));
    await pay(g, 1150, await day(-2));
    await setWork(g, 80);
    expect(await taxOf(g)).toEqual([[150, 1150]]);
  });
  it("7. a voucher dated back next to one with VAT work: 150 and 150, as before", async () => {
    const s = await newSub("سند بتاريخ سابق", VAT, await day(-30));
    const g = await newAgreement(s, "per_m2", 10, 300);
    await work(g, 100, await day(-10));
    await pay(g, 1150, await day(-2));
    await pay(g, 1150, await day(-5));
    expect(await taxOf(g)).toEqual([[150, 1150], [150, 1150]]);
  });
  it("correcting his registration date works the kept part out from scratch: registered before the work → its VAT", async () => {
    const { s, g } = await beforeReg("تصحيح التسجيل", 120);
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
    await pay(g, 1440, await day(-2));
    expect(await taxOf(g)).toEqual([[0, 0]]);
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-20)]));
    await setWork(g, 100);
    expect(await taxOf(g)).toEqual([[187.83, 1440]]);
  });
});

/** Munira, round 5: «once covered» grows only when a voucher is recorded or VAT-free work is added. */
describe("Munira, round 5", () => {
  const taxOf = (g: string) =>
    as({ userId: fin }, async (q) => (await q<{ vat: string }>("select vat from public.subcontractor_payments where agreement_id = $1 order by paid_on, created_at", [g])).rows.map((r) => Number(r.vat)));
  const beforeReg = async (name: string, m2: number) => {
    const s = await newSub(name, null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await work(g, m2, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    return { s, g };
  };
  it("1. cancelling a voucher and recording it again keeps the true advance after it at 150", async () => {
    const { g } = await beforeReg("إلغاء وإعادة", 120);
    const a = await payId(g, 1440, await day(-5));
    await pay(g, 1150, await day(-3));
    expect(await taxOf(g)).toEqual([0, 150]);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'تصحيح المبلغ')", [a]));
    await pay(g, 1440, await day(-5));
    expect(await taxOf(g)).toEqual([0, 150]);
  });
  it("2. correcting only his VAT number keeps the part kept: 0, not 31.30", async () => {
    const { s, g } = await beforeReg("تصحيح الرقم", 120);
    await pay(g, 1440, await day(-2));
    await as({ userId: owner }, (q) => q("update public.subcontractor_work set quantity_m2 = 100 where agreement_id = $1", [g]));
    expect(await taxOf(g)).toEqual([0]);
    await as({ userId: owner }, (q) => q("update public.subcontractors set vat_number = '300000000000013' where id = $1", [s]));
    expect(await taxOf(g)).toEqual([0]);
  });
  it("3. a work date typed before his registration and corrected back: 300 again", async () => {
    const s = await newSub("تاريخ بالغلط", VAT, await day(-30));
    const g = await newAgreement(s, "per_m2", 10, 300);
    await work(g, 100, await day(-10));
    await pay(g, 2300, await day(-5));
    expect(await taxOf(g)).toEqual([300]);
    await as({ userId: owner }, async (q) => q("update public.subcontractor_work set work_date = $2 where agreement_id = $1", [g, await day(-40)]));
    await as({ userId: owner }, async (q) => q("update public.subcontractor_work set work_date = $2 where agreement_id = $1", [g, await day(-10)]));
    expect(await taxOf(g)).toEqual([300]);
  });
  it("4. «(شامل الضريبة)» is frozen with the work total it stands next to", async () => {
    const { g } = await beforeReg("ثابت مع المنفذ", 120);
    await pay(g, 1440, await day(-2));
    await work(g, 10, await day(-4));
    const r = await as({ userId: fin }, async (q) => (await q<{ earned_vat: boolean; earned_then: string }>("select earned_vat, earned_then from public.subcontractor_payments where agreement_id = $1", [g])).rows[0]);
    expect(r).toEqual({ earned_vat: false, earned_then: "1440.00" });
  });
});

/**
 * Munira, round 6: what was paid ahead for VAT-free work later reduced is kept on the agreement, from the
 * work side (it rises only when VAT-free work already paid for is reduced or deleted; work added uses it
 * first) — never per voucher, so entry order and corrected dates can't move it.
 */
describe("Munira, round 6", () => {
  const taxOf = (g: string) =>
    as({ userId: fin }, async (q) => (await q<{ vat: string }>("select vat from public.subcontractor_payments where agreement_id = $1 order by paid_on, created_at", [g])).rows.map((r) => Number(r.vat)));
  const setWork = (g: string, m2: number) =>
    as({ userId: owner }, (q) => q("update public.subcontractor_work set quantity_m2 = $2 where agreement_id = $1", [g, m2]));
  const beforeReg = async (name: string, m2: number) => {
    const s = await newSub(name, null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await work(g, m2, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    return { s, g };
  };
  it("1. the same vouchers in either entry order: 0 and 187.83", async () => {
    const one = await beforeReg("ترتيب أ", 120);
    await pay(one.g, 1440, await day(-2));
    await pay(one.g, 1440, await day(-5));
    const two = await beforeReg("ترتيب ب", 120);
    await pay(two.g, 1440, await day(-5));
    await pay(two.g, 1440, await day(-2));
    expect(await taxOf(one.g)).toEqual([0, 187.83]);
    expect(await taxOf(two.g)).toEqual([0, 187.83]);
  });
  it("2. a forgotten VAT-free line after a sheet uses the part kept: still 73.04", async () => {
    const { g } = await beforeReg("سطر منسي", 120);
    await pay(g, 2000, await day(-2));
    expect(await taxOf(g)).toEqual([73.04]);
    await setWork(g, 100);
    expect(await taxOf(g)).toEqual([73.04]);
    await work(g, 20, await day(-13));
    expect(await taxOf(g)).toEqual([73.04]);
  });
  it("3. a work date typed before his registration, the voucher, then the date corrected (or the line entered again): 300", async () => {
    for (const fix of ["date", "again"] as const) {
      const s = await newSub("تاريخ ثم سند " + fix, VAT, await day(-30));
      const g = await newAgreement(s, "per_m2", 10, 300);
      await work(g, 100, await day(-40));
      await pay(g, 2300, await day(-5));
      expect(await taxOf(g)).toEqual([169.57]);
      if (fix === "date") await as({ userId: owner }, async (q) => q("update public.subcontractor_work set work_date = $2 where agreement_id = $1", [g, await day(-10)]));
      else {
        await as({ userId: owner }, (q) => q("delete from public.subcontractor_work where agreement_id = $1", [g]));
        await work(g, 100, await day(-10));
      }
      expect(await taxOf(g)).toEqual([300]);
    }
  });
  it("4. the part kept goes once work with VAT covers it: a later true advance keeps its VAT (178.17)", async () => {
    const { g } = await beforeReg("يغطيه خاضع", 120);
    await pay(g, 1440, await day(-3));
    await as({ userId: owner }, (q) => q("delete from public.subcontractor_work where agreement_id = $1", [g]));
    await work(g, 120, await day(-5));
    expect(await taxOf(g)).toEqual([187.83]);
    await pay(g, 1366, await day(-1));
    expect(await taxOf(g)).toEqual([187.83, 178.17]);
  });
  it("5. correcting his estimated registration date with the work still before it keeps the part kept: 0", async () => {
    const { s, g } = await beforeReg("تصحيح تقديري", 120);
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
    await pay(g, 1440, await day(-2));
    await setWork(g, 100);
    expect(await taxOf(g)).toEqual([0]);
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-8)]));
    expect(await taxOf(g)).toEqual([0]);
  });
});

/**
 * Munira, round 7: what is kept is a record tied to the voucher that paid for the work and to that work's
 * date — gone with the voucher, counted only while that date is before his registration, made only by a
 * real reduction (a measurement sheet, or work that was there before the voucher), never by a line added
 * after the vouchers and deleted.
 */
describe("Munira, round 7", () => {
  const taxOf = (g: string) =>
    as({ userId: fin }, async (q) => (await q<{ vat: string }>("select vat from public.subcontractor_payments where agreement_id = $1 order by paid_on, created_at", [g])).rows.map((r) => Number(r.vat)));
  const setWork = (g: string, m2: number) =>
    as({ userId: owner }, (q) => q("update public.subcontractor_work set quantity_m2 = $2 where agreement_id = $1", [g, m2]));
  const beforeReg = async (name: string, m2: number) => {
    const s = await newSub(name, null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await work(g, m2, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    return { s, g };
  };
  it("1. the voucher that paid for it cancelled: the part kept goes with it (0, 150)", async () => {
    const { g } = await beforeReg("إلغاء بعد الحفظ", 120);
    const a = await payId(g, 1440, await day(-3));
    await setWork(g, 100);
    expect(await taxOf(g)).toEqual([0]);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'تصحيح')", [a]));
    await pay(g, 1200, await day(-3));
    await pay(g, 1150, await day(-1));
    expect(await taxOf(g)).toEqual([0, 150]);
  });
  it("2. sheet then registration date corrected, or the other way round: 187.83 both ways", async () => {
    for (const first of ["sheet", "date"] as const) {
      const { s, g } = await beforeReg("ترتيب التصحيح " + first, 120);
      await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s]));
      await pay(g, 1440, await day(-2));
      const fixDate = () => as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, day20]));
      const day20 = await day(-20);
      if (first === "sheet") { await setWork(g, 100); await fixDate(); } else { await fixDate(); await setWork(g, 100); }
      expect(await taxOf(g)).toEqual([187.83]);
    }
  });
  it("3. a VAT-free line added by mistake after the vouchers and deleted: the true advance keeps its 150", async () => {
    const { g } = await beforeReg("سطر بالغلط", 120);
    await pay(g, 1440, await day(-5));
    await pay(g, 1150, await day(-2), "F-77");
    expect(await taxOf(g)).toEqual([0, 150]);
    await work(g, 120, await day(-13));
    expect(await taxOf(g)).toEqual([0, 0]);
    await as({ userId: owner }, async (q) => q("delete from public.subcontractor_work where agreement_id = $1 and work_date = $2", [g, await day(-13)]));
    expect(await taxOf(g)).toEqual([0, 150]);
  });
});

/**
 * Munira, round 8: cancelling the voucher that held what is kept gives that reduction again to the vouchers
 * that existed when it was made, as if the cancelled one had never been — the same result whichever
 * duplicate is cancelled.
 */
describe("Munira, round 8", () => {
  const taxOf = (g: string) =>
    as({ userId: fin }, async (q) => (await q<{ vat: string }>("select vat from public.subcontractor_payments where agreement_id = $1 order by paid_on, created_at", [g])).rows.map((r) => Number(r.vat)));
  const sheet = (g: string, m2: number) =>
    as({ userId: owner }, async (q) => {
      await q("select set_config('app.measure_sub', 'on', true)");
      await q("update public.subcontractor_work set quantity_m2 = $2 where agreement_id = $1", [g, m2]);
    });
  const cancel = (id: string) => as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'مكرر بالخطأ')", [id]));
  const beforeReg = async (name: string) => {
    const s = await newSub(name, null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await work(g, 120, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    return g;
  };
  it("two vouchers recorded twice, a sheet, one cancelled: 0 whichever goes", async () => {
    for (const which of [0, 1]) {
      const g = await beforeReg("مكرر " + which);
      const ids = [await payId(g, 1440, await day(-3)), await payId(g, 1440, await day(-3))];
      await sheet(g, 100);
      await cancel(ids[which]);
      expect(await taxOf(g)).toEqual([0]);
    }
  });
  it("1,440 then 1,300, a sheet, the first cancelled: 0, not 13.04", async () => {
    const g = await beforeReg("سندان مختلفان");
    const a = await payId(g, 1440, await day(-5));
    await pay(g, 1300, await day(-3));
    await sheet(g, 100);
    await cancel(a);
    expect(await taxOf(g)).toEqual([0]);
  });
  it("a true advance recorded before the sheet keeps its 150 when the voucher that paid for the work is cancelled and recorded again", async () => {
    const g = await beforeReg("دفعة مقدمة قبل الكشف");
    const a = await payId(g, 1440, await day(-5));
    await pay(g, 1150, await day(-2));
    await sheet(g, 100);
    await cancel(a);
    await pay(g, 1200, await day(-5));
    expect(await taxOf(g)).toEqual([0, 150]);
  });
});

/** Munira, round 9: a cancellation works out every reduction on the agreement again, as if it had never been. */
describe("Munira, round 9", () => {
  const taxOf = (g: string) =>
    as({ userId: fin }, async (q) => (await q<{ vat: string }>("select vat from public.subcontractor_payments where agreement_id = $1 order by paid_on, created_at", [g])).rows.map((r) => Number(r.vat)));
  const sheet = (g: string, m2: number) =>
    as({ userId: owner }, async (q) => {
      await q("select set_config('app.measure_sub', 'on', true)");
      await q("update public.subcontractor_work set quantity_m2 = $2 where agreement_id = $1", [g, m2]);
    });
  const cancel = (id: string) => as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'بالغلط')", [id]));
  const setup = async (name: string) => {
    const s = await newSub(name, null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    await work(g, 120, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    return g;
  };
  it("1. cancelling a voucher before the one holding it: the true advance after gets its 26.09", async () => {
    const g = await setup("قبل الماسك");
    const a = await payId(g, 1000, await day(-6));
    await pay(g, 400, await day(-5));
    await sheet(g, 100);
    await cancel(a);
    await pay(g, 1000, await day(-1));
    expect(await taxOf(g)).toEqual([0, 26.09]);
  });
  it("2. cancelling an early advance that held nothing: the voucher left paid for VAT-free work only (0)", async () => {
    const s = await newSub("مقدمة مبكرة", null, null);
    const g = await newAgreement(s, "per_m2", 12, 300);
    const a = await payId(g, 1300, await day(-20));
    await work(g, 120, await day(-14));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    await pay(g, 1440, await day(-5));
    await sheet(g, 100);
    await cancel(a);
    expect(await taxOf(g)).toEqual([0]);
  });
});
