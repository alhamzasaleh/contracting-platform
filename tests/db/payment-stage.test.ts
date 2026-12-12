import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closeEarlierStages, closePool, createUser, resetDatabase } from "./db";

/**
 * Owner, Dec 2026: «كل دفعه تربط بمرحله» — choice «التوقيع + مراحل الخدمة»: a payment falls due on
 * signing or on one of the service's stages (due_event = 'stage', label = the stage's name); the
 * client's receipt of that stage requests it.
 */
let owner: string, viewer: string;
let org: string, contract: string, quote: string, client: string;
let names: string[] = [];
const year = new Date().getFullYear();
const TOKEN = "tok_" + "s".repeat(40);
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const save = (payments: unknown[]) =>
  as({ userId: owner }, (q) => q("select public.save_contract_schedule($1, current_date, 10, 6, null, $2)", [contract, JSON.stringify(payments)]));
const payments = () =>
  asAdmin(async (q) => (await q<{ seq: number; label: string; due_event: string; status: string; id: string }>("select id, seq, label, due_event, status from public.contract_payments where contract_id = $1 order by seq", [contract])).rows);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500006201");
  viewer = await createUser("966500006202");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]));
  await as({ userId: owner }, async (q) => {
    await q("select public.seed_starter_catalogue($1)", [org]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name, id_number) values ($1,'966500007780','عبدالله','1000000008') returning id", [org])).rows[0].id;
    quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'draft') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')", [org, contract, hash(TOKEN)]);
  });
  names = await as({ userId: owner }, async (q) => (await q<{ n: { name: string }[] }>("select public.service_stage_names($1, 'gypsum') as n", [org])).rows[0].n.map((x) => x.name));
});
afterAll(closePool);

describe("payments linked to the service's stages", () => {
  it("the editor gets the stages a contract of the service will have (quotes.manage only)", async () => {
    expect(names.length).toBeGreaterThanOrEqual(3);
    const v = await as({ userId: viewer }, async (q) => (await q<{ n: unknown[] }>("select public.service_stage_names($1, 'gypsum') as n", [org])).rows[0].n);
    expect(v).toEqual([]);
  });

  it("a payment names one of those stages, in their order", async () => {
    await expect(save([{ label: "الأولى", percent: 50, due_event: "signing" }, { label: "مرحلة غير موجودة", percent: 50, due_event: "stage" }])).rejects.toThrow(/unknown stage/);
    await expect(save([{ label: names[2], percent: 50, due_event: "stage" }, { label: names[1], percent: 50, due_event: "stage" }])).rejects.toThrow(/out of order/);
    await save([
      { label: "الأولى", percent: 30, due_event: "signing" },
      { label: names[1], percent: 30, due_event: "stage" },
      { label: names[names.length - 1], percent: 40, due_event: "stage" },
    ]);
    expect((await payments()).map((p) => [p.label, p.due_event])).toEqual([
      ["الأولى", "signing"],
      [names[1], "stage"],
      [names[names.length - 1], "stage"],
    ]);
  });

  it("the client's receipt of the stage requests its payment; it isn't asked for by hand", async () => {
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [contract]));
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'عبدالله',null,'1.1.1.1','x')", [`C-${year}-001`, TOKEN]));
    const p = await payments();
    expect(p.map((x) => x.status)).toEqual(["requested", "pending", "pending"]);
    const requestable = await as({ userId: owner }, async (q) => (await q<{ payment_id: string }>("select payment_id from public.requestable_payments($1, $2)", [org, contract])).rows.map((r) => r.payment_id));
    expect(requestable).not.toContain(p[1].id);
    const stage = (await asAdmin((q) => q<{ id: string; seq: number }>("select id, seq from public.project_stages where contract_id = $1 and name = $2", [contract, names[1]]))).rows[0];
    await closeEarlierStages(contract, stage.seq);
    await as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100 where id = $1", [stage.id]));
    expect((await payments())[1].status).toBe("pending");
    await as("service_role", (q) => q("select public.portal_confirm_stage($1,$2,$3,'عبدالله',null,'1.1.1.1','x')", [`C-${year}-001`, TOKEN, stage.id]));
    expect((await payments()).map((x) => x.status)).toEqual(["requested", "requested", "pending"]);
  });
});

describe("review fixes", () => {
  it("the signing payment comes first", async () => {
    const draft = await as({ userId: owner }, async (q) => {
      const qt = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
      await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, qt]);
      await q("select public.issue_quote($1, null)", [qt]);
      return (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'draft') returning id", [org, qt, client])).rows[0].id;
    });
    const sched = (rows: unknown[]) => as({ userId: owner }, (q) => q("select public.save_contract_schedule($1, current_date, 10, 6, null, $2)", [draft, JSON.stringify(rows)]));
    await expect(sched([{ label: names[1], percent: 50, due_event: "stage" }, { label: "التوقيع", percent: 50, due_event: "signing" }])).rejects.toThrow(/signing first/);
    await sched([{ label: "التوقيع", percent: 50, due_event: "signing" }, { label: names[1], percent: 50, due_event: "stage" }]);
  });

  it("stage payments follow the project's stage order, not the schedule's (stages reordered after signing)", async () => {
    // swap the two linked stages on the project (as a resync from a reordered service would)
    const st = (await asAdmin((q) => q<{ id: string; seq: number; name: string }>("select id, seq, name from public.project_stages where contract_id = $1 order by seq", [contract]))).rows;
    const a = st.find((s) => s.name === names[1])!;
    const b = st.find((s) => s.name === names[names.length - 1])!;
    await asAdmin(async (q) => {
      await q("set local session_replication_role = replica");
      await q("update public.project_stages set seq = 49 where id = $1", [a.id]);
      await q("update public.project_stages set seq = $2 where id = $1", [b.id, a.seq]);
      await q("update public.project_stages set seq = $2 where id = $1", [a.id, b.seq]);
    });
    const p = await payments();
    // the signing payment paid; the last stage now comes before the other stage payment
    await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, 300, 'cash', '')", [p[0].id]));
    await asAdmin((q) => q("update public.contract_payments set status = 'requested' where id = $1", [p[2].id]));
    const waiting = await as({ userId: owner }, async (q) => (await q<{ payment_id: string; waits_for: number }>("select * from public.payments_waiting($1, $2)", [org, contract])).rows);
    expect(waiting.map((w) => w.payment_id)).toContain(p[1].id);
    expect(waiting.map((w) => w.payment_id)).not.toContain(p[2].id);
    // the client's transfer card offers only the payment that comes first, named as the schedule names it
    await asAdmin((q) => q("update public.contract_payments set status = 'requested' where id = $1", [p[1].id]));
    const due = (await asAdmin((q) => q<{ payment_id: string; label: string }>("select payment_id, label from private.transfer_due($1)", [contract]))).rows;
    expect(due.map((d) => d.payment_id)).toEqual([p[2].id]);
    expect(due[0].label).toBe(`الدفعة 3 · عند استلام مرحلة ${names[names.length - 1]}`);
    await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, 400, 'cash', '')", [p[2].id]));
    // its receipt names the payment as the schedule does
    const r = await asAdmin(async (q) => (await q<{ label: string }>("select label from public.client_receipts where payment_id = $1", [p[2].id])).rows[0]);
    expect(r.label).toBe(`الدفعة 3 · عند استلام مرحلة ${names[names.length - 1]}`);
  });
});
