import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Owner, Nov 2026: a stage sent to the client is taken as received two working days after the
 * notice (the company's working days — owner: «يومين عمل أكثر احترافية») unless he
 * confirmed it or wrote a note on it — then its payment is requested like a confirmation. The
 * deadline is fixed when the stage is sent (no hourly checks); the receipt is dated at the deadline.
 * The final handover always needs his signature. Contracts accepted before the change keep 3 days.
 */
let owner: string;
let org: string, contract: string;
let stages: { id: string; seq: number; is_final: boolean; payment_event: string | null }[] = [];
const year = new Date().getFullYear();
const TOKEN = "tok_" + "d".repeat(40);
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const num = () => `C-${year}-001`;

// stages are received in order (batch 10 review): every earlier stage is taken as received first
const receiveEarlier = (seq: number) => asAdmin(async (q) => {
  await q("set local session_replication_role = replica");
  await q("update public.project_stages set status = 'confirmed', progress = 100, confirmed_at = coalesce(confirmed_at, now()) where contract_id = $1 and seq < $2 and status <> 'confirmed'", [contract, seq]);
});
// the shared contract's stages are reused across tests: the stage sent is first put back under way
const send = async (id: string) => {
  await asAdmin(async (q) => {
    await q("set local session_replication_role = replica");
    await q("update public.project_stages set status = 'in_progress', confirmed_at = null, confirmed_name = null, sent_at = null, deemed_at = null where id = $1", [id]);
  });
  await receiveEarlier(stages.find((s) => s.id === id)!.seq);
  return sendNow(id);
};
const sendNow = (id: string) => as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100, sent_at = now() where id = $1", [id]));
const sentAgo = (id: string, hours: number) => asAdmin((q) => q(`update public.project_stages set sent_at = now() - interval '${hours} hours' where id = $1`, [id]));
// the change's moment, fixed for the tests (production: the deploy time)
const setCutoff = (at: string) => asAdmin((q) => q(`create or replace function private.stage_ack_cutoff() returns timestamptz language sql immutable set search_path = '' as $f$ select '${at}'::timestamptz $f$`));
const run = () => as("service_role", async (q) => (await q<{ n: number }>("select public.auto_confirm_stages() as n")).rows[0].n);
const stage = (id: string) => asAdmin(async (q) => (await q<{ status: string; confirmed_name: string | null; confirmed_at: string | null }>("select status, confirmed_name, confirmed_at from public.project_stages where id = $1", [id])).rows[0]);
const payment = (event: string) => asAdmin(async (q) => (await q<{ status: string }>("select status from public.contract_payments where contract_id = $1 and due_event = $2", [contract, event])).rows[0].status);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500004001");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("select public.seed_starter_catalogue($1)", [org]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name, id_number) values ($1,'966500008877','عميل','1000000008') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'توقيع',40,400,'signing'),($1,$2,2,'مواد',20,200,'material_supply'),($1,$2,3,'الألواح',20,200,'board_closing'),($1,$2,4,'التسليم',20,200,'handover')", [org, contract]);
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')", [org, contract, hash(TOKEN)]);
  });
  await as("service_role", (q) => q("select public.portal_accept($1,$2,'محمد',null,'1.1.1.1','x')", [num(), TOKEN]));
  // accepted after the change (two working days) whatever the test machine's clock says
  await setCutoff("2026-06-01T00:00:00Z");
  await asAdmin((q) => q("update public.contracts set accepted_at = '2026-12-15' where id = $1", [contract]));
  stages = (await asAdmin((q) => q<{ id: string; seq: number; is_final: boolean; payment_event: string | null }>("select id, seq, is_final, payment_event from public.project_stages where contract_id = $1 order by seq", [contract]))).rows;
});
afterAll(closePool);

