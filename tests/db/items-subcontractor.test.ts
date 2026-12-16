import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * The subcontractor of an items quote, from his own quote (owner, Dec 2026 — Q-2026-005 was sent
 * with no subcontractor on its service): he is matched or added (VAT number → unified number →
 * name), a service may have several, each quote carries its own with his payment terms; issuing /
 * sending needs one; on the client's acceptance his agreement opens with a schedule tied to the
 * order's stages (the advance at acceptance, a stage's payment when the client receives it), and
 * finance is told when a payment falls due. Figures from Abdulaziz's sheet.
 */
let owner: string, sup: string, viewer: string, other: string, org: string, orgB: string, client: string, service: string, defaultSub: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const ORDER = {
  days: 10,
  warrantyMonths: 12,
  payments: [
    { label: "مقدم", percent: 60, event: "signing" },
    { label: "عند التسليم", percent: 40, event: "handover" },
  ],
};
const view = (order: unknown = ORDER) => JSON.stringify({ service: "items", items: [], workTypes: [], order });
const TERMS = [
  { percent: 50, event: "signing" },
  { percent: 40, event: "stage", stage: "توريد الأجهزة" },
  { percent: 10, event: "stage", stage: "التسليم" },
];

async function itemsQuote(q: Q, cost = 5550, vatPercent = 0, opts: { order?: unknown; selection?: unknown } = {}): Promise<{ id: string; number: string }> {
  const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service, service_id) values ($1,$2,'items',$3) returning id, number", [org, client, service]);
  const v = await asServer<{ id: string }>(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,$5::jsonb,'{}',$3,8099,$4,0,8099) returning id", [org, r.rows[0].id, view(opts.order), vatPercent, JSON.stringify(opts.selection ?? {})]);
  await asServer(q, "insert into public.quote_version_costs (quote_version_id, organization_id, cost, cost_with_contingency, margin_percent, lines) values ($1,$2,$3,$3,28,'[]')", [v.rows[0].id, org, cost]);
  await q("update public.quotes set current_version = 1 where id = $1", [r.rows[0].id]);
  return r.rows[0];
}
const svc = <T extends Record<string, unknown>>(sql: string, params: unknown[]) => as("service_role", (q) => q<T>(sql, params));
const accept = (n: string, t: string) =>
  svc<{ ok: boolean }>("select public.portal_accept_quote($1,$2,'الشيخ صالح','1.2.3.4','iPhone',1) as ok", [n, t]).then((r) => r.rows[0].ok);
const ensure = (user: string, p: { name: string; vat?: string | null; cr?: string | null; id?: string | null; service?: string | null }) =>
  as({ userId: user }, async (q) =>
    (await q<{ id: string; matched: string | null; created: boolean }>("select * from public.ensure_subcontractor($1,$2,$3,$4,$5,$6)", [org, p.name, p.vat ?? null, p.cr ?? null, p.id ?? null, p.service ?? null])).rows[0],
  );
const setSub = (user: string, quote: string, sub: string | null, terms: unknown) =>
  as({ userId: user }, (q) => q("select public.set_quote_subcontractor($1,$2,$3::jsonb)", [quote, sub, terms == null ? null : JSON.stringify(terms)]));
const issueAndSend = (quote: string, t: string) =>
  as({ userId: owner }, async (q) => {
    await q("select public.issue_quote($1, current_date + 7)", [quote]);
    await q("select public.issue_quote_link($1,$2)", [quote, hash(tok(t))]);
  });
const contractOf = (quote: string) => asAdmin((q) => q<{ id: string; number: string }>("select id, number from public.contracts where quote_id = $1", [quote])).then((r) => r.rows[0]);
const dues = (contract: string) =>
  asAdmin((q) => q<{ seq: number; percent: string; amount: string; event: string; stage: string | null; due: boolean }>(
    "select d.seq, d.percent, d.amount, d.event, d.stage, d.due_at is not null as due from public.subcontractor_dues d where d.contract_id = $1 order by d.seq", [contract]));
const earned = (contract: string) =>
  asAdmin((q) => q<{ n: string }>("select coalesce(sum(w.amount), 0) as n from public.subcontractor_work w join public.subcontractor_agreements a on a.id = w.agreement_id where a.contract_id = $1", [contract])).then((r) => r.rows[0].n);
const confirmStage = (contract: string, name: string) =>
  asAdmin((q) => q("update public.project_stages set status = 'confirmed', progress = 100, confirmed_at = now() where contract_id = $1 and name = $2", [contract, name]));

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500031001");
  sup = await createUser("966500031002");
  viewer = await createUser("966500031003");
  other = await createUser("966500031004");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  orgB = await as({ userId: other }, async (q) => (await q<{ id: string }>("select public.create_organization('Org B') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    await q("update public.organizations set vat_number = '311111111111113', cr_number = '1010101010' where id = $1", [org]);
    // the supervisor here quotes without seeing costs
    await q(`insert into public.memberships (organization_id, user_id, role, permission_overrides)
             values ($1,$2,'supervisor','{"grant":[],"deny":["costs.view"]}'),($1,$3,'viewer','{"grant":[],"deny":[]}')`, [org, sup, viewer]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'الشيخ صالح','966511119911','1000000008') returning id", [org])).rows[0].id;
    defaultSub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مؤسسة عدسة رؤيا', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
    service = (await q<{ id: string }>("insert into public.services (organization_id, code, name_ar, pricing, order_days, warranty_months) values ($1,'cctv-s1','كاميرات وأنظمة أمنية','items',10,12) returning id", [org])).rows[0].id;
  });
});
afterAll(closePool);

