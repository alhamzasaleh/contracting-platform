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

// a fresh accepted contract: signing + the given stage payments (25 % each); returns its number, payments and stages
let made = 0;
async function fresh(stagePays: string[]) {
  made += 1;
  const token = "tok_" + String(made).padStart(2, "0") + "x".repeat(38);
  const c = await as({ userId: owner }, async (q) => {
    const qt = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, qt]);
    await q("select public.issue_quote($1, null)", [qt]);
    const row = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'draft') returning id, number", [org, qt, client])).rows[0];
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')", [org, row.id, hash(token)]);
    const pct = 100 / (stagePays.length + 1);
    await q("select public.save_contract_schedule($1, current_date, 10, 6, null, $2)", [row.id, JSON.stringify([{ label: "الأولى", percent: pct, due_event: "signing" }, ...stagePays.map((label) => ({ label, percent: pct, due_event: "stage" }))])]);
    await q("update public.contracts set status = 'sent' where id = $1", [row.id]);
    return row;
  });
  await as("service_role", (q) => q("select public.portal_accept($1,$2,'عبدالله',null,'1.1.1.1','x')", [c.number, token]));
  const pays = (await asAdmin((q) => q<{ id: string; seq: number; amount: string }>("select id, seq, amount from public.contract_payments where contract_id = $1 order by seq", [c.id]))).rows;
  const stages = (await asAdmin((q) => q<{ id: string; seq: number; name: string }>("select id, seq, name from public.project_stages where contract_id = $1 order by seq", [c.id]))).rows;
  return { ...c, token, pays, stages };
}
const waitingOf = async (c: string) => new Map((await as({ userId: owner }, async (q) => (await q<{ payment_id: string; waits_for: number }>("select * from public.payments_waiting($1, $2)", [org, c])).rows)).map((w) => [w.payment_id, w.waits_for]));
const confirmStage = (c: { number: string; token: string }, stage: string) =>
  as("service_role", (q) => q("select public.portal_confirm_stage($1,$2,$3,'عبدالله',null,'1.1.1.1','x')", [c.number, c.token, stage]));

describe("batch 10 review: one order, stages received in order, WhatsApp only for what can be paid", () => {
  it("payments have one order even when stage payments and other payments interleave (no waiting loop)", async () => {
    const c = await fresh([names[1], names[names.length - 1]]);
    // seq 1 signing · 2 stage(last) · 3 material supply · 4 stage(names[1]): the stages put names[1] before the last one
    await asAdmin(async (q) => {
      await q("set local session_replication_role = replica");
      await q("update public.contract_payments set seq = seq + 10 where contract_id = $1 and seq > 1", [c.id]);
      await q("update public.contract_payments set seq = 2 where id = $1", [c.pays[2].id]);
      await q("update public.contract_payments set seq = 4 where id = $1", [c.pays[1].id]);
      await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,3,'توريد',10,100,'material_supply')", [org, c.id]);
      await q("update public.contract_payments set status = 'requested' where contract_id = $1", [c.id]);
    });
    await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, $2, 'cash', '')", [c.pays[0].id, Number(c.pays[0].amount)]));
    // rank: signing, stage names[1] (seq 4, takes the first stage place), material supply (3), last stage (2)
    const w = await waitingOf(c.id);
    expect(w.has(c.pays[1].id)).toBe(false); // the first one now
    expect(w.get(c.pays[2].id)).toBe(4);
    const supply = (await asAdmin((q) => q<{ id: string }>("select id from public.contract_payments where contract_id = $1 and seq = 3", [c.id]))).rows[0].id;
    expect(w.get(supply)).toBe(4);
  });

  it("the client confirms stages in order: an earlier stage sent and not answered is answered first", async () => {
    const c = await fresh([names[1]]);
    await asAdmin(async (q) => {
      await q("set local session_replication_role = replica");
      await q("update public.project_stages set status = 'awaiting_client', progress = 100, sent_at = now() where contract_id = $1 and seq <= 2", [c.id]);
    });
    await expect(confirmStage(c, c.stages[1].id)).rejects.toThrow(/earlier stage open/);
    await confirmStage(c, c.stages[0].id);
    await confirmStage(c, c.stages[1].id);
  });

  it("taken as received in order: a later stage waits while an earlier one has the client's remark", async () => {
    const c = await fresh([names[1]]);
    await asAdmin(async (q) => {
      await q("set local session_replication_role = replica");
      await q("update public.project_stages set status = 'awaiting_client', progress = 100, sent_at = now() - interval '10 days', deemed_at = now() - interval '1 day' where contract_id = $1 and seq <= 2", [c.id]);
      await q("insert into public.client_notes (organization_id, contract_id, stage_id, body, created_at) values ($1,$2,$3,'فيه ملاحظة', now() - interval '5 days')", [org, c.id, c.stages[0].id]);
    });
    await as("service_role", (q) => q("select public.auto_confirm_stages()"));
    const st = (await asAdmin((q) => q<{ status: string }>("select status from public.project_stages where contract_id = $1 and seq <= 2 order by seq", [c.id]))).rows;
    expect(st.map((s) => s.status)).toEqual(["awaiting_client", "awaiting_client"]);
  });

  it("WhatsApp asks the client only for the payment he can pay now; the next one once the earlier is paid", async () => {
    await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
    try {
      const c = await fresh([names[1]]);
      const asked = async () => (await asAdmin((q) => q<{ dedupe_key: string; params: { seq?: number } }>("select dedupe_key, params from public.client_messages where contract_id = $1 and kind = 'payment_request' order by created_at", [c.id]))).rows;
      expect((await asked()).map((m) => m.dedupe_key)).toEqual([`pay:${c.pays[0].id}`]);
      const stage = c.stages.find((s) => s.name === names[1])!;
      await closeEarlierStages(c.id, stage.seq);
      await asAdmin((q) => q("update public.project_stages set status = 'awaiting_client', progress = 100 where id = $1", [stage.id]));
      await confirmStage(c, stage.id);
      expect((await asked()).map((m) => m.dedupe_key)).toEqual([`pay:${c.pays[0].id}`]); // payment 1 still to pay
      await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, $2, 'cash', '')", [c.pays[0].id, Number(c.pays[0].amount)]));
      const after = await asked();
      expect(after.map((m) => m.dedupe_key)).toEqual([`pay:${c.pays[0].id}`, `pay:${c.pays[1].id}`]);
      expect(after[1].params.seq).toBe(2);
    } finally {
      await asAdmin((q) => q("update public.organizations set whatsapp_auto = false where id = $1", [org]));
    }
  });

  it("staff notifications name a stage payment as the schedule does", async () => {
    const c = await fresh([names[1]]);
    await asAdmin((q) => q("update public.contract_payments set status = 'requested' where id = $1", [c.pays[1].id]));
    await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, $2, 'cash', '')", [c.pays[0].id, Number(c.pays[0].amount)]));
    await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, 10, 'cash', '')", [c.pays[1].id]));
    const n = (await asAdmin((q) => q<{ params: { label: string } }>("select params from public.notifications where kind = 'payment_received' and dedupe_key like $1", [`paid:${c.pays[1].id}:%`]))).rows;
    expect(n[0].params.label).toBe(`الدفعة 2 · عند استلام مرحلة ${names[1]}`);
  });
});

