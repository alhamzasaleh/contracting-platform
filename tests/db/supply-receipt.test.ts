import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * «توريد فقط», piece B (Saleh, 17 Dec 2026: «يتم إثبات التسليم والاستلام والدفع»; Abdulaziz's sheet
 * 2د): the one stage goes to the client when the items reach the site; he signs for them, or they
 * are deemed received two working days after the notice unless he wrote a remark. Receipt asks for
 * the last payment (2,012.50) and makes his last due (1,449) due. No site-visit alerts.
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
const dues = (contract: string) =>
  asAdmin((q) => q<{ seq: number; amount: string; event: string; stage: string | null; due: boolean }>(
    "select d.seq, d.amount, d.event, d.stage, d.due_at is not null as due from public.subcontractor_dues d where d.contract_id = $1 order by d.seq", [contract])).then((r) => r.rows);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500041101");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("update public.organizations set vat_number = '311111111111113' where id = $1", [org]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عبدالله المانع','966511119922','1000000008') returning id", [org])).rows[0].id;
    sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone, vat_number) values ($1,'مؤسسة عدسة رؤيا','966511119923','300000000000003') returning id", [org])).rows[0].id;
    service = (await q<{ id: string }>("insert into public.services (organization_id, code, name_ar, pricing, order_days, warranty_months, subcontractor_id) values ($1,'net-s1','شبكات','items',10,12,$2) returning id", [org, sub])).rows[0].id;
  });
});
afterAll(closePool);

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
async function order(t: string, order: unknown = SUPPLY) {
  const qt = await as({ userId: owner }, (q) => itemsQuote(q, order));
  await setSub(qt.id, null);
  await issueAndSend(qt.id, t);
  expect(await accept(qt.number, tok(t))).toBe(true);
  const c = await contractOf(qt.id);
  const st = await asAdmin((q) => q<{ id: string }>("select id from public.project_stages where contract_id = $1 and is_final", [c.id]));
  return { ...c, quote: qt, stage: st.rows[0].id };
}
const deliver = (stage: string) => as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100 where id = $1", [stage]));
// sent three days ago: the database moves its deadline with it (two working days later, in the past)
const deadlinePassed = (stage: string) => asAdmin((q) => q("update public.project_stages set sent_at = now() - interval '4 days' where id = $1", [stage]));
const run = () => as("service_role", (q) => q<{ n: number }>("select public.auto_confirm_stages() as n")).then((r) => r.rows[0].n);
const stageOf = (stage: string) => asAdmin((q) => q<{ status: string; deemed: boolean; confirmed_name: string | null }>(
  "select status, deemed_at is not null as deemed, confirmed_name from public.project_stages where id = $1", [stage])).then((r) => r.rows[0]);
const lastPay = (contract: string) => asAdmin((q) => q<{ status: string }>("select status from public.contract_payments where contract_id = $1 and seq = 2", [contract])).then((r) => r.rows[0].status);
const msgs = (contract: string) => asAdmin((q) => q<{ kind: string; params: Record<string, unknown> }>("select kind, params from public.client_messages where contract_id = $1 order by created_at", [contract])).then((r) => r.rows);