describe("matching or adding the subcontractor from his quote", () => {
  let aman: string;
  it("a new one is added with his VAT and unified numbers, joins the service and becomes its default when it has none", async () => {
    const r = await ensure(owner, { name: "شركة الأمان للأنظمة", vat: "310123456700003", cr: "1010999999", service });
    expect(r.created).toBe(true);
    aman = r.id;
    const s = await asAdmin((q) => q("select name, vat_number, cr_number from public.subcontractors where id = $1", [aman]));
    expect(s.rows[0]).toEqual({ name: "شركة الأمان للأنظمة", vat_number: "310123456700003", cr_number: "1010999999" });
    const links = await asAdmin((q) => q("select subcontractor_id from public.service_subcontractors where service_id = $1", [service]));
    expect(links.rows.map((x) => x.subcontractor_id)).toEqual([aman]);
    const svcRow = await asAdmin((q) => q("select subcontractor_id from public.services where id = $1", [service]));
    expect(svcRow.rows[0].subcontractor_id).toBe(aman);
  });

  it("the same VAT number is the same card, whatever the name (never a second card, the name unchanged)", async () => {
    const r = await ensure(owner, { name: "مؤسسة الامان", vat: "310123456700003" });
    expect(r).toMatchObject({ id: aman, created: false, matched: "vat" });
    expect((await asAdmin((q) => q("select count(*)::int as n from public.subcontractors where organization_id = $1 and vat_number = '310123456700003'", [org]))).rows[0].n).toBe(1);
    expect((await asAdmin((q) => q("select name from public.subcontractors where id = $1", [aman]))).rows[0].name).toBe("شركة الأمان للأنظمة");
  });

  it("then the unified number, then the name (folded): an empty VAT / unified number is filled, never replaced", async () => {
    const byCr = await ensure(owner, { name: "اسم آخر", cr: "1010999999" });
    expect(byCr).toMatchObject({ id: aman, matched: "cr" });
    const byName = await ensure(owner, { name: "شركة  عدسه رؤيا", vat: "300000000000003", cr: "2050000000" });
    expect(byName).toMatchObject({ id: defaultSub, matched: "name", created: false });
    const s = await asAdmin((q) => q("select vat_number, cr_number from public.subcontractors where id = $1", [defaultSub]));
    expect(s.rows[0]).toEqual({ vat_number: "300000000000003", cr_number: "2050000000" });
    // a later read never replaces them
    await ensure(owner, { name: "مؤسسة عدسة رؤيا", vat: "300000000000003", cr: "2050000001" });
    expect((await asAdmin((q) => q("select cr_number from public.subcontractors where id = $1", [defaultSub]))).rows[0].cr_number).toBe("2050000000");
  });

  it("a name on file with another VAT number is never linked by itself: the user picks", async () => {
    await expectDenied(ensure(owner, { name: "شركة الأمان للأنظمة", vat: "399999999999993" }), /name taken/);
    const picked = await ensure(owner, { name: "شركة الأمان للأنظمة", vat: "399999999999993", id: aman });
    expect(picked).toMatchObject({ id: aman, matched: "picked" });
    // his VAT number on file stays
    expect((await asAdmin((q) => q("select vat_number from public.subcontractors where id = $1", [aman]))).rows[0].vat_number).toBe("310123456700003");
  });

  it("our own VAT / unified numbers (the «client» box of his quote) are never taken as his", async () => {
    const r = await ensure(owner, { name: "مؤسسة الخليج للأمن", vat: "311111111111113", cr: "1010101010" });
    expect(r.created).toBe(true);
    expect((await asAdmin((q) => q("select vat_number, cr_number from public.subcontractors where id = $1", [r.id]))).rows[0]).toEqual({ vat_number: null, cr_number: null });
  });

  it("only with quotes.manage or catalogue.manage, plus costs.view; never another organization", async () => {
    await expectDenied(ensure(viewer, { name: "مقاول ما" }), /not allowed/);
    await expectDenied(ensure(other, { name: "مقاول ما" }), /not allowed/);
    // a supervisor has quotes.manage but no costs.view
    await expectDenied(ensure(sup, { name: "مقاول ما" }), /not allowed/);
  });

  it("the unified number is 10 digits", async () => {
    await expectDenied(asAdmin((q) => q("update public.subcontractors set cr_number = '12345' where id = $1", [aman])), /cr_number/);
  });
});

describe("each quote carries its subcontractor and his payment terms", () => {
  let nukhba: string;
  beforeAll(async () => {
    nukhba = (await ensure(owner, { name: "مؤسسة النخبة للشبكات", vat: "320000000000003", service })).id;
  });

  it("stored by the function only, checked: 100 %, positive, each stage once, signing first, stages in order", async () => {
    const x = await as({ userId: owner }, (q) => itemsQuote(q));
    await setSub(owner, x.id, nukhba, TERMS);
    const r = await asAdmin((q) => q("select x.subcontractor_id, t.terms from public.quotes x left join public.quote_sub_terms t on t.quote_id = x.id where x.id = $1", [x.id]));
    expect(r.rows[0].subcontractor_id).toBe(nukhba);
    expect(r.rows[0].terms).toEqual(TERMS);
    // his terms are what we pay him: never read without costs.view (the supervisor here has quotes.view only)
    expect((await as({ userId: sup }, (q) => q("select terms from public.quote_sub_terms where quote_id = $1", [x.id]))).rows).toHaveLength(0);
    expect((await as({ userId: owner }, (q) => q("select terms from public.quote_sub_terms where quote_id = $1", [x.id]))).rows).toHaveLength(1);
    for (const bad of [
      [{ percent: 90, event: "signing" }],
      [{ percent: 0, event: "signing" }, { percent: 100, event: "stage", stage: "التسليم" }],
      [{ percent: 50, event: "stage", stage: "التسليم" }, { percent: 50, event: "stage", stage: "التسليم" }],
      [{ percent: 50, event: "stage", stage: "التسليم" }, { percent: 50, event: "stage", stage: "توريد الأجهزة" }],
      [{ percent: 50, event: "stage", stage: "التسليم" }, { percent: 50, event: "signing" }],
      [{ percent: 100, event: "stage", stage: "مرحلة غير موجودة" }],
    ]) {
      await expectDenied(setSub(owner, x.id, nukhba, bad), /payment terms/);
    }
    await expectDenied(as({ userId: owner }, (q) => q("update public.quotes set subcontractor_id = $2 where id = $1", [x.id, defaultSub])), /subcontractor/);
    await expectDenied(setSub(sup, x.id, nukhba, TERMS), /not allowed/);
  });

  it("an items quote with no subcontractor (its own or the service's) can't be issued nor sent", async () => {
    await as({ userId: owner }, (q) => q("update public.services set subcontractor_id = null where id = $1", [service]));
    try {
      const x = await as({ userId: owner }, (q) => itemsQuote(q));
      await expectDenied(as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [x.id])), /needs a subcontractor/);
      await setSub(owner, x.id, nukhba, null);
      await as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [x.id]));
    } finally {
      await as({ userId: owner }, (q) => q("update public.services set subcontractor_id = $2 where id = $1", [service, defaultSub]));
    }
  });
});

