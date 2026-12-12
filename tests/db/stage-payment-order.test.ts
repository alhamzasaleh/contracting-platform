import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";

/**
 * Owner, Dec 2026: «ما اقدر اغلق مرحله ويوجد مرحله سابقه لم تغلق، او دفعه الثالثه قبل ماتدفع الي قبلها».
 * A stage goes to the client only once every earlier stage was sent to him (or confirmed);
 * a schedule payment is recorded / requested by hand only once every earlier one is paid / asked for.
 */
let owner: string;
let org: string, contract: string;
const pay: string[] = [];
let stages: { id: string; seq: number }[] = [];
const year = new Date().getFullYear();
const TOKEN = "tok_" + "o".repeat(40);
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500006101");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("select public.seed_starter_catalogue($1)", [org]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name, id_number) values ($1,'966500007779','عبدالله','1000000008') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'sent') returning id", [org, quote, client])).rows[0].id;
    for (const [seq, pct, ev] of [[1, 30, "signing"], [2, 30, "custom"], [3, 40, "custom"]] as const) {
      pay.push((await q<{ id: string }>("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,$3,'دفعة',$4,$5,$6) returning id", [org, contract, seq, pct, pct * 10, ev])).rows[0].id);
    }
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')", [org, contract, hash(TOKEN)]);
  });
  await as("service_role", (q) => q("select public.portal_accept($1,$2,'عبدالله',null,'1.1.1.1','x')", [`C-${year}-001`, TOKEN]));
  stages = (await asAdmin((q) => q<{ id: string; seq: number }>("select id, seq from public.project_stages where contract_id = $1 order by seq", [contract]))).rows;
});
afterAll(closePool);

const send = (id: string) => as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100 where id = $1", [id]));
const record = (id: string, amount: number) => as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, $2, 'cash', '')", [id, amount]));
const requestable = () =>
  as({ userId: owner }, async (q) => (await q<{ payment_id: string }>("select payment_id from public.requestable_payments($1, $2)", [org, contract])).rows.map((r) => r.payment_id));

describe("stages are handed over in order", () => {
  it("the second stage can't go to the client while the first is still with us", async () => {
    expect(stages.length).toBeGreaterThanOrEqual(3);
    // work on a later stage is fine — only the handover waits
    await as({ userId: owner }, (q) => q("update public.project_stages set status = 'in_progress', progress = 100 where id = $1", [stages[1].id]));
    await expect(send(stages[1].id)).rejects.toThrow(/earlier stage open/);
  });

  it("once the first was sent (not yet confirmed) the second can go", async () => {
    await send(stages[0].id);
    await send(stages[1].id);
    const rows = (await asAdmin((q) => q<{ status: string }>("select status from public.project_stages where id = any($1) order by seq", [[stages[0].id, stages[1].id]]))).rows;
    expect(rows.map((r) => r.status)).toEqual(["awaiting_client", "awaiting_client"]);
  });

  it("the final handover waits for every stage before it", async () => {
    const last = stages[stages.length - 1];
    await expect(send(last.id)).rejects.toThrow(/earlier stage open/);
  });
});

describe("payments are recorded and asked for in order", () => {
  it("the third payment can't be recorded while the first is unpaid", async () => {
    await expect(record(pay[2], 400)).rejects.toThrow(/earlier payment unpaid/);
    await expect(record(pay[1], 300)).rejects.toThrow(/earlier payment unpaid/);
  });

  it("part of the first isn't enough; paid in full the second opens", async () => {
    await record(pay[0], 100);
    await expect(record(pay[1], 300)).rejects.toThrow(/earlier payment unpaid/);
    await record(pay[0], 200);
  });

  it("the third can't be asked for by hand while the second hasn't been", async () => {
    const before = await requestable();
    expect(before).not.toContain(pay[2]);
    await expect(as({ userId: owner }, (q) => q("select public.request_contract_payment($1)", [pay[2]]))).rejects.toThrow(/earlier payment not requested/);
    expect(before).toContain(pay[1]);
  });

  it("the next one may be paid early once the one before is paid; the third still waits", async () => {
    await record(pay[1], 50);
    await expect(record(pay[2], 400)).rejects.toThrow(/earlier payment unpaid/);
    // asked for (in part paid) → the third may now be asked for
    expect(await requestable()).toContain(pay[2]);
  });
});