describe("supply only: delivery and receipt", () => {
  beforeAll(() => asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org])));

  it("sending the delivery sets its two-working-day deadline and tells the client it was delivered", async () => {
    const c = await order("c");
    await deliver(c.stage);
    expect(await stageOf(c.stage)).toMatchObject({ status: "awaiting_client", deemed: true });
    const m = (await msgs(c.id)).find((x) => x.kind === "stage_final");
    expect(m?.params).toMatchObject({ stage: "التسليم والاستلام", supply: true });
  });

  it("no remark: deemed received at the deadline — the last payment asked for, his last due due", async () => {
    const c = await order("d");
    await deliver(c.stage);
    await deadlinePassed(c.stage);
    expect(await run()).toBeGreaterThanOrEqual(1);
    expect(await stageOf(c.stage)).toMatchObject({ status: "confirmed", confirmed_name: null });
    expect(await lastPay(c.id)).toBe("requested");
    expect((await dues(c.id)).map((d) => d.due)).toEqual([true, true]);
    const m = (await msgs(c.id)).find((x) => x.kind === "handover_done");
    expect(m?.params).toMatchObject({ supply: true, deemed: true, warranty_end: null });
  });

  it("a remark within the period stops it", async () => {
    const c = await order("e");
    await deliver(c.stage);
    await deadlinePassed(c.stage);
    // written an hour after the notice, well within the period
    await asAdmin((q) => q("insert into public.client_notes (organization_id, contract_id, stage_id, body, created_at) select $1,$2,$3,'كرتون ناقص', sent_at + interval '1 hour' from public.project_stages where id = $3", [org, c.id, c.stage]));
    await run();
    expect((await stageOf(c.stage)).status).toBe("awaiting_client");
    expect(await lastPay(c.id)).toBe("pending");
  });

  it("the client signs for it on his page: received, named, not deemed", async () => {
    const c = await order("f");
    await deliver(c.stage);
    await expectDenied(svc("select public.portal_confirm_stage($1,$2,$3,'عبدالله',null,'1.1.1.1','iPhone')", [c.number, tok("f"), c.stage]), /signature/);
    await svc("select public.portal_confirm_stage($1,$2,$3,'عبدالله',$4,'1.1.1.1','iPhone')", [c.number, tok("f"), c.stage, PNG]);
    expect(await stageOf(c.stage)).toMatchObject({ status: "confirmed", confirmed_name: "عبدالله" });
    expect(await lastPay(c.id)).toBe("requested");
    expect((await msgs(c.id)).find((x) => x.kind === "handover_done")?.params).toMatchObject({ supply: true, deemed: false });
  });

  it("an installation's final handover is never deemed: it waits for his signature", async () => {
    const c = await order("g", INSTALL);
    await asAdmin((q) => q("update public.project_stages set status = 'confirmed', progress = 100, confirmed_at = now() where contract_id = $1 and not is_final", [c.id]));
    await deliver(c.stage);
    expect((await stageOf(c.stage)).deemed).toBe(false);
    await asAdmin((q) => q("update public.project_stages set deemed_at = now() - interval '1 minute' where id = $1", [c.stage]));
    await run();
    expect((await stageOf(c.stage)).status).toBe("awaiting_client");
    expect((await msgs(c.id)).find((x) => x.kind === "stage_final")?.params.supply).toBeUndefined();
  });

  it("no «no site visit» alert on a supply-only order; an installation still gets one", async () => {
    const s = await order("h");
    const i = await order("i", INSTALL);
    await asAdmin(async (q) => {
      for (const c of [s, i]) {
        await q("insert into public.notifications (organization_id, user_id, kind, params, dedupe_key) values ($1,$2,'missed_visit','{}',$3)", [org, owner, `visit:${c.id}:2026-12-01:3`]);
      }
    });
    const n = await asAdmin((q) => q<{ key: string }>("select dedupe_key as key from public.notifications where kind = 'missed_visit'"));
    expect(n.rows.map((r) => r.key)).toEqual([`visit:${i.id}:2026-12-01:3`]);
  });

  it("the project pages read whether it is supply only", async () => {
    const r = await as({ userId: owner }, (q) => q<{ number: string; supply_only: boolean }>("select number, supply_only from public.project_contracts($1) where service = 'items'", [org]));
    expect(r.rows.length).toBeGreaterThan(0);
    expect(new Set(r.rows.map((x) => x.supply_only))).toEqual(new Set([true, false]));
  });

  it("a message about a supply-only order says so when it is sent («عند الاستلام» in the payment line)", async () => {
    const pc = await as({ userId: owner }, (q) => q<{ id: string; supply_only: boolean }>("select id, supply_only from public.project_contracts($1) where service = 'items' and status = 'accepted' order by supply_only desc", [org]));
    const supply = pc.rows.find((r) => r.supply_only)!, inst = pc.rows.find((r) => !r.supply_only)!;
    for (const [c, want] of [[supply.id, true], [inst.id, false]] as const) {
      const id = await asAdmin(async (q) => (await q<{ id: string }>("insert into public.client_messages (organization_id, contract_id, phone, kind, params) values ($1,$2,'966549770002','payment_request','{}') returning id", [org, c])).rows[0].id);
      const r = await svc<{ p: { supply?: boolean; service?: string } }>("select public.client_message_project($1) as p", [id]);
      expect(r.rows[0].p.service).toBe("items");
      expect(r.rows[0].p.supply).toBe(want);
    }
  });

  it("the delivery record lists the items without prices, for whoever sees the project (the field supervisor too)", async () => {
    // a supply-only order whose agreed version carries priced items (Munira: the check must fail if a price leaks)
    const s1 = await as({ userId: owner }, (q) => q<{ id: string }>("select id from public.project_contracts($1) where supply_only and status = 'accepted' limit 1", [org]));
    expect(s1.rows).toHaveLength(1);
    const upd = await asAdmin((q) =>
      q("update public.quote_versions v set client_view = jsonb_set(v.client_view, '{items}', $1::jsonb) from public.contracts c where c.id = $2 and v.quote_id = c.quote_id and v.version = c.quote_version",
        [JSON.stringify([{ name: "كيبل شبكة Cat6", model: "UTP-305", brand: null, unit: "pcs", qty: 4, price: 625, total: 2500, cost: 450 }]), s1.rows[0].id]));
    expect(upd.rowCount).toBe(1);
    const field = await createUser("966500041198");
    await asAdmin((q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]));
    for (const who of [owner, field]) {
      const it = await as({ userId: who }, (q) => q<Record<string, unknown>>("select * from public.project_supply_items($1)", [s1.rows[0].id]));
      expect(it.rows).toHaveLength(1);
      expect(Object.keys(it.rows[0]).sort()).toEqual(["brand", "model", "name", "qty", "unit"]);
      expect(it.rows[0]).toMatchObject({ name: "كيبل شبكة Cat6", model: "UTP-305", unit: "pcs" });
      expect(JSON.stringify(it.rows)).not.toMatch(/625|2500|450/);
    }
    const inst = await as({ userId: owner }, (q) => q<{ id: string }>("select id from public.project_contracts($1) where not supply_only and service = 'items' limit 1", [org]));
    expect((await as({ userId: owner }, (q) => q("select * from public.project_supply_items($1)", [inst.rows[0].id]))).rows).toEqual([]);
    const stranger = await createUser("966500041199");
    await expectDenied(as({ userId: stranger }, (q) => q("select * from public.project_supply_items($1)", [s1.rows[0].id])), /not allowed/);
  });
});
