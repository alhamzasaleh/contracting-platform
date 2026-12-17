import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * «توريد فقط» (Saleh, 17 Dec 2026; Abdulaziz's sheet): an items quote is supply + install (its stages)
 * or supply only — one stage «التسليم والاستلام», payments on acceptance or on delivery only, his
 * payments on the same two moments. Example (a): 4 cartons of Cat6, his cost 450 each = 1,800,
 * both VAT-registered → his agreement 2,070 = 621 on acceptance + 1,449 on delivery.
 */
let owner: string, org: string, client: string, service: string, sub: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const SUPPLY = {
  mode: "supply", days: 3, warrantyMonths: 0,
  payments: [{ label: "دفعة مقدمة", percent: 30, event: "signing" }, { label: "الدفعة الأخيرة", percent: 70, event: "handover" }],
};
const INSTALL = { days: 10, warrantyMonths: 12, payments: [{ label: "مقدم", percent: 60, event: "signing" }, { label: "عند التسليم", percent: 40, event: "handover" }] };
const view = (order: unknown) => JSON.stringify({ service: "items", items: [], workTypes: [], order });

async function itemsQuote(q: Q, order: unknown, cost = 1800): Promise<{ id: string; number: string }> {
  const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service, service_id) values ($1,$2,'items',$3) returning id, number", [org, client, service]);
  const v = await asServer<{ id: string }>(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}',$3,2500,15,375,2875) returning id", [org, r.rows[0].id, view(order)]);
  await asServer(q, "insert into public.quote_version_costs (quote_version_id, organization_id, cost, cost_with_contingency, margin_percent, lines) values ($1,$2,$3,$3,28,'[]')", [v.rows[0].id, org, cost]);
  await q("update public.quotes set current_version = 1 where id = $1", [r.rows[0].id]);
  return r.rows[0];
}
const svc = <T extends Record<string, unknown>>(sql: string, params: unknown[]) => as("service_role", (q) => q<T>(sql, params));
const accept = (n: string, t: string) =>
  svc<{ ok: boolean }>("select public.portal_accept_quote($1,$2,'عبدالله المانع','1.2.3.4','iPhone',1) as ok", [n, t]).then((r) => r.rows[0].ok);
const setSub = (quote: string, terms: unknown) =>
  as({ userId: owner }, (q) => q("select public.set_quote_subcontractor($1,$2,$3::jsonb)", [quote, sub, terms == null ? null : JSON.stringify(terms)]));
const issueAndSend = (quote: string, t: string) =>
  as({ userId: owner }, async (q) => {
    await q("select public.issue_quote($1, current_date + 7)", [quote]);
    await q("select public.issue_quote_link($1,$2)", [quote, hash(tok(t))]);
  });
const contractOf = (quote: string) =>
  asAdmin((q) => q<{ id: string; number: string; supply_only: boolean; warranty_months: number }>("select id, number, supply_only, warranty_months from public.contracts where quote_id = $1", [quote])).then((r) => r.rows[0]);
const stagesOf = (contract: string) =>
  asAdmin((q) => q<{ name: string; is_final: boolean; payment_event: string | null }>("select name, is_final, payment_event from public.project_stages where contract_id = $1 order by seq", [contract])).then((r) => r.rows);
const dues = (contract: string) =>
  asAdmin((q) => q<{ seq: number; amount: string; event: string; stage: string | null; due: boolean }>(
    "select d.seq, d.amount, d.event, d.stage, d.due_at is not null as due from public.subcontractor_dues d where d.contract_id = $1 order by d.seq", [contract])).then((r) => r.rows);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500041001");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("update public.organizations set vat_number = '311111111111113' where id = $1", [org]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عبدالله المانع','966511119912','1000000008') returning id", [org])).rows[0].id;
    sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone, vat_number) values ($1,'مؤسسة عدسة رؤيا','966511119913','300000000000003') returning id", [org])).rows[0].id;
    service = (await q<{ id: string }>("insert into public.services (organization_id, code, name_ar, pricing, order_days, warranty_months, subcontractor_id) values ($1,'net-s1','شبكات','items',10,12,$2) returning id", [org, sub])).rows[0].id;
  });
});
afterAll(closePool);

