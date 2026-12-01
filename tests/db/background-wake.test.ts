import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Push / WhatsApp waited for the daily job (owner, Nov 2026: «the notifications show inside the app,
 * never on the phone»). Notifications are made only by the database, from many paths (client page,
 * quotes, approvals, daily reminders…), so the database itself wakes the sender: one HTTPS call per
 * transaction that queued something (pg_net → /api/background, Bearer = a secret only the server reads).
 * The test shim stands in for pg_net (net._test_calls).
 */
let owner: string, org: string, client: string;
const calls = () => asAdmin((q) => q<{ url: string; headers: Record<string, string> }>("select url, headers from net._test_calls order by id")).then((r) => r.rows);
const clearCalls = () => asAdmin((q) => q("truncate net._test_calls"));

async function queuePush(times = 1) {
  await asAdmin(async (q) => {
    for (let i = 0; i < times; i++) {
      const n = (await q<{ id: string }>("insert into public.notifications (organization_id, user_id, kind, params, link) values ($1,$2,'approval','{}','/') returning id", [org, owner])).rows[0].id;
      await q("insert into public.notification_deliveries (notification_id, organization_id, channel, user_id) values ($1,$2,'push',$3)", [n, org, owner]);
    }
  });
}

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009401");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  client = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'أبو فهد','966511119401') returning id", [org])).rows[0].id);
});
afterAll(closePool);

describe("the database wakes the sender", () => {
  it("does nothing until the server told it where it lives", async () => {
    await clearCalls();
    await queuePush();
    expect(await calls()).toEqual([]);
  });

  it("only the server can set the address and read the secret", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("select public.background_hook_config('https://lastcoat.sa')")));
    await expectDenied(as("anon", (q) => q("select public.background_hook_config('https://lastcoat.sa')")));
    const secret = await as("service_role", (q) => q<{ s: string }>("select public.background_hook_config('https://lastcoat.sa') as s")).then((r) => r.rows[0].s);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    // same secret every time (the route compares with it)
    const again = await as("service_role", (q) => q<{ s: string }>("select public.background_hook_config(null) as s")).then((r) => r.rows[0].s);
    expect(again).toBe(secret);
  });

  it("refuses an address that isn't a plain https origin", async () => {
    for (const bad of ["http://lastcoat.sa", "https://lastcoat.sa/x", "javascript:alert(1)", "https://a b"]) {
      await expectDenied(as("service_role", (q) => q("select public.background_hook_config($1)", [bad])));
    }
  });

  it("one call per transaction, to /api/background with the secret", async () => {
    const secret = await as("service_role", (q) => q<{ s: string }>("select public.background_hook_config('https://lastcoat.sa') as s")).then((r) => r.rows[0].s);
    await clearCalls();
    await queuePush(3);
    const c = await calls();
    expect(c).toHaveLength(1);
    expect(c[0].url).toBe("https://lastcoat.sa/api/background");
    expect(c[0].headers.Authorization).toBe(`Bearer ${secret}`);
    await queuePush(1);
    expect(await calls()).toHaveLength(2);
  });

  it("messages to clients wake it too", async () => {
    await clearCalls();
    await asAdmin(async (q) => {
      const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
      const contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,5,1000,'draft') returning id", [org, quote, client])).rows[0].id;
      await q("insert into public.client_messages (organization_id, contract_id, phone, kind) values ($1,$2,'966511119401','receipt')", [org, contract]);
    });
    expect(await calls()).toHaveLength(1);
  });

  it("a failing call never undoes the notification", async () => {
    await asAdmin((q) => q("create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language plpgsql as $$ begin raise exception 'network down'; end $$"));
    try {
      const before = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.notification_deliveries")).then((r) => r.rows[0].n);
      await queuePush();
      const after = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.notification_deliveries")).then((r) => r.rows[0].n);
      expect(after).toBe(before + 1);
    } finally {
      await asAdmin((q) =>
        q("create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language sql as $$ insert into net._test_calls (url, headers, body) values (url, headers, body) returning id $$"),
      );
    }
  });

  it("the sender's own updates (sent / failed) don't wake it again", async () => {
    await clearCalls();
    await asAdmin((q) => q("update public.notification_deliveries set status = 'sent', sent_at = now() where status = 'queued'"));
    expect(await calls()).toEqual([]);
  });
});