describe("the client accepts → his agreement and schedule (company and subcontractor VAT-registered)", () => {
  let aman: string, qt: { id: string; number: string }, contract: { id: string; number: string };
  beforeAll(async () => {
    aman = (await ensure(owner, { name: "شركة الأمان للأنظمة", vat: "310123456700003" })).id;
    qt = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15));
    await setSub(owner, qt.id, aman, TERMS);
    await issueAndSend(qt.id, "a");
    expect(await accept(qt.number, tok("a"))).toBe(true);
    contract = await contractOf(qt.id);
  });

  it("the agreement is with the quote's subcontractor, never the service's default: 6,382.50 on a stage schedule", async () => {
    const ag = await asAdmin((q) => q("select subcontractor_id, basis, rate, schedule, auto_progress from public.subcontractor_agreements where contract_id = $1", [contract.id]));
    expect(ag.rows).toEqual([{ subcontractor_id: aman, basis: "lump", rate: "6382.50", schedule: "stages", auto_progress: false }]);
  });

  it("3,191.25 · 2,553.00 · 638.25; the advance falls due at acceptance and finance is told once", async () => {
    expect((await dues(contract.id)).rows).toEqual([
      { seq: 1, percent: "50.00", amount: "3191.25", event: "signing", stage: null, due: true },
      { seq: 2, percent: "40.00", amount: "2553.00", event: "stage", stage: "توريد الأجهزة", due: false },
      { seq: 3, percent: "10.00", amount: "638.25", event: "stage", stage: "التسليم", due: false },
    ]);
    expect(await earned(contract.id)).toBe("3191.25");
    const n = await asAdmin((q) => q<{ n: number; link: string }>("select count(*)::int as n, min(link) as link from public.notifications where kind = 'subcontractor_due' and organization_id = $1 and params ->> 'number' = $2", [org, contract.number]));
    expect(n.rows[0].n).toBe(1);
    expect(n.rows[0].link).toMatch(/^\/projects\/subcontractors\/SC-/);
  });

  it("a stage's payment falls due when the client receives that stage; progress alone earns nothing", async () => {
    await asAdmin((q) => q("update public.project_stages set progress = 60 where contract_id = $1 and name = 'توريد الأجهزة'", [contract.id]));
    expect(await earned(contract.id)).toBe("3191.25");
    await confirmStage(contract.id, "توريد الأجهزة");
    expect((await dues(contract.id)).rows.map((d) => d.due)).toEqual([true, true, false]);
    expect(await earned(contract.id)).toBe("5744.25");
  });

  it("paying more than is due is allowed (a warning on screen), never more than the whole agreement", async () => {
    const ag = (await asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_agreements where contract_id = $1", [contract.id]))).rows[0].id;
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,6000)", [org, ag]));
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,382.51)", [org, ag])), /more than the agreement/);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,382.50)", [org, ag]));
  });

  it("the final stage makes what is left due, whatever its name", async () => {
    await confirmStage(contract.id, "التسليم");
    expect((await dues(contract.id)).rows.every((d) => d.due)).toBe(true);
    expect(await earned(contract.id)).toBe("6382.50");
  });

  it("his own page shows his schedule (no client prices)", async () => {
    const link = await as({ userId: owner }, (q) => q<{ number: string }>("select number from public.subcontractors where id = $1", [aman]));
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [aman, hash(tok("s"))]));
    const v = await svc<{ v: { agreements: { contract: string; dues: { seq: number; percent: number; amount: number; event: string; stage: string | null; due_at: string | null }[] }[] } }>(
      "select public.subcontractor_portal_view($1,$2) as v", [link.rows[0].number, tok("s")]);
    const g = v.rows[0].v.agreements.find((a) => a.contract === contract.number)!;
    expect(g.dues.map((d) => [d.seq, Number(d.amount), d.event])).toEqual([[1, 3191.25, "signing"], [2, 2553, "stage"], [3, 638.25, "stage"]]);
    expect(JSON.stringify(v.rows[0].v)).not.toMatch(/8099|total/);
  });
});

describe("other cases", () => {
  it("33 / 33 / 34 of 6,382.50: the last payment absorbs the rounding", async () => {
    const aman = (await ensure(owner, { name: "شركة الأمان للأنظمة", vat: "310123456700003" })).id;
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15));
    await setSub(owner, x.id, aman, [{ percent: 33, event: "signing" }, { percent: 33, event: "stage", stage: "التمديد والتركيب" }, { percent: 34, event: "stage", stage: "التسليم" }]);
    await issueAndSend(x.id, "r");
    expect(await accept(x.number, tok("r"))).toBe(true);
    const c = await contractOf(x.id);
    expect((await dues(c.id)).rows.map((d) => d.amount)).toEqual(["2106.23", "2106.23", "2170.04"]);
    await confirmStage(c.id, "التمديد والتركيب");
    await confirmStage(c.id, "التسليم");
    expect(await earned(c.id)).toBe("6382.50");
  });

  it("no terms read: his schedule copies the client's (60 % at acceptance, 40 % at handover); a subcontractor without a VAT number: 5,550", async () => {
    const plain = (await ensure(owner, { name: "فني الكاميرات" })).id;
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15));
    await setSub(owner, x.id, plain, null);
    await issueAndSend(x.id, "n");
    expect(await accept(x.number, tok("n"))).toBe(true);
    const c = await contractOf(x.id);
    expect((await dues(c.id)).rows).toEqual([
      { seq: 1, percent: "60.00", amount: "3330.00", event: "signing", stage: null, due: true },
      { seq: 2, percent: "40.00", amount: "2220.00", event: "stage", stage: "التسليم", due: false },
    ]);
  });

  it("no terms read, the client has a «حسب الاتفاق» payment: his schedule still follows the stages' order (Abdulaziz, Dec 2026)", async () => {
    const plain = (await ensure(owner, { name: "فني الكاميرات" })).id;
    const order = { ...ORDER, payments: [
      { label: "مقدم", percent: 30, event: "signing" },
      { label: "حسب الاتفاق", percent: 20, event: "custom" },
      { label: "التوريد", percent: 30, event: "material_supply" },
      { label: "الأخيرة", percent: 20, event: "handover" },
    ] };
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15, { order }));
    await setSub(owner, x.id, plain, null);
    await issueAndSend(x.id, "zq");
    expect(await accept(x.number, tok("zq"))).toBe(true);
    const c = await contractOf(x.id);
    // = defaultSubTerms on screen: the advance, the supply, then the last stage (the custom payment's 20 % with it)
    expect((await dues(c.id)).rows.map((d) => [d.seq, d.percent, d.amount, d.stage])).toEqual([
      [1, "30.00", "1665.00", null],
      [2, "30.00", "1665.00", "توريد الأجهزة"],
      [3, "40.00", "2220.00", "التسليم"],
    ]);
  });

  it("a VAT-registered company, a subcontractor with no VAT number on file: his VAT only on the lines his quote charged it on (5,550 + 1,000 × 15 % = 5,700)", async () => {
    const plain = (await ensure(owner, { name: "مؤسسة البنود المعلّمة" })).id;
    const selection = { lines: [{ qty: 1, cost: 4550, subVat: false }, { qty: 2, cost: 500, subVat: true }] };
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15, { selection }));
    await setSub(owner, x.id, plain, null);
    await issueAndSend(x.id, "zr");
    expect(await accept(x.number, tok("zr"))).toBe(true);
    const c = await contractOf(x.id);
    const ag = await asAdmin((q) => q<{ rate: string }>("select rate from public.subcontractor_agreements where contract_id = $1", [c.id]));
    expect(ag.rows[0].rate).toBe("5700.00");
  });

  it("a company not registered for VAT: his agreement is the quote's cost as it is (his VAT already in it)", async () => {
    const aman = (await ensure(owner, { name: "شركة الأمان للأنظمة", vat: "310123456700003" })).id;
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 6382.5, 0));
    await setSub(owner, x.id, aman, TERMS);
    await issueAndSend(x.id, "zs");
    expect(await accept(x.number, tok("zs"))).toBe(true);
    const c = await contractOf(x.id);
    const ag = await asAdmin((q) => q<{ rate: string }>("select rate from public.subcontractor_agreements where contract_id = $1", [c.id]));
    expect(ag.rows[0].rate).toBe("6382.50");
    expect((await dues(c.id)).rows.map((d) => d.amount)).toEqual(["3191.25", "2553.00", "638.25"]);
  });

  it("accepted with no subcontractor at all (Q-2026-005): no agreement; linking one afterwards opens it with its schedule", async () => {
    // the quote was issued before the rule: no subcontractor on it nor on its service
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15));
    await as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [x.id]));
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [x.id, hash(tok("o"))]));
    await asAdmin(async (q) => {
      await q("update public.services set subcontractor_id = null where id = $1", [service]);
    });
    try {
      expect(await accept(x.number, tok("o"))).toBe(true);
      const c = await contractOf(x.id);
      expect((await asAdmin((q) => q("select count(*)::int as n from public.subcontractor_agreements where contract_id = $1", [c.id]))).rows[0].n).toBe(0);
      const aman = (await ensure(owner, { name: "شركة الأمان للأنظمة", vat: "310123456700003" })).id;
      await setSub(owner, x.id, aman, TERMS);
      expect((await dues(c.id)).rows.map((d) => [d.amount, d.due])).toEqual([["3191.25", true], ["2553.00", false], ["638.25", false]]);
      // once opened, it isn't changed from the quote again
      await expectDenied(setSub(owner, x.id, defaultSub, TERMS), /agreement already/);
    } finally {
      await as({ userId: owner }, (q) => q("update public.services set subcontractor_id = $2 where id = $1", [service, defaultSub]));
    }
  });

  it("a cancelled order: the payments not yet due go; what was paid ahead stays with him and finance is told", async () => {
    const aman = (await ensure(owner, { name: "شركة الأمان للأنظمة", vat: "310123456700003" })).id;
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15));
    await setSub(owner, x.id, aman, TERMS);
    await issueAndSend(x.id, "x");
    expect(await accept(x.number, tok("x"))).toBe(true);
    const c = await contractOf(x.id);
    const ag = (await asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_agreements where contract_id = $1", [c.id]))).rows[0].id;
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,4000)", [org, ag]));
    await asAdmin((q) => q("update public.contracts set status = 'cancelled' where id = $1", [c.id]));
    // the advance had no work behind it: no longer his — all 4,000 stays our credit with him
    expect((await dues(c.id)).rows).toEqual([]);
    expect(await earned(c.id)).toBe("0");
    expect((await asAdmin((q) => q("select status from public.subcontractor_agreements where id = $1", [ag]))).rows[0].status).toBe("closed");
    const n = await asAdmin((q) => q("select params from public.notifications where kind = 'agreement_review' and params ->> 'number' = $1 and params ? 'overpaid'", [c.number]));
    expect(n.rows[0].params).toMatchObject({ overpaid: 4000, cancelled: true });
    // a closed agreement is never paid past what he earned
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,100)", [org, ag])), /closed agreement/);
  });

  it("dues are read with the agreement's own permissions and project scope; users never write them", async () => {
    expect((await as({ userId: viewer }, (q) => q("select id from public.subcontractor_dues"))).rows).toHaveLength(0);
    expect((await as({ userId: other }, (q) => q("select id from public.subcontractor_dues"))).rows).toHaveLength(0);
    expect((await as({ userId: owner }, (q) => q("select id from public.subcontractor_dues"))).rows.length).toBeGreaterThan(0);
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_dues set amount = 1")), /permission denied/);
    expect(orgB).toBeTruthy();
  });
});

