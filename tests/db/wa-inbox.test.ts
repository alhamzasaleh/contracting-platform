import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Owner, Dec 2026: clients reply to the company's WhatsApp number → the conversation shows in the
 * system (inbox.manage), linked to the client, with what we sent; replies only inside WhatsApp's
 * 24-hour window.
 */
let owner: string, viewer: string;
let org: string, client: string;
const PHONE_ID = "1508515459001827";
const inbound = (wa: string, from = "966500007777", body: string | null = "السلام عليكم", at = "now() - interval '5 seconds'", kind = "text", media: string | null = null) =>
  as("service_role", async (q) =>
    (await q<{ r: { id: string; thread: string } | null }>(`select public.wa_inbound($1,$2,'أبو محمد',$3,$5,$4,$6::jsonb,null,${at}) as r`, [PHONE_ID, from, wa, body, kind, media])).rows[0].r);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500006001");
  viewer = await createUser("966500006002");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'supervisor')", [org, viewer]);
    // saved in the older «9660…» form: still his
    client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name) values ($1,'9660500007777','عبدالله') returning id", [org])).rows[0].id;
  });
  await asAdmin((q) => q("update public.organizations set wa_phone_number_id = $1 where id = $2", [PHONE_ID, org]));
});
afterAll(closePool);

