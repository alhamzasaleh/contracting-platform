import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * A subcontractor's VAT (piece 2a, Abdulaziz's sheet on Saleh's answers, 15 Dec 2026): every work line
 * keeps before VAT / VAT / total, by whether he was VAT-registered on its date and whether the agreed
 * price includes VAT. His balance is on the total. Figures are the sheet's acceptance criteria.
 */
let owner: string, fin: string, field: string, org: string, contract: string;
const VAT = "300000000000003";
const day = (offset: number) =>
  as({ userId: owner }, async (q) => (await q<{ d: string }>("select (((now() at time zone 'Asia/Riyadh')::date) + $1::int)::text as d", [offset])).rows[0].d);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007301");
  fin = await createUser("966500007302");
  field = await createUser("966500007303");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org VAT') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance'),($1,$3,'field')", [org, fin, field]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو سعد','966511117979','1099999998') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',50000,50000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',((now() at time zone 'Asia/Riyadh')::date) - 30,60,50000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,50000,'custom')", [org, contract]);
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '30 days' where id = $1", [contract]));
});
afterAll(closePool);

const newSub = (name: string, vat: string | null, since: string | null) =>
  as({ userId: owner }, async (q) =>
    (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, vat_number, vat_since, phone) values ($1,$2,$3,$4, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org, name, vat, since])).rows[0].id);
const newAgreement = (sub: string, basis: "per_m2" | "lump", rate: number, qty: number | null, inclusive = false) =>
  as({ userId: owner }, async (q) =>
    (await q<{ id: string }>(
      "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'أسقف',$4,$5,$6,'weekly',false,$7) returning id",
      [org, sub, contract, basis, rate, qty, inclusive],
    )).rows[0].id);
type Line = { base: string; net: string; vat: string; amount: string };
const work = (agreement: string, values: { m2?: number; percent?: number; on?: string }) =>
  as({ userId: owner }, async (q) => {
    const r = (await q<Line>(
      "insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, percent, amount) values ($1,$2,coalesce($3::date, ((now() at time zone 'Asia/Riyadh')::date)),$4,$5,0) returning base, net, vat, amount",
      [org, agreement, values.on ?? null, values.m2 ?? null, values.percent ?? null],
    )).rows[0];
    return { net: Number(r.net), vat: Number(r.vat), amount: Number(r.amount) };
  });
const lines = (agreement: string) =>
  as({ userId: owner }, async (q) =>
    (await q<Line>("select base, net, vat, amount from public.subcontractor_work where agreement_id = $1 order by work_date, created_at", [agreement])).rows.map((r) => ({ net: Number(r.net), vat: Number(r.vat), amount: Number(r.amount) })));

describe("A. per m², registered from the start, 400 m² × 15 before VAT", () => {
  let g = "";
  it("each work line: before VAT, 15 % VAT, total (A2)", async () => {
    const s = await newSub("مؤسسة الإتقان", VAT, await day(-30));
    g = await newAgreement(s, "per_m2", 15, 400);
    expect(await work(g, { m2: 150 })).toEqual({ net: 2250, vat: 337.5, amount: 2587.5 });
    expect(await work(g, { m2: 100 })).toEqual({ net: 1500, vat: 225, amount: 1725 });
  });
  it("rounding per line, half away from zero: 33.30 m² × 15 = 499.50 + 74.93 = 574.43 (A9)", async () => {
    expect(await work(g, { m2: 33.3 })).toEqual({ net: 499.5, vat: 74.93, amount: 574.43 });
  });
  it("the same agreement for a subcontractor not registered: no VAT (A8)", async () => {
    const s = await newSub("ورشة بدون رقم", null, null);
    const g2 = await newAgreement(s, "per_m2", 15, 400);
    expect(await work(g2, { m2: 150 })).toEqual({ net: 2250, vat: 0, amount: 2250 });
  });
});