describe("the deadline: two working days after the notice, at the same hour (Riyadh)", () => {
  const deadline = (sent: string, accepted = "2026-12-15T00:00:00Z") =>
    asAdmin(async (q) => (await q<{ d: string }>("select to_char(private.stage_deadline($1, $2::timestamptz, $3::timestamptz) at time zone 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI') as d", [org, sent, accepted])).rows[0].d);
  it("skips the company's day off (Friday by default)", async () => {
    expect(await deadline("2026-12-06T10:00:00+03:00")).toBe("2026-12-08 10:00"); // Sunday → Tuesday
    expect(await deadline("2026-12-03T15:00:00+03:00")).toBe("2026-12-06 15:00"); // Thursday → Sunday
    expect(await deadline("2026-12-04T15:00:00+03:00")).toBe("2026-12-06 15:00"); // sent on Friday → Sunday
  });
  it("follows the company's working days", async () => {
    await asAdmin((q) => q("update public.booking_settings set work_days = '{0,1,2,3,4}' where organization_id = $1", [org]));
    expect(await deadline("2026-12-03T15:00:00+03:00")).toBe("2026-12-07 15:00"); // Thursday → Monday (Fri + Sat off)
    await asAdmin((q) => q("update public.booking_settings set work_days = '{6,0,1,2,3,4}' where organization_id = $1", [org]));
  });
  it("contracts accepted before the change keep 72 hours", async () => {
    expect(await deadline("2026-12-03T15:00:00+03:00", "2026-05-01T00:00:00Z")).toBe("2026-12-06 15:00");
    expect(await deadline("2026-12-06T10:00:00+03:00", "2026-05-01T00:00:00Z")).toBe("2026-12-09 10:00");
  });
});

