import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";

/*
 * Piece 4b (Abdulaziz's sheet, Dec 2026): his page link is valid 90 days — to the end of the 90th day,
 * Riyadh — and every movement on his account (agreement, work, payment, a cancelled voucher) extends the
 * live link to 90 days from that moment (database clock), never shortening it; an expired or revoked
 * link never comes back; opening the page extends nothing.
 */
let owner: string, fin: string, org: string, contract: string, sub: string, subNumber: string, agreement: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");
// the end of the 90th day from now (Riyadh) = Riyadh midnight of day 91
const END = "((now() at time zone 'Asia/Riyadh')::date + 91)::timestamp at time zone 'Asia/Riyadh'";

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007101");
  fin = await createUser("966500007102");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org L') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, fin]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511117777','1099999998') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract]);
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = $1", [contract]));
  const s = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مقاول الجبس','966500009292') returning id, number", [org])).rows[0]);
  sub = s.id;
  subNumber = s.number;
  agreement = await as({ userId: owner }, async (q) =>
    (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب أسقف','per_m2',20,100,'weekly',false) returning id", [org, sub, contract])).rows[0].id,
  );
});
afterAll(closePool);

const issue = async () => {
  const t = token();
  const id = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.issue_subcontractor_link($1,$2) as id", [sub, hash(t)])).rows[0].id);
  return { t, id };
};
const atEnd = async (id: string) => (await asAdmin((q) => q<{ ok: boolean }>(`select expires_at = ${END} as ok from public.subcontractor_portal_links where id = $1`, [id]))).rows[0].ok;
const setExpiry = (id: string, sql: string) => asAdmin((q) => q(`update public.subcontractor_portal_links set expires_at = ${sql} where id = $1`, [id]));
const expiry = async (id: string) => (await asAdmin((q) => q<{ e: Date }>("select expires_at e from public.subcontractor_portal_links where id = $1", [id]))).rows[0].e.toISOString();
const pay = () => as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date - 9,100,'transfer')", [org, agreement]));

describe("his page link: 90 days", () => {
  it("a new link is valid to the end of the 90th day, Riyadh", async () => {
    const { id } = await issue();
    expect(await atEnd(id)).toBe(true);
  });
  it("a payment extends the live link to 90 days from when it was recorded (not its own date)", async () => {
    const { id } = await issue();
    await setExpiry(id, "now() + interval '10 days'");
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, quantity_m2, amount) values ($1,$2,10,0)", [org, agreement]));
    expect(await atEnd(id)).toBe(true);
    await setExpiry(id, "now() + interval '10 days'");
    await pay();
    expect(await atEnd(id)).toBe(true);
  });
  it("a new agreement and a cancelled voucher extend it too", async () => {
    const { id } = await issue();
    await setExpiry(id, "now() + interval '5 days'");
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'قواطع','per_m2',15,20,'weekly',false)", [org, sub, contract]));
    expect(await atEnd(id)).toBe(true);
    const p = (await as({ userId: fin }, (q) => q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,50,'cash') returning id", [org, agreement]))).rows[0].id;
    await setExpiry(id, "now() + interval '5 days'");
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'سند بالغلط')", [p]));
    expect(await atEnd(id)).toBe(true);
  });
  it("never shortens a link already longer", async () => {
    const { id } = await issue();
    await setExpiry(id, "now() + interval '200 days'");
    const before = await expiry(id);
    await pay();
    expect(await expiry(id)).toBe(before);
  });
  it("an expired or revoked link never comes back", async () => {
    const { id } = await issue();
    await setExpiry(id, "now() - interval '1 day'");
    const before = await expiry(id);
    await pay();
    expect(await expiry(id)).toBe(before);
    const b = await issue();
    await as({ userId: owner }, (q) => q("select public.revoke_subcontractor_links($1)", [sub]));
    await setExpiry(b.id, "now() + interval '3 days'");
    const revoked = await expiry(b.id);
    await pay();
    expect(await expiry(b.id)).toBe(revoked);
  });
  it("opening his page extends nothing", async () => {
    const { t, id } = await issue();
    await setExpiry(id, "now() + interval '7 days'");
    const before = await expiry(id);
    for (let i = 0; i < 3; i++) await as("service_role", (q) => q("select public.subcontractor_portal_view($1,$2)", [subNumber, t]));
    expect(await expiry(id)).toBe(before);
  });
  it("links issued before (365 days) are brought to 90 days from the migration, never lengthened", async () => {
    const r = await asAdmin((q) => q<{ a: boolean; b: boolean }>(`select private.sub_link_cap(now() + interval '365 days') = ${END} as a, private.sub_link_cap(now() + interval '20 days') = now() + interval '20 days' as b`));
    expect(r.rows[0]).toEqual({ a: true, b: true });
  });
});