describe("B. a price that includes VAT", () => {
  it("a lump sum for a registered subcontractor, before VAT by default; switched to «includes VAT» before any voucher, its work follows (B3)", async () => {
    const s = await newSub("مؤسسة البناء", VAT, await day(-30));
    const g = await newAgreement(s, "lump", 11500, null);
    expect(await work(g, { percent: 40 })).toEqual({ net: 4600, vat: 690, amount: 5290 });
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set price_includes_vat = true where id = $1", [g]));
    expect(await lines(g)).toEqual([{ net: 4000, vat: 600, amount: 4600 }]);
    // after his first voucher the basis is fixed
    await as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method) values ($1,$2,1000,'cash')", [org, g]));
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set price_includes_vat = false where id = $1", [g])), /vat basis locked/);
  });
  it("a stage payment of the cameras order (6,382.50 incl. VAT) splits 3,191.25 = 2,775.00 + 416.25 (B1)", async () => {
    const s = await newSub("عدسة رؤيا", VAT, await day(-30));
    const g = await asAdmin(async (q) =>
      (await q<{ id: string }>(
        "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'كاميرات','lump',6382.5,'stages',false,true) returning id",
        [org, s, contract],
      )).rows[0].id);
    const r = await asAdmin(async (q) => {
      await q("select set_config('app.sub_due', 'on', true)");
      return (await q<Line>("insert into public.subcontractor_work (organization_id, agreement_id, percent, amount, auto) values ($1,$2,50,3191.25,true) returning base, net, vat, amount", [org, g])).rows[0];
    });
    expect([Number(r.net), Number(r.vat), Number(r.amount)]).toEqual([2775, 416.25, 3191.25]);
  });
  it("users never set the review mark; only an explicit answer clears it, never another save (Sara / Munira)", async () => {
    const s = await newSub("مقاول مراجعة", VAT, await day(-30));
    await expectDenied(
      as({ userId: owner }, (q) =>
        q("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule, auto_progress, vat_review) values ($1,$2,$3,'x','lump',100,'weekly',false,true)", [org, s, contract])),
      /set by the database/,
    );
    const g = await newAgreement(s, "lump", 100, null);
    await asAdmin((q) => q("update public.subcontractor_agreements set vat_review = true where id = $1", [g]));
    const review = () => as({ userId: owner }, async (q) => (await q<{ r: boolean }>("select vat_review as r from public.subcontractor_agreements where id = $1", [g])).rows[0].r);
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set scope = 'أسقف الدور الأول', status = 'closed' where id = $1", [g]));
    expect(await review()).toBe(true);
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'active', price_includes_vat = true, vat_review = false where id = $1", [g]));
    expect(await review()).toBe(false);
  });
  it("an agreement still to review can be answered after a voucher (the question is asked once), then it is fixed", async () => {
    const s = await newSub("مقاول سؤال مفتوح", VAT, await day(-30));
    const g = await newAgreement(s, "lump", 11500, null, true);
    await asAdmin((q) => q("update public.subcontractor_agreements set vat_review = true where id = $1", [g]));
    expect(await work(g, { percent: 50 })).toEqual({ net: 5000, vat: 750, amount: 5750 });
    await as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method) values ($1,$2,5750,'cash')", [org, g]));
    // the owner: his quote was before VAT
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set price_includes_vat = false, vat_review = false where id = $1", [g]));
    expect(await lines(g)).toEqual([{ net: 5750, vat: 862.5, amount: 6612.5 }]);
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set price_includes_vat = true where id = $1", [g])), /vat basis locked/);
  });
  it("changing the basis of an agreement under review is its answer: the question closes, then the basis is fixed (Munira, round 2)", async () => {
    const s = await newSub("مقاول جواب واحد", VAT, await day(-30));
    const g = await newAgreement(s, "lump", 1000, null, true);
    await asAdmin((q) => q("update public.subcontractor_agreements set vat_review = true where id = $1", [g]));
    await as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method) values ($1,$2,100,'cash')", [org, g]));
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set price_includes_vat = false where id = $1", [g]));
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set price_includes_vat = true where id = $1", [g])), /vat basis locked/);
  });
  it("a subcontractor registered later: his running lump sums keep their figures and are asked about (Munira)", async () => {
    const s = await newSub("مقاول تسجّل لاحقاً", null, null);
    const g = await newAgreement(s, "lump", 10000, null);
    const m = await newAgreement(s, "per_m2", 10, 100);
    await work(g, { percent: 50, on: await day(-3) });
    await as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,5000,'cash')", [org, g, await day(-2)]));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-1)]));
    const r = await as({ userId: owner }, async (q) =>
      (await q<{ id: string; inc: boolean; rev: boolean }>("select id, price_includes_vat as inc, vat_review as rev from public.subcontractor_agreements where subcontractor_id = $1", [s])).rows);
    expect(r.find((x) => x.id === g)).toMatchObject({ inc: true, rev: true });
    // per m² is before VAT (Saleh): not asked
    expect(r.find((x) => x.id === m)).toMatchObject({ inc: false, rev: false });
    // the rest of the lump sum: 5,000 including VAT, not 5,750
    expect(await work(g, { percent: 50 })).toEqual({ net: 4347.83, vat: 652.17, amount: 5000 });
  });
  it("a closed lump sum of a subcontractor registered later is taken as VAT-inclusive, not asked: its work and balance don't change (Saleh, Dec 2026)", async () => {
    const s = await newSub("مقاول باتفاقية مقفلة", null, null);
    const g = await newAgreement(s, "lump", 3000, null);
    await work(g, { percent: 100, on: await day(-5) });
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'closed' where id = $1", [g]));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-10)]));
    const r = await as({ userId: owner }, async (q) =>
      (await q<{ inc: boolean; rev: boolean; amount: string }>("select a.price_includes_vat as inc, a.vat_review as rev, (select sum(w.amount) from public.subcontractor_work w where w.agreement_id = a.id) as amount from public.subcontractor_agreements a where a.id = $1", [g])).rows[0]);
    expect({ inc: r.inc, rev: r.rev, amount: Number(r.amount) }).toEqual({ inc: true, rev: false, amount: 3000 });
  });
});

