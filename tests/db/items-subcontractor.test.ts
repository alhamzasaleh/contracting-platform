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
const view = () => JSON.stringify({ service: "items", items: [], workTypes: [], order: ORDER });
const TERMS = [
  { percent: 50, event: "signing" },
  { percent: 40, event: "stage", stage: "توريد الأجهزة" },
  { percent: 10, event: "stage", stage: "التسليم" },
];

async function itemsQuote(q: Q, cost = 5550, vatPercent = 0): Promise<{ id: string; number: string }> {
  const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service, service_id) values ($1,$2,'items',$3) returning id, number", [org, client, service]);
  const v = await asServer<{ id: string }>(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}',$3,8099,$4,0,8099) returning id", [org, r.rows[0].id, view(), vatPercent]);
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
    defaultSub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name) values ($1,'مؤسسة عدسة رؤيا') returning id", [org])).rows[0].id;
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
    const r = await asAdmin((q) => q("select subcontractor_id, sub_payments from public.quotes where id = $1", [x.id]));
    expect(r.rows[0].subcontractor_id).toBe(nukhba);
    expect(r.rows[0].sub_payments).toEqual(TERMS);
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
    expect(n.rows[0].link).toMatch(/^\/purchases\/subcontractors\?s=SC-/);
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
    expect((await dues(c.id)).rows.map((d) => d.seq)).toEqual([1]);
    expect((await asAdmin((q) => q("select status from public.subcontractor_agreements where id = $1", [ag]))).rows[0].status).toBe("closed");
    const n = await asAdmin((q) => q("select params from public.notifications where kind = 'agreement_review' and params ->> 'number' = $1 and params ? 'overpaid'", [c.number]));
    expect(n.rows[0].params).toMatchObject({ overpaid: 808.75 });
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
    const foreign = await as({ userId: other }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name) values ($1,'مقاول خارجي') returning id", [orgB])).rows[0].id);
    await expectDenied(as({ userId: owner }, (q) =>
      q("select public.apply_service_items($1, (select count(*)::int from public.service_items where service_id = $1), $2::jsonb)",
        [service, JSON.stringify([{ id: item.id, cost: 170, cost_from: foreign }])])), /not allowed/);
  });
});