describe("a stage is taken as received two working days after the notice", () => {
  it("staff can't backdate the notice: sending stamps the database clock", async () => {
    const boards = stages.find((s) => s.payment_event === "board_closing")!;
    await receiveEarlier(boards.seq);
    await as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100, sent_at = '2020-01-01' where id = $1", [boards.id]));
    const r = await asAdmin((q) => q<{ fresh: boolean }>("select sent_at > now() - interval '1 minute' as fresh from public.project_stages where id = $1", [boards.id]));
    expect(r.rows[0].fresh).toBe(true);
    // sending again (after a note was answered) is a new notice, stamped now — never a past time
    await asAdmin((q) => q("update public.project_stages set sent_at = now() - interval '2 days' where id = $1", [boards.id]));
    await as({ userId: owner }, (q) => q("update public.project_stages set sent_at = '2020-01-01' where id = $1", [boards.id]));
    const again = await asAdmin((q) => q<{ fresh: boolean }>("select sent_at > now() - interval '1 minute' as fresh from public.project_stages where id = $1", [boards.id]));
    expect(again.rows[0].fresh).toBe(true);
  });

  it("before the deadline nothing happens", async () => {
    const boards = stages.find((s) => s.payment_event === "board_closing")!;
    await sentAgo(boards.id, 1);
    expect(await run()).toBe(0);
    expect((await stage(boards.id)).status).toBe("awaiting_client");
  });

  it("only the server runs it", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("select public.auto_confirm_stages()")));
  });

  it("after the deadline without a note: received, its payment requested, the team told it was automatic", async () => {
    const boards = stages.find((s) => s.payment_event === "board_closing")!;
    await sentAgo(boards.id, 96);
    expect(await run()).toBe(1);
    const s = await stage(boards.id);
    expect(s.status).toBe("confirmed");
    // dated at the deadline, not when it was noticed
    const r = await asAdmin((q) => q<{ at_deadline: boolean }>("select confirmed_at = private.stage_deadline(organization_id, sent_at, '2026-12-15') as at_deadline from public.project_stages where id = $1", [boards.id]));
    expect(r.rows[0].at_deadline).toBe(true);
    expect(s.confirmed_name).toBeNull();
    expect(s.confirmed_at).not.toBeNull();
    expect(await payment("board_closing")).toBe("requested");
    const n = await asAdmin((q) => q<{ params: { auto?: boolean; payment?: boolean } }>("select params from public.notifications where kind = 'stage_confirmed' and organization_id = $1", [org]));
    expect(n.rows[0].params).toMatchObject({ auto: true, payment: true });
    expect(await run()).toBe(0);
  });

  it("a note from the client on the stage stops it", async () => {
    const s = stages.find((x) => !x.is_final && x.payment_event !== "board_closing")!;
    await send(s.id);
    await sentAgo(s.id, 96);
    // written within the period (after the notice, before the deadline)
    await asAdmin((q) => q("insert into public.client_notes (organization_id, contract_id, stage_id, body, created_at) values ($1,$2,$3,'فيه شق بالزاوية', now() - interval '90 hours')", [org, contract, s.id]));
    expect(await run()).toBe(0);
    expect((await stage(s.id)).status).toBe("awaiting_client");
  });

  it("a general note after the notice stops it too; an unresolved note on the stage survives sending again", async () => {
    const s = stages.filter((x) => !x.is_final && x.payment_event !== "board_closing")[1];
    await send(s.id);
    await sentAgo(s.id, 96);
    await asAdmin((q) => q("insert into public.client_notes (organization_id, contract_id, stage_id, body, created_at) values ($1,$2,null,'الدهان فيه بقع', now() - interval '90 hours')", [org, contract]));
    expect(await run()).toBe(0);
    // the general note goes; an older note on this stage, still open, keeps it waiting
    await asAdmin((q) => q("delete from public.client_notes where stage_id is null and contract_id = $1", [contract]));
    const note = (await asAdmin((q) => q<{ id: string }>("insert into public.client_notes (organization_id, contract_id, stage_id, body, created_at) values ($1,$2,$3,'زاوية مكسورة', now() - interval '120 hours') returning id", [org, contract, s.id]))).rows[0].id;
    expect(await run()).toBe(0);
    await asAdmin((q) => q("update public.client_notes set status = 'resolved' where id = $1", [note]));
    expect(await run()).toBe(1);
    // no payment on this stage: the team isn't told one was requested
    const n = await asAdmin((q) => q<{ params: { payment?: boolean } }>("select params from public.notifications where kind = 'stage_confirmed' and dedupe_key = $1", [`stage:${s.id}`]));
    expect(n.rows[0].params.payment).toBe(false);
  });

  it("stages already waiting when the change lands count their period from it", async () => {
    const s = stages.filter((x) => !x.is_final && x.payment_event !== "board_closing")[2];
    await setCutoff(new Date(Date.now() - 10 * 3_600_000).toISOString());
    await send(s.id);
    await sentAgo(s.id, 96);
    expect(await run()).toBe(0);
    // the deadline is fixed when the stage is sent: recomputed only when it is sent again
    await setCutoff(new Date(Date.now() - 100 * 3_600_000).toISOString());
    expect(await run()).toBe(0);
    await sentAgo(s.id, 200);
    expect(await run()).toBe(1);
    await setCutoff("2026-06-01T00:00:00Z");
  });

  it("a note written after the deadline came too late: it doesn't stop the receipt", async () => {
    // a stage of its own (the others are used above)
    const s = (await asAdmin((q) => q<{ id: string }>("insert into public.project_stages (organization_id, contract_id, seq, name, status) values ($1,$2,40,'مرحلة إضافية','in_progress') returning id", [org, contract]))).rows[0];
    await receiveEarlier(40);
    await sendNow(s.id);
    await sentAgo(s.id, 200);
    await asAdmin((q) => q("insert into public.client_notes (organization_id, contract_id, stage_id, body, created_at) values ($1,$2,$3,'متأخرة', now() - interval '1 hour')", [org, contract, s.id]));
    expect(await run()).toBe(1);
    expect((await stage(s.id)).status).toBe("confirmed");
  });

  it("the final handover is never automatic", async () => {
    const fin = stages.find((s) => s.is_final)!;
    await send(fin.id);
    await sentAgo(fin.id, 300);
    expect(await run()).toBe(0);
    expect((await stage(fin.id)).status).toBe("awaiting_client");
    expect(await payment("handover")).toBe("pending");
  });

  it("a contract accepted before the change keeps its 3 days", async () => {
    await asAdmin((q) => q("update public.contracts set accepted_at = '2026-05-01' where id = $1", [contract]));
    // the stage with the note: once answered and sent again, its own period runs
    const s = stages.filter((x) => !x.is_final && x.payment_event !== "board_closing")[0];
    await asAdmin((q) => q("update public.client_notes set status = 'resolved', created_at = now() - interval '100 hours' where stage_id = $1", [s.id]));
    await send(s.id);
    await sentAgo(s.id, 50);
    expect(await run()).toBe(0);
    await sentAgo(s.id, 73);
    expect(await run()).toBe(1);
    expect((await stage(s.id)).status).toBe("confirmed");
  });
});