/*
 * Piece 4ح (Abdulaziz's sheet, Saleh's approval, Dec 2026): «مدّد الرابط 90 يوم» keeps the same link —
 * live or expired, never a revoked one — to the end of the 90th day from today; never longer, never
 * shorter, nothing at all when already there. Messages read until when his page opens when SENT; staff
 * are told 7 days before a link ends while he still has something to follow there.
 */
describe("piece 4ح: extending his link", () => {
  let viewer: string;
  let field: string;
  let scoped: string;
  beforeAll(async () => {
    viewer = await createUser("966500007103");
    field = await createUser("966500007104");
    scoped = await createUser("966500007105");
    await as({ userId: owner }, async (q) => {
      await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
      // the field supervisor: purchases.manage without costs.view
      await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]);
      // finance limited to chosen projects, none of his
      await q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, scoped]);
    });
  });
  const extend = (user = owner) => as({ userId: user }, async (q) => (await q<{ r: { id: string; expires_at: string; changed: boolean } }>("select public.extend_subcontractor_link($1) as r", [sub])).rows[0].r);
  const auditRows = async (id: string) => Number((await asAdmin((q) => q<{ n: string }>("select count(*) n from public.audit_log where table_name = 'subcontractor_portal_links' and record_id = $1 and action = 'update'", [id]))).rows[0].n);
  const tokenHash = async (id: string) => (await asAdmin((q) => q<{ h: string }>("select token_hash h from public.subcontractor_portal_links where id = $1", [id]))).rows[0].h;

  it("a live link runs to the end of the 90th day from today, the same token, audited once", async () => {
    const { id } = await issue();
    await setExpiry(id, "now() + interval '30 days'");
    const h = await tokenHash(id);
    const before = await auditRows(id);
    const r = await extend();
    expect(r.id).toBe(id);
    expect(r.changed).toBe(true);
    expect(await atEnd(id)).toBe(true);
    expect(await tokenHash(id)).toBe(h);
    expect(await auditRows(id)).toBe(before + 1);
    // pressed again the same day: nothing changes, no audit row
    const again = await extend();
    expect(again.changed).toBe(false);
    expect(await auditRows(id)).toBe(before + 1);
  });
  it("an expired (never revoked) link opens again, however old", async () => {
    const { t, id } = await issue();
    await setExpiry(id, "now() - interval '300 days'");
    expect((await as("service_role", (q) => q<{ v: unknown }>("select public.subcontractor_portal_view($1,$2) v", [subNumber, t]))).rows[0].v).toBeNull();
    expect((await extend()).changed).toBe(true);
    expect(await atEnd(id)).toBe(true);
    expect((await as("service_role", (q) => q<{ v: unknown }>("select public.subcontractor_portal_view($1,$2) v", [subNumber, t]))).rows[0].v).not.toBeNull();
    // his page says until when it opens: the extended end (rule 11)
    const v = (await as("service_role", (q) => q<{ e: string }>("select (public.subcontractor_portal_view($1,$2)->>'expires_at')::timestamptz = (select expires_at from public.subcontractor_portal_links where id = $3) e", [subNumber, t, id]))).rows[0].e;
    expect(v).toBe(true);
  });
  it("a revoked link never comes back; with two links only the newer one is extended", async () => {
    const a = await issue();
    const b = await issue(); // revokes a
    await setExpiry(b.id, "now() + interval '3 days'");
    await extend();
    expect(await atEnd(b.id)).toBe(true);
    expect((await asAdmin((q) => q<{ r: boolean }>("select revoked_at is not null r from public.subcontractor_portal_links where id = $1", [a.id]))).rows[0].r).toBe(true);
    await as({ userId: owner }, (q) => q("select public.revoke_subcontractor_links($1)", [sub]));
    await expect(extend()).rejects.toThrow(/no link to extend/);
  });
  it("refused to whoever may not issue one, and for a stopped subcontractor", async () => {
    await issue();
    // a viewer: no purchases.manage / costs.view
    await expect(extend(viewer)).rejects.toThrow(/not allowed/);
    await as({ userId: owner }, (q) => q("update public.subcontractors set is_active = false where id = $1", [sub]));
    await expect(extend()).rejects.toThrow(/subcontractor inactive/);
    await as({ userId: owner }, (q) => q("update public.subcontractors set is_active = true where id = $1", [sub]));
  });
  it("refused to the field supervisor (no costs.view) and to a member who doesn't see every project he works on (Munira)", async () => {
    await issue();
    await expect(extend(field)).rejects.toThrow(/not allowed/);
    await expect(extend(scoped)).rejects.toThrow(/not allowed/);
    // the same member once he sees that project: allowed
    await as({ userId: owner }, (q) => q("insert into public.project_members (organization_id, contract_id, user_id) values ($1,$2,$3)", [org, contract, scoped]));
    expect((await extend(scoped)).id).toBeTruthy();
    await asAdmin((q) => q("delete from public.project_members where user_id = $1", [scoped]));
  });
  it("messages read until when his page opens when sent; none live → none", async () => {
    const { id } = await issue();
    await setExpiry(id, "now() + interval '30 days'");
    await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
    const p = (await as({ userId: fin }, (q) => q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,75,'cash') returning id", [org, agreement]))).rows[0].id;
    const msg = (await asAdmin((q) => q<{ id: string }>("select id from public.client_messages where dedupe_key = $1", [`sp:${p}`]))).rows[0].id;
    const read = async () => (await as("service_role", (q) => q<{ found: boolean; until: string | null }>("select found, until::text until from public.client_message_sub_link($1)", [msg]))).rows[0];
    const live = await read();
    expect(live.found).toBe(true);
    // the payment extended it: the 90th day from today
    expect(live.until).toBe((await asAdmin((q) => q<{ d: string }>("select ((now() at time zone 'Asia/Riyadh')::date + 90)::text d"))).rows[0].d);
    await as({ userId: owner }, (q) => q("select public.revoke_subcontractor_links($1)", [sub]));
    expect(await read()).toEqual({ found: true, until: null });
  });
  it("staff are told 7 days before it ends while he has something to follow, once", async () => {
    const { id } = await issue();
    await setExpiry(id, "(((now() at time zone 'Asia/Riyadh')::date + 6)::timestamp at time zone 'Asia/Riyadh')");
    const count = async () => Number((await asAdmin((q) => q<{ n: string }>("select count(*) n from public.notifications where kind = 'sub_link_expiring' and dedupe_key like $1", [`sub_link_expiring:${id}:%`]))).rows[0].n);
    await as("service_role", (q) => q("select public.run_sub_link_reminders()"));
    expect(await count()).toBeGreaterThanOrEqual(1);
    const owners = (await asAdmin((q) => q<{ u: string; link: string; params: { name: string } }>("select user_id u, link, params from public.notifications where kind = 'sub_link_expiring' and dedupe_key like $1", [`sub_link_expiring:${id}:%`]))).rows;
    expect(owners.map((o) => o.u)).toContain(owner);
    expect(owners.map((o) => o.u)).not.toContain(viewer); // no purchases.manage / costs.view
    expect(owners.map((o) => o.u)).not.toContain(field); // no costs.view
    expect(owners.map((o) => o.u)).not.toContain(scoped); // doesn't see his project
    expect(owners[0].link).toBe(`/projects/subcontractors/${subNumber}#sub-link`);
    expect(owners[0].params.name).toBe("مقاول الجبس");
    const n = await count();
    await as("service_role", (q) => q("select public.run_sub_link_reminders()"));
    expect(await count()).toBe(n);
    // extended: nothing again, neither for the old day nor the new one (90 days away)
    await extend();
    await as("service_role", (q) => q("select public.run_sub_link_reminders()"));
    expect(await count()).toBe(n);
  });
  it("also told when his agreement is closed but money is left between us (acceptance case 14)", async () => {
    const s3 = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'ورشة الرصيد','966500009494') returning id", [org])).rows[0]);
    const g = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'دهان','per_m2',10,100,'weekly',false) returning id", [org, s3.id, contract])).rows[0].id);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2) values ($1,$2,current_date - 1,20)", [org, g]));
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set status = 'closed' where id = $1", [g]));
    const l = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.issue_subcontractor_link($1,$2) as id", [s3.id, hash(token())])).rows[0].id);
    await setExpiry(l, "(((now() at time zone 'Asia/Riyadh')::date + 5)::timestamp at time zone 'Asia/Riyadh')");
    await as("service_role", (q) => q("select public.run_sub_link_reminders()"));
    expect(Number((await asAdmin((q) => q<{ n: string }>("select count(*) n from public.notifications where kind = 'sub_link_expiring' and dedupe_key like $1 and user_id = $2", [`sub_link_expiring:${l}:%`, owner]))).rows[0].n)).toBe(1);
  });
  it("nothing when he has nothing to follow there (no active agreement, nothing owed either way, no request open)", async () => {
    const s2 = (await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'ورشة هادئة','966500009393') returning id, number", [org])).rows[0]));
    const t = token();
    const l = (await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.issue_subcontractor_link($1,$2) as id", [s2.id, hash(t)])).rows[0].id));
    await setExpiry(l, "now() + interval '3 days'");
    await as("service_role", (q) => q("select public.run_sub_link_reminders()"));
    expect(Number((await asAdmin((q) => q<{ n: string }>("select count(*) n from public.notifications where kind = 'sub_link_expiring' and dedupe_key like $1", [`sub_link_expiring:${l}:%`]))).rows[0].n)).toBe(0);
  });
});