describe("C. registered half way (300 m² × 12 before VAT)", () => {
  let s = "", g = "";
  it("work before his registration carries no VAT; after it 15 % (C1, C2)", async () => {
    s = await newSub("ورشة المنتصف", null, null);
    g = await newAgreement(s, "per_m2", 12, 300);
    expect(await work(g, { m2: 120, on: await day(-14) })).toEqual({ net: 1440, vat: 0, amount: 1440 });
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(-7)]));
    expect(await work(g, { m2: 100, on: await day(-6) })).toEqual({ net: 1200, vat: 180, amount: 1380 });
    // the line before his registration is unchanged
    expect((await lines(g))[0]).toEqual({ net: 1440, vat: 0, amount: 1440 });
  });
  it("his balance is on the totals (C4): 1,440 + 1,380 + 1,104 − 2,000 = 1,924", async () => {
    await as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,2000,'transfer')", [org, g, await day(-5)]));
    expect(await work(g, { m2: 80, on: await day(-1) })).toEqual({ net: 960, vat: 144, amount: 1104 });
    const bal = await as({ userId: fin }, async (q) =>
      Number((await q<{ b: string }>("select (select sum(amount) from public.subcontractor_work where agreement_id = $1) - (select sum(amount) from public.subcontractor_payments where agreement_id = $1) as b", [g])).rows[0].b));
    expect(bal).toBe(1924);
  });
  it("moving his registration date back over a voucher is refused (C5)", async () => {
    await expectDenied(as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-14)])), /vat date has vouchers/);
  });
  it("moving it forward with no voucher after: his lines follow; a closed agreement's too", async () => {
    const s2 = await newSub("مقاول تقديم التاريخ", VAT, await day(-20));
    const g2 = await newAgreement(s2, "per_m2", 10, 100);
    await work(g2, { m2: 10, on: await day(-10) });
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'closed' where id = $1", [g2]));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s2, await day(-5)]));
    expect(await lines(g2)).toEqual([{ net: 100, vat: 0, amount: 100 }]);
  });
  it("a date the database estimated (existing subcontractors) is corrected once from his certificate, whatever his vouchers (Munira)", async () => {
    const s2 = await newSub("مقاول تاريخ مقدّر", VAT, await day(-40));
    const g2 = await newAgreement(s2, "per_m2", 10, 100);
    await work(g2, { m2: 10, on: await day(-30) });
    await as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,115,'cash')", [org, g2, await day(-25)]));
    await asAdmin((q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s2]));
    await as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s2, await day(-20)]));
    expect(await lines(g2)).toEqual([{ net: 100, vat: 0, amount: 100 }]);
    // corrected = confirmed: the voucher rule applies again
    await expectDenied(as({ userId: owner }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s2, await day(-35)])), /vat date has vouchers/);
  });
  it("an empty date sent for a registered subcontractor keeps his date: never moved over his vouchers (Munira, round 2)", async () => {
    const s2 = await newSub("مقاول تاريخ فاضي", VAT, await day(-30));
    const g2 = await newAgreement(s2, "per_m2", 10, 100);
    await work(g2, { m2: 10, on: await day(-20) });
    await as({ userId: fin }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,115,'cash')", [org, g2, await day(-10)]));
    await as({ userId: owner }, (q) => q("update public.subcontractors set vat_since = null where id = $1", [s2]));
    const d = await as({ userId: owner }, async (q) => (await q<{ d: string }>("select vat_since::text as d from public.subcontractors where id = $1", [s2])).rows[0].d);
    expect(d).toBe(await day(-30));
    expect(await lines(g2)).toEqual([{ net: 100, vat: 15, amount: 115 }]);
  });
  it("users never mark a date as estimated", async () => {
    const s2 = await newSub("مقاول علامة", VAT, await day(-2));
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractors set vat_since_estimated = true where id = $1", [s2])), /set by the database/);
  });
  it("a VAT number filled by reading his quote (no date) on a day with a voucher is accepted: today, no voucher before it changes (Munira)", async () => {
    const s2 = await newSub("مقاول من عرضه", null, null);
    const g2 = await newAgreement(s2, "lump", 1000, null);
    await as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method) values ($1,$2,100,'cash')", [org, g2]));
    await as({ userId: owner }, (q) => q("update public.subcontractors set vat_number = $2 where id = $1", [s2, VAT]));
  });
});