describe("supply only: the version's terms", () => {
  it("payments on acceptance or on delivery only; an unknown mode is refused", async () => {
    await expectDenied(as({ userId: owner }, (q) => itemsQuote(q, { ...SUPPLY, payments: [{ label: "التوريد", percent: 100, event: "material_supply" }] })), /invalid order terms/);
    await expectDenied(as({ userId: owner }, (q) => itemsQuote(q, { ...SUPPLY, payments: [{ label: "حسب الاتفاق", percent: 100, event: "custom" }] })), /invalid order terms/);
    await expectDenied(as({ userId: owner }, (q) => itemsQuote(q, { ...SUPPLY, mode: "rent" })), /invalid order terms/);
    // the same moments are fine on supply + install
    await as({ userId: owner }, (q) => itemsQuote(q, { ...INSTALL, payments: [{ label: "التوريد", percent: 100, event: "material_supply" }] }));
  });

  it("the editor offers his payments on the one delivery (and the service's stages otherwise)", async () => {
    const one = await as({ userId: owner }, (q) => q<{ name: string; payment_event: string }>("select name, payment_event from public.items_service_stages($1, true)", [service]));
    expect(one.rows).toEqual([{ name: "التسليم والاستلام", payment_event: "handover" }]);
    const four = await as({ userId: owner }, (q) => q<{ name: string }>("select name from public.items_service_stages($1)", [service]));
    expect(four.rows.map((r) => r.name)).toEqual(["توريد الأجهزة", "التمديد والتركيب", "البرمجة والتشغيل", "التسليم"]);
  });

  it("his terms on a supply-only quote name the delivery, never an install stage", async () => {
    const q1 = await as({ userId: owner }, (q) => itemsQuote(q, SUPPLY));
    await expectDenied(setSub(q1.id, [{ percent: 30, event: "signing" }, { percent: 70, event: "stage", stage: "التمديد والتركيب" }]), /invalid payment terms/);
    await setSub(q1.id, [{ percent: 30, event: "signing" }, { percent: 70, event: "stage", stage: "التسليم والاستلام" }]);
    // and an install quote never takes the delivery stage
    const q2 = await as({ userId: owner }, (q) => itemsQuote(q, INSTALL));
    await expectDenied(setSub(q2.id, [{ percent: 30, event: "signing" }, { percent: 70, event: "stage", stage: "التسليم والاستلام" }]), /invalid payment terms/);
  });
});

describe("supply only: the client accepts", () => {
  let contract: { id: string; number: string; supply_only: boolean; warranty_months: number };
  it("one stage «التسليم والاستلام», the advance asked for at once, his agreement 2,070 = 621 + 1,449", async () => {
    const qt = await as({ userId: owner }, (q) => itemsQuote(q, SUPPLY));
    await setSub(qt.id, null);
    await issueAndSend(qt.id, "a");
    expect(await accept(qt.number, tok("a"))).toBe(true);
    contract = await contractOf(qt.id);
    expect(contract.supply_only).toBe(true);
    expect(contract.warranty_months).toBe(0);
    expect(await stagesOf(contract.id)).toEqual([{ name: "التسليم والاستلام", is_final: true, payment_event: "handover" }]);
    const pays = await asAdmin((q) => q<{ seq: number; amount: string; due_event: string; status: string }>("select seq, amount, due_event, status from public.contract_payments where contract_id = $1 order by seq", [contract.id]));
    expect(pays.rows).toEqual([
      { seq: 1, amount: "862.50", due_event: "signing", status: "requested" },
      { seq: 2, amount: "2012.50", due_event: "handover", status: "pending" },
    ]);
    expect(await dues(contract.id)).toEqual([
      { seq: 1, amount: "621.00", event: "signing", stage: null, due: true },
      { seq: 2, amount: "1449.00", event: "stage", stage: "التسليم والاستلام", due: false },
    ]);
  });

  it("users never change it", async () => {
    await as({ userId: owner }, (q) => q("update public.contracts set supply_only = false where id = $1", [contract.id]));
    expect((await contractOf((await asAdmin((q) => q<{ quote_id: string }>("select quote_id from public.contracts where id = $1", [contract.id]))).rows[0].quote_id)).supply_only).toBe(true);
  });

  it("a supply + install order keeps its four stages", async () => {
    const qt = await as({ userId: owner }, (q) => itemsQuote(q, INSTALL));
    await issueAndSend(qt.id, "b");
    expect(await accept(qt.number, tok("b"))).toBe(true);
    const c = await contractOf(qt.id);
    expect(c.supply_only).toBe(false);
    expect((await stagesOf(c.id)).map((s) => s.name)).toEqual(["توريد الأجهزة", "التمديد والتركيب", "البرمجة والتشغيل", "التسليم"]);
  });
});