describe("WhatsApp inbox", () => {
  it("a message to a number that isn't ours is ignored", async () => {
    const r = await as("service_role", async (q) => (await q("select public.wa_inbound('999','966500007777',null,'w0','text','x',null,null,now()) as r")).rows[0].r);
    expect(r).toBeNull();
  });

  it("a client's message opens his conversation, linked to him, unread, with one bell notice per unread run", async () => {
    const r = await inbound("w1");
    expect(r?.thread).toBeTruthy();
    await inbound("w2", undefined, "متى تجون؟");
    expect(await inbound("w2")).toBeNull(); // Meta repeated it
    const t = (await asAdmin((q) => q<{ client_id: string; unread: number; profile_name: string; last_preview: string; last_direction: string }>("select * from public.wa_threads where organization_id = $1", [org]))).rows;
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ client_id: client, unread: 2, profile_name: "أبو محمد", last_preview: "متى تجون؟", last_direction: "in" });
    const n = (await asAdmin((q) => q<{ user_id: string; params: { name: string }; link: string }>("select user_id, params, link from public.notifications where kind = 'wa_message'"))).rows;
    // the owner only (supervisor has no inbox.manage), once
    expect(n).toEqual([{ user_id: owner, params: expect.objectContaining({ name: "عبدالله" }), link: `/inbox?t=${r!.thread}` }]);
  });

  it("only inbox.manage reads it; nobody writes it directly", async () => {
    const seen = (u: string) => as({ userId: u }, async (q) => (await q("select id from public.wa_messages")).rows.length);
    expect(await seen(owner)).toBe(2);
    expect(await seen(viewer)).toBe(0);
    await expectDenied(as({ userId: owner }, (q) => q("update public.wa_threads set unread = 0")));
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.wa_messages (organization_id, thread_id, direction, kind, body) select organization_id, id, 'out', 'text', 'x' from public.wa_threads")));
    const thread = (await asAdmin((q) => q<{ id: string }>("select id from public.wa_threads where organization_id = $1", [org]))).rows[0].id;
    await expectDenied(as({ userId: viewer }, (q) => q("select public.wa_reply_target($1)", [thread])));
    await expectDenied(as({ userId: viewer }, (q) => q("select public.wa_mark_read($1)", [thread])));
    await expectDenied(as({ userId: owner }, (q) => q("select public.wa_inbound($1,'966500001111',null,'x','text','x',null,null,now())", [PHONE_ID])));
  });

  it("opening it marks it read and returns his last message for the read receipt", async () => {
    const thread = (await asAdmin((q) => q<{ id: string }>("select id from public.wa_threads where organization_id = $1", [org]))).rows[0].id;
    const last = await as({ userId: owner }, async (q) => (await q<{ r: string }>("select public.wa_mark_read($1) as r", [thread])).rows[0].r);
    expect(last).toBe("w2");
    const after = (await asAdmin((q) => q<{ unread: number }>("select unread from public.wa_threads where id = $1", [thread]))).rows[0];
    expect(after.unread).toBe(0);
    const n = (await asAdmin((q) => q<{ read_at: string | null }>("select read_at from public.notifications where kind = 'wa_message'"))).rows;
    expect(n.every((x) => x.read_at)).toBe(true);
    // a new run → a new notice
    await inbound("w3");
    expect((await asAdmin((q) => q("select 1 from public.notifications where kind = 'wa_message'"))).rows).toHaveLength(2);
  });

  it("replies only inside the 24-hour window", async () => {
    const thread = (await asAdmin((q) => q<{ id: string }>("select id from public.wa_threads where organization_id = $1", [org]))).rows[0].id;
    const target = await as({ userId: owner }, async (q) => (await q<{ r: { phone: string; open: boolean } }>("select public.wa_reply_target($1) as r", [thread])).rows[0].r);
    expect(target).toMatchObject({ phone: "966500007777", open: true });
    // users can't record a reply themselves (only the server, after Meta accepted it)
    await expectDenied(as({ userId: owner }, (q) => q("select public.wa_record_reply($1,$2,'مزوّر','fake1')", [thread, owner])));
    await expectDenied(as("service_role", (q) => q("select public.wa_record_reply($1,$2,'x','fake2')", [thread, viewer])));
    await as("service_role", (q) => q("select public.wa_record_reply($1,$2,'نجيك بكرة الساعة 10','out1')", [thread, owner]));
    const m = (await asAdmin((q) => q<{ created_by: string; direction: string }>("select created_by, direction from public.wa_messages where wa_id = 'out1'"))).rows[0];
    expect(m).toEqual({ created_by: owner, direction: "out" });
    expect((await asAdmin((q) => q<{ unread: number; last_direction: string }>("select unread, last_direction from public.wa_threads where id = $1", [thread]))).rows[0]).toEqual({ unread: 0, last_direction: "out" });

    await asAdmin((q) => q("update public.wa_threads set last_in_at = now() - interval '25 hours' where id = $1", [thread]));
    const closed = await as({ userId: owner }, async (q) => (await q<{ r: { open: boolean } }>("select public.wa_reply_target($1) as r", [thread])).rows[0].r);
    expect(closed.open).toBe(false);

  });

  it("delivery states move forward only; what the system sent shows in the conversation", async () => {
    const st = () => asAdmin(async (q) => (await q<{ status: string }>("select status from public.wa_messages where wa_id = 'out1'")).rows[0].status);
    await as("service_role", (q) => q("select public.wa_status($1,'out1','read',null,null,now())", [PHONE_ID]));
    await as("service_role", (q) => q("select public.wa_status($1,'out1','delivered',null,null,now())", [PHONE_ID]));
    expect(await st()).toBe("read");

    // Meta's «delivered» can arrive before the sender kept the message: it is applied once kept
    await as("service_role", (q) => q("select public.wa_status($1,'auto1','delivered',null,null,now())", [PHONE_ID]));
    await as("service_role", (q) => q("select public.wa_record_out($1,'966500008888','auto1','عزيزنا سعد، تم استلام دفعتك','lcp_receipt',null)", [org]));
    expect((await asAdmin((q) => q<{ status: string }>("select status from public.wa_messages where wa_id = 'auto1'"))).rows[0].status).toBe("delivered");
    // failed is final: a late «sent» doesn't bring it back
    await as("service_role", (q) => q("select public.wa_status($1,'auto1','failed','131026 x',null,now())", [PHONE_ID]));
    await as("service_role", (q) => q("select public.wa_status($1,'auto1','sent',null,null,now())", [PHONE_ID]));
    expect((await asAdmin((q) => q<{ status: string }>("select status from public.wa_messages where wa_id = 'auto1'"))).rows[0].status).toBe("failed");
    const t = (await asAdmin((q) => q<{ client_id: string | null; unread: number; last_direction: string }>("select client_id, unread, last_direction from public.wa_threads where phone = '966500008888'"))).rows[0];
    expect(t).toEqual({ client_id: null, unread: 0, last_direction: "out" });
    await expectDenied(as({ userId: owner }, (q) => q("select public.wa_record_out($1,'966500008888','a2','x','lcp_receipt',null)", [org])));
  });

  it("a client added after the number wrote is linked to the conversation at once", async () => {
    const c2 = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.clients (organization_id, phone, name) values ($1,'966500008888','سعد') returning id", [org])).rows[0].id);
    expect((await asAdmin((q) => q<{ client_id: string }>("select client_id from public.wa_threads where phone = '966500008888'"))).rows[0].client_id).toBe(c2);
  });

  it("a first message dated by Meta (a moment ago) is the conversation's preview; a photo without text has no placeholder", async () => {
    await inbound("p1", "966511110000", null, "now() - interval '30 seconds'", "image", JSON.stringify({ id: "media1", mime: "image/jpeg" }));
    const t = (await asAdmin((q) => q<{ last_preview: string | null; last_kind: string; last_direction: string }>("select last_preview, last_kind, last_direction from public.wa_threads where phone = '966511110000'"))).rows[0];
    expect(t).toEqual({ last_preview: null, last_kind: "image", last_direction: "in" });
    const n = (await asAdmin((q) => q<{ params: Record<string, unknown> }>("select params from public.notifications where kind = 'wa_message' order by created_at desc limit 1"))).rows[0];
    expect(n.params).toEqual({ name: "أبو محمد", kind: "image" });
  });

  it("files still to copy are reserved for one sender, retried later, never after 5 tries", async () => {
    const claim = () => as("service_role", async (q) => (await q<{ id: string }>("select id from public.wa_claim_media(10)")).rows);
    expect(await claim()).toHaveLength(1);
    expect(await claim()).toHaveLength(0); // the retry waits
    await asAdmin((q) => q("update public.wa_messages set media_tries = 5 where media_id = 'media1'"));
    await asAdmin((q) => q("update public.wa_messages set sent_at = now() - interval '10 days' where media_id = 'media1'"));
    expect(await claim()).toHaveLength(0);
    await expectDenied(as({ userId: owner }, (q) => q("select public.wa_claim_media(10)")));
  });

  it("an automatic message about a project is hidden from a member who can't see that project", async () => {
    const helper = await createUser("966500006003");
    await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, project_scope, permission_overrides) values ($1,$2,'viewer','assigned','{\"grant\":[\"inbox.manage\"],\"deny\":[]}')", [org, helper]));
    const quote = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id);
    const contract = (await asAdmin((q) => q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'draft') returning id", [org, quote, client]))).rows[0].id;
    await as("service_role", (q) => q("select public.wa_record_out($1,'966500007777','pay1','دفعة 400 ر.س','lcp_payment_due',$2)", [org, contract]));
    const see = (u: string) => as({ userId: u }, async (q) => (await q<{ wa_id: string }>("select wa_id from public.wa_messages where wa_id = 'pay1'")).rows.length);
    expect(await see(owner)).toBe(1);
    expect(await see(helper)).toBe(0);
  });

  it("deleting the client deletes his conversation", async () => {
    const c3 = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.clients (organization_id, phone, name) values ($1,'966522220000','خالد') returning id", [org])).rows[0].id);
    await inbound("d1", "966522220000", "مرحبا");
    await as({ userId: owner }, (q) => q("select public.delete_client($1)", [c3]));
    expect((await asAdmin((q) => q("select 1 from public.wa_threads where phone = '966522220000'"))).rows).toHaveLength(0);
  });

  it("a message sent from outside the system (Meta's own screens) still shows in its place, without its text", async () => {
    // a client's conversation: the state of a message the system never kept → an «outside» line
    await as("service_role", (q) => q("select public.wa_status($1,'ext1','sent',null,'966500007777',now() - interval '2 minutes')", [PHONE_ID]));
    const m = (await asAdmin((q) => q<{ direction: string; kind: string; body: string | null; status: string }>("select direction, kind, body, status from public.wa_messages where wa_id = 'ext1'"))).rows;
    expect(m).toEqual([{ direction: "out", kind: "outside", body: null, status: "sent" }]);
    // a later «read» moves it on, never a second line
    await as("service_role", (q) => q("select public.wa_status($1,'ext1','read',null,'966500007777',now())", [PHONE_ID]));
    expect((await asAdmin((q) => q<{ status: string }>("select status from public.wa_messages where wa_id = 'ext1'"))).rows).toEqual([{ status: "read" }]);
    // the system's own message racing its «sent»: the line it made is filled with the text
    await as("service_role", (q) => q("select public.wa_status($1,'race1','sent',null,'966500007777',now())", [PHONE_ID]));
    await as("service_role", (q) => q("select public.wa_record_out($1,'966500007777','race1','عزيزنا عبدالله، دفعتك وصلت','lcp_receipt',null)", [org]));
    expect((await asAdmin((q) => q<{ kind: string; body: string; template: string }>("select kind, body, template from public.wa_messages where wa_id = 'race1'"))).rows).toEqual([{ kind: "template", body: "عزيزنا عبدالله، دفعتك وصلت", template: "lcp_receipt" }]);
    // a number with no conversation and no client (a staff member's alert): nothing is made
    await as("service_role", (q) => q("select public.wa_status($1,'staff1','sent',null,'966511119999',now())", [PHONE_ID]));
    expect((await asAdmin((q) => q("select 1 from public.wa_threads where phone = '966511119999'"))).rows).toHaveLength(0);
  });

  it("what the system sends but doesn't keep in the inbox (salary, staff alerts, sign-in codes) never shows as «outside»", async () => {
    // noted before its «sent» arrives
    await as("service_role", (q) => q("select public.wa_note_sent($1,'sal1')", [PHONE_ID]));
    await as("service_role", (q) => q("select public.wa_status($1,'sal1','sent',null,'966500007777',now())", [PHONE_ID]));
    expect((await asAdmin((q) => q("select 1 from public.wa_messages where wa_id = 'sal1'"))).rows).toHaveLength(0);
    // its «sent» arrived first: noting it takes the line away
    await as("service_role", (q) => q("select public.wa_status($1,'sal2','sent',null,'966500007777',now())", [PHONE_ID]));
    expect((await asAdmin((q) => q("select 1 from public.wa_messages where wa_id = 'sal2'"))).rows).toHaveLength(1);
    await as("service_role", (q) => q("select public.wa_note_sent($1,'sal2')", [PHONE_ID]));
    expect((await asAdmin((q) => q("select 1 from public.wa_messages where wa_id = 'sal2'"))).rows).toHaveLength(0);
    await expectDenied(as({ userId: owner }, (q) => q("select public.wa_note_sent($1,'x')", [PHONE_ID])));
  });

  it("an outside line is dated by its earliest state, and the old call form still works", async () => {
    await as("service_role", (q) => q("select public.wa_status($1,'ord1','read',null,'966500007777',now() - interval '1 minute')", [PHONE_ID]));
    await as("service_role", (q) => q("select public.wa_status($1,'ord1','sent',null,'966500007777',now() - interval '10 minutes')", [PHONE_ID]));
    const r = (await asAdmin((q) => q<{ early: boolean; status: string }>("select sent_at < now() - interval '9 minutes' as early, status from public.wa_messages where wa_id = 'ord1'"))).rows[0];
    expect(r).toEqual({ early: true, status: "read" });
    await as("service_role", (q) => q("select public.wa_status($1,'ord1','read',null)", [PHONE_ID]));
  });

  it("the system's text fills its outside line even when Meta named the number differently", async () => {
    await as("service_role", (q) => q("select public.wa_status($1,'intl1','sent',null,'966500007777',now())", [PHONE_ID]));
    await as("service_role", (q) => q("select public.wa_record_out($1,'5511987654321','intl1','نص القالب','lcp_receipt',null)", [org]));
    expect((await asAdmin((q) => q<{ kind: string; body: string }>("select kind, body from public.wa_messages where wa_id = 'intl1'"))).rows).toEqual([{ kind: "template", body: "نص القالب" }]);
  });
});
