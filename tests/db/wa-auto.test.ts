import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closeEarlierStages, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Owner, Dec 2026: «everything automatic». Each event queues one client message (the app sends it as
 * its WhatsApp template) — only while the company switched automatic messages on, never twice.
 */
let owner: string;
let org: string, contract: string, client: string;
let stages: { id: string; seq: number; is_final: boolean; payment_event: string | null }[] = [];
const year = new Date().getFullYear();
const TOKEN = "tok_" + "w".repeat(40);
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const msgs = () =>
  asAdmin(async (q) => (await q<{ kind: string; phone: string; params: Record<string, unknown>; dedupe_key: string | null }>("select kind, phone, params, dedupe_key from public.client_messages where organization_id = $1 order by created_at, kind", [org])).rows);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500005001");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("select public.seed_starter_catalogue($1)", [org]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name, id_number) values ($1,'966500007777','عبدالله','1000000008') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'الأولى',40,400,'signing'),($1,$2,2,'مواد',20,200,'material_supply'),($1,$2,3,'الألواح',20,200,'board_closing'),($1,$2,4,'التسليم',20,200,'handover')", [org, contract]);
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')", [org, contract, hash(TOKEN)]);
  });
});
afterAll(closePool);

describe("automatic client messages", () => {
  it("nothing is queued while the company hasn't switched them on", async () => {
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'عبدالله',null,'1.1.1.1','x')", [`C-${year}-001`, TOKEN]));
    stages = (await asAdmin((q) => q<{ id: string; seq: number; is_final: boolean; payment_event: string | null }>("select id, seq, is_final, payment_event from public.project_stages where contract_id = $1 order by seq", [contract]))).rows;
    // the signing payment was asked for on acceptance — but automatic messages are off
    expect(await msgs()).toEqual([]);
  });

  it("only settings.manage switches it on", async () => {
    const viewer = await createUser("966500005002");
    await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]));
    await as({ userId: viewer }, (q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
    const r = await asAdmin((q) => q<{ on: boolean }>("select whatsapp_auto as on from public.organizations where id = $1", [org]));
    expect(r.rows[0].on).toBe(false);
    await as({ userId: owner }, (q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
  });

  it("a payment asked for → one message with what is left to pay", async () => {
    const id = (await asAdmin((q) => q<{ id: string }>("select id from public.contract_payments where contract_id = $1 and due_event = 'material_supply'", [contract]))).rows[0].id;
    // payments are paid in order: the signing payment first (a later one isn't asked of the client before it)
    const first = (await asAdmin((q) => q<{ id: string; amount: string }>("select id, amount from public.contract_payments where contract_id = $1 and seq = 1", [contract]))).rows[0];
    await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, $2, 'cash', '')", [first.id, Number(first.amount)]));
    await as({ userId: owner }, (q) => q("select public.request_contract_payment($1)", [id]));
    const m = (await msgs()).filter((x) => x.kind === "payment_request");
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ phone: "966500007777", dedupe_key: `pay:${id}` });
    expect(m[0].params).toMatchObject({ name: "عبدالله", contract: `C-${year}-001`, label: "مواد", due_event: "material_supply", amount: 200 });
  });

  it("a stage sent → its message with the deadline; sending again = a new notice; the final one asks for the signature", async () => {
    const s = stages.find((x) => !x.is_final)!;
    await as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100, sent_at = now() where id = $1", [s.id]));
    let m = (await msgs()).filter((x) => x.kind === "stage_done");
    expect(m).toHaveLength(1);
    expect(m[0].params.deemed_at).toBeTruthy();
    // a send is keyed by its second (the database clock): a real resend comes later — wait past the
    // second, else the two sends share a key and count as one (the test was flaky, Dec 2026)
    await new Promise((r) => setTimeout(r, 1100));
    await as({ userId: owner }, (q) => q("update public.project_stages set sent_at = now() where id = $1", [s.id]));
    m = (await msgs()).filter((x) => x.kind === "stage_done");
    expect(m).toHaveLength(2);
    const fin = stages.find((x) => x.is_final)!;
    await closeEarlierStages(contract, fin.seq);
    await as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100 where id = $1", [fin.id]));
    expect((await msgs()).filter((x) => x.kind === "stage_final")).toHaveLength(1);
  });

  it("a late payment: reminded from 7 days, once per step (7 / 14 / 30), never while a transfer receipt waits, never for payments asked before the switch", async () => {
    // the signing payment was paid long ago (a later payment is late only from the day the one before it was paid)
    await asAdmin((q) => q("update public.contract_payments set paid_at = now() - interval '90 days' where contract_id = $1 and seq = 1", [contract]));
    // asked for before the switch went on: no reminder
    await asAdmin((q) => q("update public.contract_payments set requested_at = now() - interval '8 days' where contract_id = $1 and due_event = 'material_supply'", [contract]));
    await as("service_role", (q) => q("select public.run_client_reminders()"));
    expect((await msgs()).filter((x) => x.kind === "payment_late")).toHaveLength(0);
    await asAdmin((q) => q("update public.organizations set whatsapp_auto_since = now() - interval '60 days' where id = $1", [org]));
    // 5 days: not late yet
    await asAdmin((q) => q("update public.contract_payments set requested_at = now() - interval '5 days' where contract_id = $1 and due_event = 'material_supply'", [contract]));
    await as("service_role", (q) => q("select public.run_client_reminders()"));
    expect((await msgs()).filter((x) => x.kind === "payment_late")).toHaveLength(0);
    await asAdmin((q) => q("update public.contract_payments set requested_at = now() - interval '8 days' where contract_id = $1 and due_event = 'material_supply'", [contract]));
    await as("service_role", (q) => q("select public.run_client_reminders()"));
    await as("service_role", (q) => q("select public.run_client_reminders()"));
    const late = (await msgs()).filter((x) => x.kind === "payment_late" && x.params.due_event === "material_supply");
    expect(late).toHaveLength(1);
    expect(late[0].dedupe_key).toMatch(/:7$/);
    expect(late[0].params.days).toBe(8);
    await asAdmin((q) => q("update public.contract_payments set requested_at = now() - interval '15 days' where contract_id = $1 and due_event = 'material_supply'", [contract]));
    await as("service_role", (q) => q("select public.run_client_reminders()"));
    expect((await msgs()).filter((x) => x.kind === "payment_late" && x.params.due_event === "material_supply")).toHaveLength(2);
  });

  it("a transfer receipt waiting for finance holds the late reminder", async () => {
    const pay = (await asAdmin((q) => q<{ id: string }>("select id from public.contract_payments where contract_id = $1 and due_event = 'material_supply'", [contract]))).rows[0].id;
    await asAdmin((q) => q("update public.contract_payments set requested_at = now() - interval '31 days' where id = $1", [pay]));
    await asAdmin((q) => q("insert into public.transfer_proofs (organization_id, contract_id, payment_id, amount, transfer_date, file_path, file_type, file_hash, status) values ($1,$2,$3,200,current_date,$4,'image/jpeg',repeat('a',64),'pending')", [org, contract, pay, `${org}/${contract}/11111111-1111-1111-1111-111111111111.jpg`]));
    await as("service_role", (q) => q("select public.run_client_reminders()"));
    expect((await msgs()).filter((x) => x.kind === "payment_late" && String(x.dedupe_key).endsWith(":30"))).toHaveLength(0);
  });

  it("a stage taken as received → «received» message; the final handover → warranty message", async () => {
    const s = stages.find((x) => !x.is_final)!;
    await asAdmin((q) => q("update public.project_stages set status = 'confirmed', confirmed_at = now(), confirmed_name = null where id = $1", [s.id]));
    expect((await msgs()).filter((x) => x.kind === "stage_received")).toHaveLength(1);
    const fin = stages.find((x) => x.is_final)!;
    await asAdmin((q) => q("update public.project_stages set status = 'confirmed', confirmed_at = now(), confirmed_name = 'عبدالله' where id = $1", [fin.id]));
    const h = (await msgs()).filter((x) => x.kind === "handover_done");
    expect(h).toHaveLength(1);
    expect(h[0].params.warranty_end).toBeTruthy();
  });

  it("a survey visit booked or moved in the app tells the client (once per date and time)", async () => {
    const id = (await asAdmin((q) => q<{ id: string }>("insert into public.surveys (organization_id, client_id, mode, visit_date, visit_time) values ($1,$2,'rooms', current_date + 2, '10:00') returning id", [org, client]))).rows[0].id;
    await asAdmin((q) => q("update public.surveys set notes = 'x' where id = $1", [id]));
    expect((await msgs()).filter((x) => x.kind === "survey_booked")).toHaveLength(1);
    await asAdmin((q) => q("update public.surveys set visit_time = '13:00' where id = $1", [id]));
    expect((await msgs()).filter((x) => x.kind === "survey_booked")).toHaveLength(2);
  });

  it("a visit already due (owner, Dec 2026): today without a time or a time already past sends nothing; later today does", async () => {
    const before = (await msgs()).filter((x) => x.kind === "survey_booked").length;
    const riyadh = "(now() at time zone 'Asia/Riyadh')";
    // a time an hour ago, today (Riyadh) — the visit is recorded after the fact
    const past = (await asAdmin((q) => q<{ id: string }>(`insert into public.surveys (organization_id, client_id, mode, visit_date, visit_time) values ($1,$2,'rooms', (${riyadh} - interval '1 hour')::date, (${riyadh} - interval '1 hour')::time) returning id`, [org, client]))).rows[0].id;
    // today without a time
    await asAdmin((q) => q(`insert into public.surveys (organization_id, client_id, mode, visit_date) values ($1,$2,'rooms', ${riyadh}::date)`, [org, client]));
    expect((await msgs()).filter((x) => x.kind === "survey_booked")).toHaveLength(before);
    // moved to two hours ahead → the client is told
    await asAdmin((q) => q(`update public.surveys set visit_date = (${riyadh} + interval '2 hours')::date, visit_time = (${riyadh} + interval '2 hours')::time where id = $1`, [past]));
    expect((await msgs()).filter((x) => x.kind === "survey_booked")).toHaveLength(before + 1);
  });

  it("a visit moved before its message went out: the old time is never sent", async () => {
    const id = (await asAdmin((q) => q<{ id: string }>("insert into public.surveys (organization_id, client_id, mode, visit_date, visit_time) values ($1,$2,'rooms', current_date + 3, '10:00') returning id", [org, client]))).rows[0].id;
    await asAdmin((q) => q("update public.surveys set visit_time = '14:00' where id = $1", [id]));
    const rows = (await asAdmin((q) => q<{ dedupe_key: string; status: string; last_error: string | null }>("select dedupe_key, status, last_error from public.client_messages where dedupe_key like $1 order by created_at", [`survey:${id}:%`]))).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ status: "failed", last_error: "visit_moved" });
    expect(rows[1].status).toBe("queued");
    expect(rows[1].dedupe_key).toContain(":14:00:00:");
    // moved back to 10:00 (munira, Dec 2026): 14:00 is cancelled and 10:00 is queued again
    await asAdmin((q) => q("update public.surveys set visit_time = '10:00' where id = $1", [id]));
    const after = (await asAdmin((q) => q<{ dedupe_key: string; status: string; params: { time: string } }>("select dedupe_key, status, params from public.client_messages where dedupe_key like $1 order by created_at", [`survey:${id}:%`]))).rows;
    expect(after).toHaveLength(3);
    expect(after.filter((r) => r.status === "queued").map((r) => r.params.time)).toEqual(["10:00:00"]);
  });

  it("employees: salary paid and iqama expiring reach their own phone", async () => {
    const emp = (await asAdmin((q) => q<{ id: string }>("insert into public.employees (organization_id, full_name, phone, basic_salary, id_expiry) values ($1,'أحمد','966500006666',4000, current_date + 20) returning id", [org]))).rows[0].id;
    await as("service_role", (q) => q("select public.run_client_reminders()"));
    const d = (await msgs()).filter((x) => x.kind === "document_expiry");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ phone: "966500006666", params: { doc: "id" } });
    const run = (await asAdmin((q) => q<{ id: string }>("insert into public.payroll_runs (organization_id, month, status) values ($1, date_trunc('month', current_date)::date, 'approved') returning id", [org]))).rows[0].id;
    await asAdmin((q) => q("insert into public.payroll_lines (organization_id, run_id, employee_id, full_name, basic) values ($1,$2,$3,'أحمد',4000)", [org, run, emp]));
    await asAdmin((q) => q("update public.payroll_runs set status = 'paid', paid_on = current_date where id = $1", [run]));
    expect((await msgs()).filter((x) => x.kind === "salary_paid")).toHaveLength(1);
  });

  it("a quote / contract reminder only when its link went out from the company's number", async () => {
    await asAdmin((q) => q("update public.client_portal_links set wa_sent_at = null"));
    await as("service_role", (q) => q("select public.run_client_reminders()"));
    expect((await msgs()).filter((x) => x.kind === "quote_pending" || x.kind === "contract_pending")).toHaveLength(0);
  });

  it("a maintenance request from the client page → «received»", async () => {
    await asAdmin((q) => q("insert into public.maintenance_requests (organization_id, contract_id, body, source) values ($1,$2,'تشقق بسيط','client')", [org, contract]));
    expect((await msgs()).filter((x) => x.kind === "maintenance_received")).toHaveLength(1);
  });

  it("users can't read or write the queue; only the server runs the reminders", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("select count(*) from public.client_messages")), /permission denied/);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.client_messages (organization_id, phone, kind) values ($1,'966500000000','receipt')", [org])));
    await expectDenied(as({ userId: owner }, (q) => q("select public.run_client_reminders()")));
  });

  it("switched off again: nothing more is queued", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set whatsapp_auto = false where id = $1", [org]));
    const before = (await msgs()).length;
    await asAdmin((q) => q("insert into public.maintenance_requests (organization_id, contract_id, body, source) values ($1,$2,'طلب ثاني','client')", [org, contract]));
    expect((await msgs()).length).toBe(before);
  });
});