describe("example (b) through the app's own save (Munira, Dec 2026)", () => {
  it("305 m of Cat6 at 2.35 → 1,227.63: payments 368.29 + 859.34, first invoice 320.25 + 48.04, his agreement 824.26 = 247.28 + 576.98", async () => {
    const { priceItems, itemsClientView } = await import("@/lib/items");
    const sel = {
      kind: "items" as const, serviceId: service, lines: [{ itemId: null, name: "كيبل شبكة Cat6", model: null, brand: null, unit: "m" as const, qty: 305, cost: 2.35 }],
      marginPercent: 28, contingencyPercent: 0, roundingStep: 0.25, showModels: false,
      order: { mode: "supply" as const, days: 3, warrantyMonths: 0, payments: [{ label: "دفعة مقدمة", percent: 30, event: "signing" as const }, { label: "الدفعة الأخيرة", percent: 70, event: "handover" as const }] },
    };
    const o = priceItems(sel, { discountPercent: 0, vatPercent: 15 });
    expect([o.subtotal, o.vat, o.total]).toEqual([1067.5, 160.13, 1227.63]);
    const cv = itemsClientView(sel, o, { name: "شبكات", nameEn: null });
    const payload = JSON.stringify({
      version: { selection: sel, quantities: {}, client_view: cv, pricing_method: "lump", estimated: false,
                 discount: 0, subtotal: o.subtotal, vat_percent: 15, vat: o.vat, total: o.total, notes: null, problems: 0 },
      costs: { cost: o.cost, cost_with_contingency: o.cost, margin_percent: 28, lines: [], purchase_list: [], marketer_id: null, commission_percent: 0 },
    });
    const survey = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.surveys (organization_id, client_id, title) values ($1,$2,'شبكة فيلا الملقا') returning id", [org, client]))).rows[0].id;
    const newQ = JSON.stringify({ organization_id: org, survey_id: survey, service: "items", service_id: service });
    const r = await as("service_role", (q) => q<{ quote_id: string; quote_number: string }>("select * from public.save_items_quote($1,null,$2::jsonb,$3::jsonb,$4::jsonb,null)", [owner, newQ, payload, JSON.stringify({ id: sub })]));
    await issueAndSend(r.rows[0].quote_id, "z");
    expect(await accept(r.rows[0].quote_number, tok("z"))).toBe(true);
    const c = await contractOf(r.rows[0].quote_id);
    expect(c.supply_only).toBe(true);
    const pays = await asAdmin((q) => q<{ amount: string }>("select amount from public.contract_payments where contract_id = $1 order by seq", [c.id]));
    expect(pays.rows.map((x) => x.amount)).toEqual(["368.29", "859.34"]);
    const inv = await asAdmin((q) => q<{ subtotal: string; vat: string }>("select subtotal, vat from public.invoices where contract_id = $1 and party = 'client'", [c.id]));
    expect(inv.rows).toEqual([{ subtotal: "320.25", vat: "48.04" }]);
    expect((await dues(c.id)).map((d) => d.amount)).toEqual(["247.28", "576.98"]);
  });
});