describe("each sender reserves what it sends (no double push / WhatsApp)", () => {
  const claim = (fn: string, args: unknown[]) =>
    as("service_role", (q) => q<{ id: string }>(`select id from public.${fn}`, args)).then((r) => r.rows.map((x) => x.id));

  it("two senders at once never get the same row", async () => {
    await asAdmin((q) => q("update public.notification_deliveries set status = 'sent' where status = 'queued'"));
    await queuePush(6);
    // two transactions open at the same moment: the second skips what the first locked
    const pool = (await import("./db")).getPool();
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      await a.query("begin; set local role service_role");
      await b.query("begin; set local role service_role");
      const ra = (await a.query<{ id: string }>("select id from public.claim_deliveries('push', 4)")).rows.map((r) => r.id);
      const rb = (await b.query<{ id: string }>("select id from public.claim_deliveries('push', 4)")).rows.map((r) => r.id);
      await a.query("commit");
      await b.query("commit");
      expect(ra).toHaveLength(4);
      expect(rb).toHaveLength(2);
      expect(ra.filter((id) => rb.includes(id))).toEqual([]);
    } finally {
      a.release();
      b.release();
    }
    // reserved rows aren't handed out again while the reservation lasts
    expect(await claim("claim_deliveries('push', 10)", [])).toEqual([]);
  });

  it("a reservation left behind (sender stopped) is handed out again after it expires", async () => {
    await asAdmin((q) => q("update public.notification_deliveries set claimed_until = now() - interval '1 second' where status = 'queued'"));
    expect(await claim("claim_deliveries('push', 10)", [])).toHaveLength(6);
  });

  it("sent, failed and worn-out rows are never handed out; WhatsApp and push stay apart", async () => {
    await asAdmin((q) => q("update public.notification_deliveries set status = 'sent' where status = 'queued'"));
    await queuePush(2);
    await asAdmin((q) => q("update public.notification_deliveries set attempts = 5 where id = (select id from public.notification_deliveries where status = 'queued' order by created_at desc limit 1)"));
    expect(await claim("claim_deliveries('whatsapp', 10)", [])).toEqual([]);
    expect(await claim("claim_deliveries('push', 10)", [])).toHaveLength(1);
  });

  it("client messages are reserved the same way", async () => {
    // automatic messages switched on, and the night pause out of the way (the test may run at any hour)
    await asAdmin((q) => q("update public.organizations set whatsapp_auto = true"));
    await asAdmin((q) => q("create or replace function private.wa_send_window() returns boolean language sql stable set search_path = '' as $f$ select true $f$"));
    await asAdmin((q) => q("update public.client_messages set claimed_until = null"));
    const first = await claim("claim_client_messages(10)", []);
    expect(first.length).toBeGreaterThan(0);
    expect(await claim("claim_client_messages(10)", [])).toEqual([]);
  });

  it("switched off, or older than 3 days: nothing is reserved for sending", async () => {
    await asAdmin((q) => q("update public.client_messages set claimed_until = null, status = 'queued', attempts = 0"));
    await asAdmin((q) => q("update public.organizations set whatsapp_auto = false"));
    expect(await claim("claim_client_messages(10)", [])).toEqual([]);
    await asAdmin((q) => q("update public.organizations set whatsapp_auto = true"));
    await asAdmin((q) => q("update public.client_messages set created_at = now() - interval '4 days'"));
    expect(await claim("claim_client_messages(10)", [])).toEqual([]);
  });

  it("only the server can reserve", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("select * from public.claim_deliveries('push', 1)")));
    await expectDenied(as({ userId: owner }, (q) => q("select * from public.claim_client_messages(1)")));
  });
});

describe("from the real path every notification takes", () => {
  it("private.notify with a device on file queues one push and wakes the sender once", async () => {
    await as({ userId: owner }, (q) =>
      q("insert into public.push_subscriptions (organization_id, user_id, endpoint, p256dh, auth) values ($1,$2,$3,$4,$5)", [org, owner, "https://fcm.googleapis.com/fcm/send/wake1", "B" + "x".repeat(86), "y".repeat(22)]),
    );
    await asAdmin((q) => q("update public.notification_deliveries set status = 'sent' where status = 'queued'"));
    await clearCalls();
    await asAdmin((q) => q("select private.notify($1, 'approvals.decide', 'approval', '{}'::jsonb, '/')", [org]));
    const queued = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.notification_deliveries where status = 'queued' and channel = 'push' and user_id = $1", [owner])).then((r) => r.rows[0].n);
    expect(queued).toBe(1);
    expect(await calls()).toHaveLength(1);
  });
});