describe("his registration date", () => {
  it("never in the future; cleared with his VAT number; set to today when a number comes without it", async () => {
    const s = await newSub("مقاول تواريخ", null, null);
    await expectDenied(as({ userId: owner }, async (q) => q("update public.subcontractors set vat_number = $2, vat_since = $3 where id = $1", [s, VAT, await day(1)])), /future date/);
    await as({ userId: owner }, (q) => q("update public.subcontractors set vat_number = $2 where id = $1", [s, VAT]));
    const r = await as({ userId: owner }, async (q) => (await q<{ d: string | null }>("select vat_since::text as d from public.subcontractors where id = $1", [s])).rows[0].d);
    expect(r).toBe(await day(0));
    await as({ userId: owner }, (q) => q("update public.subcontractors set vat_number = null where id = $1", [s]));
    const c = await as({ userId: owner }, async (q) => (await q<{ d: string | null }>("select vat_since::text as d from public.subcontractors where id = $1", [s])).rows[0].d);
    expect(c).toBe(null);
  });
  it("a field supervisor (no costs.view, no finance.manage) can't set it nor move it, nor answer an agreement's VAT question", async () => {
    const s = await newSub("مقاول للمشرف", VAT, await day(-10));
    await expectDenied(as({ userId: field }, async (q) => q("update public.subcontractors set vat_since = $2 where id = $1", [s, await day(-1)])));
    const g = await newAgreement(s, "lump", 100, null);
    const n = await as({ userId: field }, async (q) => (await q("update public.subcontractor_agreements set price_includes_vat = true where id = $1", [g])).rowCount);
    expect(n).toBe(0);
    // and he reads no work amounts
    const w = await as({ userId: field }, async (q) => (await q("select vat from public.subcontractor_work where agreement_id = $1", [g])).rowCount);
    expect(w).toBe(0);
  });
});

describe("the project's cost counts his work before VAT (the company recovers it)", () => {
  it("400 m² × 15 before VAT: cost 6,000, not 6,900 (rule 9, Munira)", async () => {
    await asAdmin((q) => q("update public.organizations set vat_number = '311111111100003', vat_since = now() - interval '60 days' where id = $1", [org]));
    const s = await newSub("مقاول التكلفة", VAT, await day(-30));
    const c2 = await as({ userId: owner }, async (q) => {
      const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل التكلفة','966511117970','1099999998') returning id", [org])).rows[0].id;
      const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
      await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',50000,50000)", [org, quote]);
      await q("select public.issue_quote($1, null)", [quote]);
      const c = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',((now() at time zone 'Asia/Riyadh')::date) - 30,60,50000,'sent') returning id", [org, quote, client])).rows[0].id;
      await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,50000,'custom')", [org, c]);
      return c;
    });
    await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '30 days' where id = $1", [c2]));
    const g = await as({ userId: owner }, async (q) =>
      (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'أسقف','per_m2',15,400,'weekly',false) returning id", [org, s, c2])).rows[0].id);
    await work(g, { m2: 400 });
    const cost = await asAdmin(async (q) => Number((await q<{ s: string }>("select subcontractors as s from private.project_actuals($1)", [c2])).rows[0].s));
    expect(cost).toBe(6000);
  });
});

describe("a measurement sheet's trim keeps the line's price before VAT", () => {
  it("100 m² × 10 before VAT (1,150 with VAT) trimmed to 80 m²: 800 + 120 = 920", async () => {
    const s = await newSub("مقاول القص", VAT, await day(-30));
    const g = await newAgreement(s, "per_m2", 10, 100);
    await work(g, { m2: 100, on: await day(-2) });
    await asAdmin(async (q) => {
      await q("select set_config('app.measure_sub', 'on', true)");
      await q("update public.subcontractor_work set quantity_m2 = 80 where agreement_id = $1", [g]);
    });
    expect(await lines(g)).toEqual([{ net: 800, vat: 120, amount: 920 }]);
  });
});
