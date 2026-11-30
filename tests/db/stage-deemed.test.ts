import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Owner, Nov 2026: a stage sent to the client is taken as received 24 hours after the notice
 * unless he confirmed it or wrote a note on it — then its payment is requested like a confirmation.
 * The final handover always needs his signature. Contracts the client accepted before the change
 * keep the 3 days their text said.
 */
let owner: string;
let org: string, contract: string;
let stages: { id: string; seq: number; is_final: boolean; payment_event: string | null }[] = [];
const year = new Date().getFullYear();
const TOKEN = "tok_" + "d".repeat(40);
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const num = () => `C-${year}-001`;

const send = (id: string) => as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100, sent_at = now() where id = $1", [id]));
const sentAgo = (id: string, hours: number) => asAdmin((q) => q(`update public.project_stages set sent_at = now() - interval '${hours} hours' where id = $1`, [id]));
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
  // accepted after the change (24 hours) whatever the test machine's clock says
  await asAdmin((q) => q("update public.contracts set accepted_at = '2026-12-15' where id = $1", [contract]));
  stages = (await asAdmin((q) => q<{ id: string; seq: number; is_final: boolean; payment_event: string | null }>("select id, seq, is_final, payment_event from public.project_stages where contract_id = $1 order by seq", [contract]))).rows;
});
afterAll(closePool);

describe("a stage is taken as received 24 hours after the notice", () => {
  it("staff can't backdate the notice: sending stamps the database clock", async () => {
    const boards = stages.find((s) => s.payment_event === "board_closing")!;
    await as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100, sent_at = '2020-01-01' where id = $1", [boards.id]));
    const r = await asAdmin((q) => q<{ fresh: boolean }>("select sent_at > now() - interval '1 minute' as fresh from public.project_stages where id = $1", [boards.id]));
    expect(r.rows[0].fresh).toBe(true);
    // sending again (after a note was answered) is a new notice, stamped now — never a past time
    await asAdmin((q) => q("update public.project_stages set sent_at = now() - interval '2 days' where id = $1", [boards.id]));
    await as({ userId: owner }, (q) => q("update public.project_stages set sent_at = '2020-01-01' where id = $1", [boards.id]));
    const again = await asAdmin((q) => q<{ fresh: boolean }>("select sent_at > now() - interval '1 minute' as fresh from public.project_stages where id = $1", [boards.id]));
    expect(again.rows[0].fresh).toBe(true);
  });

  it("before 24 hours nothing happens", async () => {
    const boards = stages.find((s) => s.payment_event === "board_closing")!;
    await sentAgo(boards.id, 23);
    expect(await run()).toBe(0);
    expect((await stage(boards.id)).status).toBe("awaiting_client");
  });

  it("only the server runs it", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("select public.auto_confirm_stages()")));
  });

  it("after 24 hours without a note: received, its payment requested, the team told it was automatic", async () => {
    const boards = stages.find((s) => s.payment_event === "board_closing")!;
    await sentAgo(boards.id, 25);
    expect(await run()).toBe(1);
    const s = await stage(boards.id);
    expect(s.status).toBe("confirmed");
    expect(s.confirmed_name).toBeNull();
    expect(s.confirmed_at).not.toBeNull();
    expect(await payment("board_closing")).toBe("requested");
    const n = await asAdmin((q) => q<{ params: { auto?: boolean } }>("select params from public.notifications where kind = 'stage_confirmed' and organization_id = $1", [org]));
    expect(n.rows[0].params.auto).toBe(true);
    expect(await run()).toBe(0);
  });

  it("a note from the client on the stage stops it", async () => {
    const s = stages.find((x) => !x.is_final && x.payment_event !== "board_closing")!;
    await send(s.id);
    await asAdmin((q) => q("insert into public.client_notes (organization_id, contract_id, stage_id, body) values ($1,$2,$3,'فيه شق بالزاوية')", [org, contract, s.id]));
    await sentAgo(s.id, 30);
    expect(await run()).toBe(0);
    expect((await stage(s.id)).status).toBe("awaiting_client");
  });

  it("the final handover is never automatic", async () => {
    const fin = stages.find((s) => s.is_final)!;
    await send(fin.id);
    await sentAgo(fin.id, 100);
    expect(await run()).toBe(0);
    expect((await stage(fin.id)).status).toBe("awaiting_client");
    expect(await payment("handover")).toBe("pending");
  });

  it("a contract accepted before the change keeps its 3 days", async () => {
    await asAdmin((q) => q("update public.contracts set accepted_at = '2026-11-01' where id = $1", [contract]));
    // another ordinary stage than the one with the note
    const s = stages.filter((x) => !x.is_final && x.payment_event !== "board_closing")[1];
    await send(s.id);
    await sentAgo(s.id, 50);
    expect(await run()).toBe(0);
    await sentAgo(s.id, 73);
    expect(await run()).toBe(1);
    expect((await stage(s.id)).status).toBe("confirmed");
  });
});