describe("a saved item's cost says whose quote it came from (owner: «آخر سعر مقروء مع اسم المقاول»)", () => {
  it("reading his quote into the service's items stamps him and the day; a cost typed by hand clears them; users never set them", async () => {
    const aman = (await ensure(owner, { name: "شركة الأمان للأنظمة", vat: "310123456700003" })).id;
    const added = await as({ userId: owner }, (q) =>
      q<{ r: { added: number } }>("select public.apply_service_items($1, (select count(*)::int from public.service_items where service_id = $1), $2::jsonb) as r",
        [service, JSON.stringify([{ name: "كاميرا 4 ميجا", model: "DS-X1", brand: "", unit: "pcs", cost: 150, cost_from: aman }])]));
    expect(added.rows[0].r.added).toBe(1);
    const item = (await asAdmin((q) => q<{ id: string; cost_from: string; cost_on: string | null }>("select id, cost_from, cost_on from public.service_items where service_id = $1 and model = 'DS-X1'", [service]))).rows[0];
    expect(item.cost_from).toBe(aman);
    expect(item.cost_on).not.toBeNull();
    // a hand edit of the cost (the service's items form) forgets whose it was
    await as({ userId: owner }, (q) => q("update public.service_items set cost = 160 where id = $1", [item.id]));
    expect((await asAdmin((q) => q("select cost_from, cost_on from public.service_items where id = $1", [item.id]))).rows[0]).toEqual({ cost_from: null, cost_on: null });
    // and a user can't write them himself
    await as({ userId: owner }, (q) => q("update public.service_items set cost_from = $2, cost_on = current_date where id = $1", [item.id, aman]));
    expect((await asAdmin((q) => q("select cost_from from public.service_items where id = $1", [item.id]))).rows[0].cost_from).toBeNull();
    // another organization's subcontractor is refused
    const foreign = await as({ userId: other }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مقاول خارجي', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [orgB])).rows[0].id);
    await expectDenied(as({ userId: owner }, (q) =>
      q("select public.apply_service_items($1, (select count(*)::int from public.service_items where service_id = $1), $2::jsonb)",
        [service, JSON.stringify([{ id: item.id, cost: 170, cost_from: foreign }])])), /not allowed/);
  });
});

describe("review fixes (Dec 2026)", () => {
  const plain = () => ensure(owner, { name: "فني الكاميرات" }).then((r) => r.id);
  const acceptedOrder = async (sub: string, terms: unknown, t: string, cost = 5550) => {
    const x = await as({ userId: owner }, (q) => itemsQuote(q, cost, 15));
    await setSub(owner, x.id, sub, terms);
    await issueAndSend(x.id, t);
    expect(await accept(x.number, tok(t))).toBe(true);
    return { quote: x, contract: await contractOf(x.id) };
  };
  const agreementOf = (contract: string) =>
    asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_agreements where contract_id = $1", [contract])).then((r) => r.rows[0].id);

  it("his percentages have two decimals at most (his dues keep two): 25.005 × 3 + 24.985 is refused", async () => {
    const x = await as({ userId: owner }, (q) => itemsQuote(q));
    const sub = await plain();
    await expectDenied(setSub(owner, x.id, sub, [
      { percent: 25.005, event: "signing" }, { percent: 25.005, event: "stage", stage: "توريد الأجهزة" },
      { percent: 25.005, event: "stage", stage: "التمديد والتركيب" }, { percent: 24.985, event: "stage", stage: "التسليم" },
    ]), /payment terms/);
    await expectDenied(setSub(owner, x.id, sub, [{ percent: 0.004, event: "signing" }, { percent: 99.996, event: "stage", stage: "التسليم" }]), /payment terms/);
  });

  it("a stopped subcontractor is never taken: not matched by his numbers, not picked, and the service's stopped default doesn't let an items quote out", async () => {
    const stopped = (await ensure(owner, { name: "مؤسسة الشروق للأمن", vat: "312222222222223", cr: "1010222222" })).id;
    await asAdmin((q) => q("update public.subcontractors set is_active = false where id = $1", [stopped]));
    await expectDenied(ensure(owner, { name: "أي اسم", vat: "312222222222223" }), /inactive/);
    await expectDenied(ensure(owner, { name: "أي اسم", cr: "1010222222" }), /inactive/);
    await expectDenied(ensure(owner, { name: "مؤسسة الشروق للأمن" }), /inactive/);
    await expectDenied(ensure(owner, { name: "x", id: stopped }), /inactive/);
    const x = await as({ userId: owner }, (q) => itemsQuote(q));
    await expectDenied(setSub(owner, x.id, stopped, null), /inactive/);
    await as({ userId: owner }, (q) => q("update public.services set subcontractor_id = $2 where id = $1", [service, stopped]));
    try {
      await expectDenied(as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [x.id])), /needs a subcontractor/);
    } finally {
      await as({ userId: owner }, (q) => q("update public.services set subcontractor_id = $2 where id = $1", [service, defaultSub]));
    }
  });

  it("the same name with another unified number on file is never linked by itself", async () => {
    await as({ userId: owner }, (q) => q("insert into public.subcontractors (organization_id, name, cr_number, phone) values ($1,'مؤسسة النور للمقاولات','1010000001', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0'))", [org]));
    await expectDenied(ensure(owner, { name: "شركة النور للتجارة", cr: "2050000002" }), /name taken/);
  });

  it("two subcontractors whose names fold the same: never linked to either by itself (= the editor's «new»)", async () => {
    await as({ userId: owner }, (q) => q("insert into public.subcontractors (organization_id, name, phone) values ($1,'مؤسسة الواحة للمقاولات', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')), ($1,'شركة الواحة للتجارة', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0'))", [org]));
    await expectDenied(ensure(owner, { name: "الواحة" }), /name taken/);
  });

  it("his subcontractor is internal (owner, Dec 2026): linked or changed on an issued offer without a new version, back to draft or anything sent to the client", async () => {
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15));
    await setSub(owner, x.id, await plain(), null);
    await issueAndSend(x.id, "u");
    const snap = () => asAdmin((q) => q<{ status: string; current_version: number; versions: number; approvals: number; messages: number; links: number }>(
      `select q.status, q.current_version,
              (select count(*)::int from public.quote_versions v where v.quote_id = q.id) as versions,
              (select count(*)::int from public.approvals a where a.entity_id = q.id) as approvals,
              (select count(*)::int from public.client_messages m where m.organization_id = q.organization_id) as messages,
              (select count(*)::int from public.client_portal_links l where l.quote_id = q.id and l.revoked_at is null) as links
         from public.quotes q where q.id = $1`, [x.id])).then((r) => r.rows[0]);
    const before = await snap();
    expect(before.status).toBe("issued");
    // a new one read from his quote, with his terms, in one step
    await as({ userId: owner }, (q) => q("select public.link_order_subcontractor($1, $2::jsonb, $3::jsonb)",
      [x.id, JSON.stringify({ new: { name: "شركة البصيرة للأنظمة", vat: "310555555500003", cr: null } }), JSON.stringify(TERMS)]));
    // and changed again to another
    const other2 = (await ensure(owner, { name: "مؤسسة المراقب الذكي" })).id;
    await setSub(owner, x.id, other2, null);
    expect(await snap()).toEqual(before);
    expect((await asAdmin((q) => q<{ subcontractor_id: string }>("select subcontractor_id from public.quotes where id = $1", [x.id]))).rows[0].subcontractor_id).toBe(other2);
    // never removed from an offer that is out (the client could accept it with nobody to do it)
    await expectDenied(setSub(owner, x.id, null, null), /not allowed|issued/);
    // the client accepts the same offer: the agreement is with the one linked last
    expect(await accept(x.number, tok("u"))).toBe(true);
    const c = await contractOf(x.id);
    const ag = await asAdmin((q) => q<{ subcontractor_id: string }>("select subcontractor_id from public.subcontractor_agreements where contract_id = $1", [c.id]));
    expect(ag.rows.map((r) => r.subcontractor_id)).toEqual([other2]);
  });

  it("a declined or cancelled offer takes no subcontractor", async () => {
    const x = await as({ userId: owner }, (q) => itemsQuote(q));
    await setSub(owner, x.id, await plain(), null);
    await issueAndSend(x.id, "w");
    await svc("select public.portal_reject_quote($1,$2,'غالي','1.2.3.4','iPhone')", [x.number, tok("w")]);
    await expectDenied(setSub(owner, x.id, await plain(), null), /declined|rejected|cancelled/);
  });

  it("a due's earned work and a scheduled agreement are never deleted by users", async () => {
    const { contract } = await acceptedOrder(await plain(), null, "d");
    const ag = await agreementOf(contract.id);
    await expectDenied(as({ userId: owner }, (q) => q("delete from public.subcontractor_work where agreement_id = $1", [ag])), /by its schedule/);
    // agreements have no user delete at all (RLS): nothing goes
    await as({ userId: owner }, (q) => q("delete from public.subcontractor_agreements where id = $1", [ag])).catch(() => undefined);
    expect((await asAdmin((q) => q("select count(*)::int as n from public.subcontractor_agreements where id = $1", [ag]))).rows[0].n).toBe(1);
    expect(await earned(contract.id)).toBe("3330.00");
  });

  it("paid ahead: a stage falling due tells finance only what is still owed (nothing → no notice)", async () => {
    // a subcontractor of his own: what is owed counts over all his agreements (the shared one owes elsewhere)
    const sub = (await ensure(owner, { name: "مؤسسة المقدم" })).id;
    const { contract } = await acceptedOrder(sub, TERMS, "p");
    const ag = await agreementOf(contract.id);
    // 5,550 × 50 % = 2,775 due; he had 5,000
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,5000)", [org, ag]));
    await confirmStage(contract.id, "توريد الأجهزة");
    const n = await asAdmin((q) => q<{ seq: number; amount: number }>("select (params ->> 'seq')::int as seq, (params ->> 'amount')::numeric::float as amount from public.notifications where kind = 'subcontractor_due' and params ->> 'number' = $1 order by 1", [contract.number]));
    // the supply payment (2,220) was covered by 5,000 − 2,775 = 2,225: no notice for it
    expect(n.rows.map((r) => r.seq)).toEqual([1]);
    await confirmStage(contract.id, "التسليم");
    const last = await asAdmin((q) => q<{ amount: number }>("select (params ->> 'amount')::numeric::float as amount from public.notifications where kind = 'subcontractor_due' and params ->> 'number' = $1 and params ->> 'seq' = '3'", [contract.number]));
    // 5,550 earned − 5,000 paid = 550 left of the 555
    expect(last.rows[0].amount).toBe(550);
  });

  it("a payment falling due says its payday; the 7 / 14 / 30-day reminders stopped — the payday notice names what is late (piece 4d)", async () => {
    // a subcontractor of his own (the shared one was paid ahead by other tests: coverage is per subcontractor)
    const { contract } = await acceptedOrder((await ensure(owner, { name: "مؤسسة يوم الصرف" })).id, null, "m");
    const first = await asAdmin((q) => q<{ payday: string; d: string }>("select params ->> 'payday' as payday, private.next_payday((now() at time zone 'Asia/Riyadh')::date, 4)::text as d from public.notifications where kind = 'subcontractor_due' and params ->> 'number' = $1 and params ->> 'seq' = '1' limit 1", [contract.number]));
    expect(first.rows[0].payday).toBe(first.rows[0].d);
    await asAdmin((q) => q("update public.subcontractor_dues set due_at = (((now() at time zone 'Asia/Riyadh')::date - 7) + time '23:59') at time zone 'Asia/Riyadh' where contract_id = $1 and seq = 1", [contract.id]));
    await svc<{ n: number }>("select public.run_sub_due_reminders() as n", []);
    const reminders = await asAdmin((q) => q("select 1 from public.notifications where kind = 'subcontractor_due' and params ->> 'number' = $1 and params ? 'days'", [contract.number]));
    expect(reminders.rows).toHaveLength(0);
    // a stage payment whose payday passed is late in what the payday notice sums (criterion 17)
    await asAdmin(async (q) => q("select set_config('app.sub_due', 'on', true)").then(() => q("update public.subcontractor_work w set work_date = w.work_date - 10, created_at = w.created_at - interval '10 days' from public.subcontractor_dues d where d.work_id = w.id and d.contract_id = $1 and d.seq = 1", [contract.id])));
    const late = await asAdmin((q) => q<{ late: number; amount: number }>(
      `select x.late::float as late, d.amount::float as amount from public.subcontractor_dues d join public.subcontractor_agreements a on a.id = d.agreement_id
         cross join lateral private.sub_pay_due(a.subcontractor_id, 4, (now() at time zone 'Asia/Riyadh')::date) x where d.contract_id = $1 and d.seq = 1`, [contract.id]));
    expect(late.rows[0].late).toBeCloseTo(late.rows[0].amount, 2);
  });

  it("finance members without costs.view aren't told of his dues (the amounts and the page need it)", async () => {
    const fin = await createUser("966500031009");
    await as({ userId: owner }, (q) => q(`insert into public.memberships (organization_id, user_id, role, permission_overrides) values ($1,$2,'finance','{"grant":[],"deny":["costs.view"]}')`, [org, fin]));
    const { contract } = await acceptedOrder(await plain(), null, "f");
    const n = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.notifications where kind = 'subcontractor_due' and user_id = $1 and params ->> 'number' = $2", [fin, contract.number]));
    expect(n.rows[0].n).toBe(0);
  });

  it("booking a subcontractor's team on an items order never opens a rate agreement (the order's own comes from its quote)", async () => {
    await as({ userId: owner }, (q) => q("update public.services set subcontractor_id = null where id = $1", [service]));
    try {
      const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15));
      await as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [x.id])).catch(() => undefined);
      await asAdmin((q) => q("update public.quotes set status = 'issued' where id = $1", [x.id]));
      await asAdmin((q) => q("insert into public.client_portal_links (organization_id, quote_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')", [org, x.id, hash(tok("b"))]));
      expect(await accept(x.number, tok("b"))).toBe(true);
      const c = await contractOf(x.id);
      await as({ userId: owner }, (q) => q("insert into public.labour_rates (organization_id, name, basis, rate) values ($1,'مقاول البوابات','external_lump',3000)", [org]));
      const team = await asAdmin((q) => q<{ id: string }>("select t.id from public.teams t join public.subcontractors s on s.id = t.subcontractor_id where s.organization_id = $1 and s.name = 'مقاول البوابات'", [org]));
      await as({ userId: owner }, (q) => q("insert into public.schedule_entries (organization_id, team_id, contract_id, kind, start_date, end_date) values ($1,$2,$3,'work',current_date,current_date)", [org, team.rows[0].id, c.id]));
      expect((await asAdmin((q) => q("select count(*)::int as n from public.subcontractor_agreements where contract_id = $1", [c.id]))).rows[0].n).toBe(0);
    } finally {
      await as({ userId: owner }, (q) => q("update public.services set subcontractor_id = $2 where id = $1", [service, defaultSub]));
    }
  });

  it("the field supervisor's «how far» of a scheduled agreement is the project's stages, never the advance earned", async () => {
    const { contract } = await acceptedOrder(await plain(), null, "g");
    const r = await as({ userId: owner }, (q) => q<{ done_percent: string }>("select done_percent from public.project_subcontractors_field($1)", [contract.id]));
    expect(Number(r.rows[0].done_percent)).toBe(0);
  });

  it("a service's default subcontractor is always one of its subcontractors", async () => {
    const s = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مؤسسة البرج', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org]))).rows[0].id;
    await as({ userId: owner }, (q) => q("update public.services set subcontractor_id = $2 where id = $1", [service, s]));
    try {
      expect((await asAdmin((q) => q("select count(*)::int as n from public.service_subcontractors where service_id = $1 and subcontractor_id = $2", [service, s]))).rows[0].n).toBe(1);
    } finally {
      await as({ userId: owner }, (q) => q("update public.services set subcontractor_id = $2 where id = $1", [service, defaultSub]));
    }
  });

  it("saving an items quote and its subcontractor is one step: a refused subcontractor keeps no quote, no version and no number", async () => {
    const stopped = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractors (organization_id, name, is_active, phone) values ($1,'مقاول موقوف',false, '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org]))).rows[0].id;
    const payload = JSON.stringify({
      version: { selection: { lines: [] }, quantities: {}, client_view: JSON.parse(view()), pricing_method: "lump", estimated: false,
                 discount: 0, subtotal: 7933, vat_percent: 15, vat: 1189.95, total: 9122.95, notes: null, problems: 0 },
      costs: { cost: 5550, cost_with_contingency: 5550, margin_percent: 30, lines: [], purchase_list: [], marketer_id: null, commission_percent: 0 },
    });
    await as({ userId: owner }, async (q) => {
      const survey = (await q<{ id: string }>("insert into public.surveys (organization_id, client_id, title) values ($1,$2,'كاميرات المجلس') returning id", [org, client])).rows[0].id;
      const newQ = JSON.stringify({ organization_id: org, survey_id: survey, service: "items", service_id: service });
      await q("savepoint s");
      await expect(asServer(q, "select * from public.save_items_quote($1,null,$2::jsonb,$3::jsonb,$4::jsonb,null)", [owner, newQ, payload, JSON.stringify({ id: stopped })])).rejects.toThrow(/inactive/);
      await q("rollback to savepoint s");
      expect((await q<{ n: number }>("select count(*)::int as n from public.quotes where survey_id = $1", [survey])).rows[0].n).toBe(0);
      // a new subcontractor from his quote, with his terms, in the same step
      const r = await asServer<{ quote_id: string; quote_number: string; version: number }>(q, "select * from public.save_items_quote($1,null,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb)",
        [owner, newQ, payload, JSON.stringify({ new: { name: "مؤسسة الحارس الذكي", vat: "313333333333333", cr: null } }), JSON.stringify(TERMS)]);
      expect(r.rows[0]).toMatchObject({ version: 1 });
      const qr = await asServer<{ name: string; terms: unknown }>(q, "select s.name, t.terms from public.quotes x join public.subcontractors s on s.id = x.subcontractor_id join public.quote_sub_terms t on t.quote_id = x.id where x.id = $1", [r.rows[0].quote_id]);
      expect(qr.rows[0]).toEqual({ name: "مؤسسة الحارس الذكي", terms: TERMS });
      // a supervisor without costs.view saves no subcontractor
      await q("savepoint s2");
      await expect(asServer(q, "select * from public.save_items_quote($1,$2,null,$3::jsonb,$4::jsonb,null)", [sup, r.rows[0].quote_id, payload, JSON.stringify({ id: defaultSub })])).rejects.toThrow(/not allowed/);
      await q("rollback to savepoint s2");
    });
    await expectDenied(as({ userId: owner }, (q) => q("select * from public.save_items_quote($1,null,'{}'::jsonb,'{}'::jsonb,null,null)", [owner])), /permission denied/);
  });

  // ---- piece 4و (Abdulaziz's sheet; Saleh: «موافق»): «استحقت لك دفعة» to the subcontractor on WhatsApp
  describe("his «a payment fell due» WhatsApp (piece 4و)", () => {
    let k = 0;
    /** a subcontractor with a mobile WhatsApp reaches */
    const withPhone = async (phone?: string) => {
      k++;
      const id = (await ensure(owner, { name: `مؤسسة الاستحقاق ${k}` })).id;
      await asAdmin((q) => q("update public.subcontractors set phone = $2 where id = $1", [id, phone ?? `96655300${String(k).padStart(4, "0")}`]));
      return id;
    };
    const msgs = (sub: string) =>
      asAdmin((q) => q<{ phone: string; contract_id: string | null; dedupe_key: string; params: Record<string, string | number> }>(
        `select m.phone, m.contract_id, m.dedupe_key, m.params from public.client_messages m
          where m.kind = 'sub_due' and m.phone = (select phone from public.subcontractors where id = $1) order by m.created_at, m.id`, [sub])).then((r) => r.rows);
    const payday = () => asAdmin((q) => q<{ d: string }>("select private.next_payday((now() at time zone 'Asia/Riyadh')::date, 4)::text as d")).then((r) => r.rows[0].d);
    beforeAll(() => asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org])));
    afterAll(() => asAdmin((q) => q("update public.organizations set whatsapp_auto = false where id = $1", [org])));

    it("the advance at the client's acceptance, then a stage's payment when the client receives it: amount, project, why, payday — never our numbers", async () => {
      const sub = await withPhone();
      const { contract } = await acceptedOrder(sub, null, "w1");
      let m = await msgs(sub);
      expect(m).toHaveLength(1);
      const day = await payday();
      expect(m[0].contract_id).toBeNull();
      expect(m[0].dedupe_key).toMatch(/^sub_due_wa:/);
      expect(m[0].params).toMatchObject({ amount: 3330, event: "signing", payday: day, project: contract.number, name: expect.stringContaining("مؤسسة الاستحقاق") });
      await confirmStage(contract.id, "التسليم");
      m = await msgs(sub);
      expect(m).toHaveLength(2);
      expect(m[1].params).toMatchObject({ amount: 2220, event: "stage", stage: "التسليم", payday: day });
      // once per payment: the same due never queues twice
      await asAdmin((q) => q("select private.mark_sub_due(id) from public.subcontractor_dues where contract_id = $1", [contract.id]));
      expect(await msgs(sub)).toHaveLength(2);
    });

    it("paid ahead: what is left of it (criterion 3); all of it covered: no message, as finance (criterion 4)", async () => {
      const sub = await withPhone();
      const { contract } = await acceptedOrder(sub, TERMS, "w2");
      const ag = await agreementOf(contract.id);
      // 2,775 due at acceptance; he had 3,700 → 925 ahead; the supply payment 2,220 → 1,295 left
      await as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,3700)", [org, ag]));
      await confirmStage(contract.id, "توريد الأجهزة");
      expect((await msgs(sub)).map((x) => Number(x.params.amount))).toEqual([2775, 1295]);
      await as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,1850)", [org, ag]));
      await confirmStage(contract.id, "التسليم");
      expect(await msgs(sub)).toHaveLength(2);
    });

    it("no message: a landline, WhatsApp sending off, a stopped subcontractor — finance is still told", async () => {
      const landline = await withPhone("0114567890");
      const a = await acceptedOrder(landline, null, "w3");
      expect((await asAdmin((q) => q("select 1 from public.client_messages where kind = 'sub_due' and phone = '0114567890'"))).rows).toHaveLength(0);
      const told = await asAdmin((q) => q("select 1 from public.notifications where kind = 'subcontractor_due' and params ->> 'number' = $1", [a.contract.number]));
      expect(told.rows.length).toBeGreaterThan(0);

      const stopped = await withPhone();
      const b = await acceptedOrder(stopped, null, "w4");
      await asAdmin((q) => q("update public.subcontractors set is_active = false where id = $1", [stopped]));
      await confirmStage(b.contract.id, "التسليم");
      expect(await msgs(stopped)).toHaveLength(1);

      await asAdmin((q) => q("update public.organizations set whatsapp_auto = false where id = $1", [org]));
      try {
        const off = await withPhone();
        const c = await acceptedOrder(off, null, "w5");
        expect(await msgs(off)).toHaveLength(0);
        expect((await asAdmin((q) => q("select 1 from public.notifications where kind = 'subcontractor_due' and params ->> 'number' = $1", [c.contract.number]))).rows.length).toBeGreaterThan(0);
      } finally {
        await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
      }
    });

    // Munira's rejection / Abdulaziz's decision (Dec 2026): what is left of it over ALL his agreements, oldest
    // first — the same figure his page, the list and the payday notice say
    it("paid ahead on another project: only what that advance doesn't cover; all of it covered → nothing", async () => {
      const sub = await withPhone();
      const one = await acceptedOrder(sub, null, "w7");
      // 3,330 due on the first order; paid 5,550 there → 2,220 ahead
      await as({ userId: owner }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,5550)", [org, await agreementOf(one.contract.id)]));
      // a second order: its 3,330 advance → 3,330 − 2,220 = 1,110 left
      const two = await acceptedOrder(sub, null, "w8");
      const m = await msgs(sub);
      expect(Number(m.at(-1)!.params.amount)).toBe(1110);
      const n = await asAdmin((q) => q<{ amount: number }>("select (params ->> 'amount')::numeric::float as amount from public.notifications where kind = 'subcontractor_due' and params ->> 'number' = $1", [two.contract.number]));
      expect(n.rows[0].amount).toBe(1110);
      // another subcontractor 2,220 ahead: a second order's 1,800 advance is covered → no message, no notice
      const sub2 = await withPhone();
      const a = await acceptedOrder(sub2, null, "w9");
      await as({ userId: owner }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,5550)", [org, await agreementOf(a.contract.id)]));
      const b = await acceptedOrder(sub2, null, "wa", 3000);
      expect((await msgs(sub2)).length).toBe(1);
      expect((await asAdmin((q) => q("select 1 from public.notifications where kind = 'subcontractor_due' and params ->> 'number' = $1", [b.contract.number]))).rows).toHaveLength(0);
    });

    it("an old debt on another project: this payment is owed in full (the advance here pays the older work first)", async () => {
      const sub = await withPhone();
      await acceptedOrder(sub, null, "wb"); // 3,330 owed, unpaid
      const two = await acceptedOrder(sub, null, "wc");
      await as({ userId: owner }, async (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,5550)", [org, await agreementOf(two.contract.id)]));
      await confirmStage(two.contract.id, "التسليم");
      const m = await msgs(sub);
      expect(Number(m.at(-1)!.params.amount)).toBe(2220);
    });

    it("the project the message names is read when sending (client · project), as his other messages", async () => {
      const sub = await withPhone();
      await acceptedOrder(sub, null, "w6");
      const id = (await asAdmin((q) => q<{ id: string }>("select m.id from public.client_messages m where m.kind = 'sub_due' and m.phone = (select phone from public.subcontractors where id = $1)", [sub]))).rows[0].id;
      const r = await svc<{ p: { client: string } }>("select public.client_message_project($1) as p", [id]);
      expect(r.rows[0].p.client).toBe("الشيخ صالح");
    });
  });
});