describe("batch 10 second review", () => {
  it("a stage held back by an earlier one gets its two working days from the earlier one's receipt (his remark in between counts)", async () => {
    const c = await fresh([names[1]]);
    await asAdmin(async (q) => {
      await q("set local session_replication_role = replica");
      await q("update public.project_stages set status = 'awaiting_client', progress = 100, sent_at = now() - interval '10 days', deemed_at = now() - interval '6 days' where contract_id = $1 and seq <= 2", [c.id]);
    });
    await confirmStage(c, c.stages[0].id);
    const d = (await asAdmin((q) => q<{ future: boolean }>("select deemed_at > now() as future from public.project_stages where id = $1", [c.stages[1].id]))).rows[0];
    expect(d.future).toBe(true);
    // his remark written within the new period (after the old deadline) stops it
    await asAdmin((q) => q("insert into public.client_notes (organization_id, contract_id, stage_id, body, created_at) values ($1,$2,$3,'فيه ملاحظة', now() - interval '2 minutes')", [org, c.id, c.stages[1].id]));
    await asAdmin((q) => q("update public.project_stages set deemed_at = now() - interval '1 minute' where id = $1", [c.stages[1].id]));
    await as("service_role", (q) => q("select public.auto_confirm_stages()"));
    expect((await asAdmin((q) => q<{ status: string }>("select status from public.project_stages where id = $1", [c.stages[1].id]))).rows[0].status).toBe("awaiting_client");
  });

  it("a payment held back is late only from the day the earlier one was paid", async () => {
    await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
    await asAdmin((q) => q("update public.organizations set whatsapp_auto_since = now() - interval '90 days' where id = $1", [org]));
    try {
      const c = await fresh([names[1]]);
      await asAdmin((q) => q("update public.contract_payments set status = 'requested' where id = $1", [c.pays[1].id]));
      await asAdmin((q) => q("update public.contract_payments set requested_at = now() - interval '20 days' where id = $1", [c.pays[1].id]));
      await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, $2, 'cash', '')", [c.pays[0].id, Number(c.pays[0].amount)]));
      await as("service_role", (q) => q("select public.run_client_reminders()"));
      const late = await asAdmin((q) => q("select 1 from public.client_messages where contract_id = $1 and kind = 'payment_late'", [c.id]));
      expect(late.rowCount).toBe(0);
      // control: asked for 20 days ago and never held back → reminded
      const c2 = await fresh([names[1]]);
      await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date - 30, $2, 'cash', '')", [c2.pays[0].id, Number(c2.pays[0].amount)]));
      await asAdmin((q) => q("update public.contract_payments set paid_at = now() - interval '30 days' where id = $1", [c2.pays[0].id]));
      await asAdmin((q) => q("update public.contract_payments set status = 'requested' where id = $1", [c2.pays[1].id]));
      await asAdmin((q) => q("update public.contract_payments set requested_at = now() - interval '20 days' where id = $1", [c2.pays[1].id]));
      await as("service_role", (q) => q("select public.run_client_reminders()"));
      const late2 = await asAdmin((q) => q("select 1 from public.client_messages where contract_id = $1 and kind = 'payment_late'", [c2.id]));
      expect(late2.rowCount).toBe(1);
    } finally {
      await asAdmin((q) => q("update public.organizations set whatsapp_auto = false where id = $1", [org]));
    }
  });
});