describe("munira's review (Dec 2026)", () => {
  const plain = () => ensure(owner, { name: "فني الكاميرات" }).then((r) => r.id);
  const order = async (terms: unknown, t: string) => {
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15));
    await setSub(owner, x.id, await plain(), terms);
    await issueAndSend(x.id, t);
    expect(await accept(x.number, tok(t))).toBe(true);
    const c = await contractOf(x.id);
    const ag = (await asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_agreements where contract_id = $1", [c.id]))).rows[0].id;
    return { x, c, ag };
  };

  it("cancelled after paying exactly the advance: the advance is our credit with him and finance is told", async () => {
    const { c, ag } = await order(null, "ca");
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,3330)", [org, ag]));
    await asAdmin((q) => q("update public.contracts set status = 'cancelled' where id = $1", [c.id]));
    const n = await asAdmin((q) => q("select params from public.notifications where kind = 'agreement_review' and params ->> 'number' = $1 and params ? 'cancelled'", [c.number]));
    expect(n.rows[0].params).toMatchObject({ overpaid: 3330 });
    // Munira, Dec 2026: a cancelled order's agreement can't be reopened (it would lift the cap to the whole agreement)
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'active' where id = $1", [ag])), /order cancelled/);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,100)", [org, ag])), /agreement/);
  });

  it("closed, the client received the stages meanwhile, reopened: his payments catch up", async () => {
    const { c, ag } = await order(TERMS, "re");
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'closed' where id = $1", [ag]));
    await confirmStage(c.id, "توريد الأجهزة");
    expect((await dues(c.id)).rows.map((d) => d.due)).toEqual([true, false, false]);
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'active' where id = $1", [ag]));
    expect((await dues(c.id)).rows.map((d) => d.due)).toEqual([true, true, false]);
  });

  it("his terms naming a stage the order doesn't have: issuing waits for a fix; once accepted they move to the final handover and purchasing is told", async () => {
    const x = await as({ userId: owner }, (q) => itemsQuote(q, 5550, 15));
    await setSub(owner, x.id, await plain(), TERMS);
    // the service's own stages replace the defaults after the quote was saved
    await asAdmin((q) => q("insert into public.service_stages (organization_id, service_id, sort_order, kind, name_ar) values ($1,$2,1,'prep','تجهيز الموقع'),($1,$2,2,'work','التركيب والبرمجة'),($1,$2,3,'handover','التسليم النهائي')", [org, service]));
    try {
      await expectDenied(as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [x.id])), /payment terms/);
      // sent before the change: accepted with stages that are gone
      await asAdmin((q) => q("delete from public.service_stages where service_id = $1", [service]));
      await issueAndSend(x.id, "mv");
      await asAdmin((q) => q("insert into public.service_stages (organization_id, service_id, sort_order, kind, name_ar) values ($1,$2,1,'prep','تجهيز الموقع'),($1,$2,2,'work','التركيب والبرمجة'),($1,$2,3,'handover','التسليم النهائي')", [org, service]));
      expect(await accept(x.number, tok("mv"))).toBe(true);
      const c = await contractOf(x.id);
      expect((await dues(c.id)).rows.map((d) => d.stage)).toEqual([null, "التسليم النهائي", "التسليم النهائي"]);
      const n = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.notifications where kind = 'agreement_review' and params ->> 'number' = $1 and params ? 'stage_moved'", [c.number]));
      expect(n.rows[0].n).toBeGreaterThan(0);
    } finally {
      await asAdmin((q) => q("delete from public.service_stages where service_id = $1", [service]));
    }
  });

  it("the same unified number with another VAT number on file is never linked by itself", async () => {
    await as({ userId: owner }, (q) => q("insert into public.subcontractors (organization_id, name, vat_number, cr_number, phone) values ($1,'مؤسسة الضياء','314444444444443','1010444444', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0'))", [org]));
    await expectDenied(ensure(owner, { name: "اسم ثاني", vat: "315555555555553", cr: "1010444444" }), /number taken/);
  });

  it("linking after acceptance is one step: a refused link adds no subcontractor", async () => {
    const x = await as({ userId: owner }, (q) => itemsQuote(q));
    const before = (await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.subcontractors where organization_id = $1", [org]))).rows[0].n;
    // not accepted: set_quote_subcontractor accepts a draft — so refuse by bad terms
    await expectDenied(as({ userId: owner }, (q) => q("select public.link_order_subcontractor($1, $2::jsonb, $3::jsonb)", [x.id, JSON.stringify({ new: { name: "مقاول جديد تماماً", vat: null, cr: null } }), JSON.stringify([{ percent: 90, event: "signing" }])])), /payment terms/);
    expect((await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.subcontractors where organization_id = $1", [org]))).rows[0].n).toBe(before);
  });
});
