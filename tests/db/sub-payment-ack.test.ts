import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";

/*
 * Piece 5أ (Abdulaziz's sheet, Dec 2026): the subcontractor says on his own page that a voucher reached him
 * («استلمتها», final) or not yet («ما وصلتني بعد», once, optional note 3–300; he may confirm after it).
 * Nothing about his money moves; the voucher row is never written; staff read it like his vouchers, within
 * their projects, never his IP; finance.manage is told of a report (and of a confirmation after one).
 */
let owner: string, fin: string, field: string, scoped: string, org: string, contract: string, other: string;
let sub: string, subNumber: string, agreement: string, sub2Number: string, agreement2: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");
let tok: string, tok2: string, linkId: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007201");
  fin = await createUser("966500007202");
  field = await createUser("966500007203");
  scoped = await createUser("966500007204");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  const mk = async (name: string) => as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,$2,'966511117778','1099999998') returning id", [org, name])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',9000,9000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const c = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,9000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,9000,'custom')", [org, c]);
    return c;
  });
  contract = await mk("أبو فهد");
  other = await mk("أبو سعد");
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = any($1)", [[contract, other]]));
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, fin]);
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]);
    await q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, scoped]);
    await q("insert into public.project_members (organization_id, contract_id, user_id) values ($1,$2,$3)", [org, other, scoped]);
  });
  const mkSub = async (name: string, phone: string, c: string) => as({ userId: owner }, async (q) => {
    const s = (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,$2,$3) returning id, number", [org, name, phone])).rows[0];
    const g = (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب أسقف','per_m2',20,3000,'weekly',false) returning id", [org, s.id, c])).rows[0].id;
    return { ...s, agreement: g };
  });
  const a = await mkSub("مقاول الجبس", "966500009301", contract);
  sub = a.id; subNumber = a.number; agreement = a.agreement;
  const b = await mkSub("مقاول الدهان", "966500009302", other);
  sub2Number = b.number; agreement2 = b.agreement;
  tok = token();
  linkId = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.issue_subcontractor_link($1,$2) as id", [sub, hash(tok)])).rows[0].id);
  tok2 = token();
  await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [b.id, hash(tok2)]));
  await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, quantity_m2, amount) values ($1,$2,300,0)", [org, agreement]));
});
afterAll(closePool);

const pay = async (g = agreement, amount = 6000, method = "transfer") =>
  (await as({ userId: fin }, (q) => q<{ id: string; number: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,$3,$4) returning id, number", [org, g, amount, method]))).rows[0];
type Ack = { status: string; received_at: string | null; reported_at: string | null; note: string | null } | null;
const ack = (voucher: string, action: "received" | "reported", note: string | null = null, t = tok, n = subNumber) =>
  as("service_role", async (q) => (await q<{ r: Ack }>("select public.subcontractor_portal_payment_ack($1,$2,$3,$4,$5,'203.0.113.9','Mozilla/5.0 (iPhone)') as r", [n, t, voucher, action, note])).rows[0].r);
const err = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const notes = (user: string, kind = "sub_payment_not_received") =>
  asAdmin(async (q) => Number((await q<{ n: string }>("select count(*) n from public.notifications where user_id = $1 and kind = $2", [user, kind])).rows[0].n));
const row = (id: string) => asAdmin(async (q) => (await q("select vat, taxable, amount, earned_then, paid_before from public.subcontractor_payments where id = $1", [id])).rows[0]);

describe("«استلمتها» and «ما وصلتني بعد» on his page", () => {
  it("confirms once, final, and nothing about the voucher or his money moves", async () => {
    const p = await pay();
    const before = await row(p.id);
    const exp = (await asAdmin((q) => q<{ e: Date }>("select expires_at e from public.subcontractor_portal_links where id = $1", [linkId]))).rows[0].e.toISOString();
    const a = await ack(p.number, "received");
    expect(a?.status).toBe("received");
    expect(a?.received_at).toBeTruthy();
    expect(await row(p.id)).toEqual(before);
    // twice = the same record, at the first time, one audit line
    const b = await ack(p.number, "received");
    expect(b?.received_at).toBe(a?.received_at);
    const audit = await asAdmin(async (q) => Number((await q<{ n: string }>("select count(*) n from public.audit_log where table_name = 'subcontractor_payment_acks' and record_id = $1 and action = 'subcontractor_payment_received'", [p.id])).rows[0].n));
    expect(audit).toBe(1);
    // confirming never extends his link
    expect((await asAdmin((q) => q<{ e: Date }>("select expires_at e from public.subcontractor_portal_links where id = $1", [linkId]))).rows[0].e.toISOString()).toBe(exp);
    // no report after it, and no notification for a plain confirmation
    expect(await err(ack(p.number, "reported", "ناقص"))).toContain("already received");
    expect(await notes(fin)).toBe(0);
  });

  it("a report tells finance (only who sees the project), then a confirmation after it closes it", async () => {
    const p = await pay(agreement, 2500, "cash");
    const r = await ack(p.number, "reported", "  المبلغ ناقص 500  ");
    expect(r?.status).toBe("reported");
    expect(r?.note).toBe("المبلغ ناقص 500");
    expect(await notes(fin)).toBe(1);
    expect(await notes(owner)).toBe(1);
    expect(await notes(field)).toBe(0);
    expect(await notes(scoped)).toBe(0);
    expect(await err(ack(p.number, "reported", "مرة ثانية"))).toContain("already reported");
    const c = await ack(p.number, "received");
    expect(c?.status).toBe("received");
    expect(c?.reported_at).toBe(r?.reported_at);
    expect(c?.note).toBe("المبلغ ناقص 500");
    expect(await notes(fin)).toBe(2);
    // a confirmation after a report keeps the report's evidence (one row per answer, IP and link kept)
    const ev = await asAdmin(async (q) => (await q<{ status: string; ip: string; link_id: string }>("select status, ip, link_id from private.subcontractor_payment_ack_evidence where payment_id = $1 order by id", [p.id])).rows);
    expect(ev).toEqual([{ status: "reported", ip: "203.0.113.9", link_id: linkId }, { status: "received", ip: "203.0.113.9", link_id: linkId }]);
    const params = await asAdmin(async (q) => (await q<{ p: Record<string, unknown> }>("select params p from public.notifications where user_id = $1 and kind = 'sub_payment_not_received' order by created_at", [fin])).rows.map((x) => x.p));
    expect(params[0]).toMatchObject({ voucher: p.number, name: "مقاول الجبس", number: subNumber, note: "المبلغ ناقص 500" });
    // finance.manage without costs.view isn't told (his page, the link, needs it)
    await asAdmin((q) => q(`update public.memberships set permission_overrides = '{"grant":[],"deny":["costs.view"]}' where organization_id = $1 and user_id = $2`, [org, fin]));
    const p2 = await pay(agreement, 100, "cash");
    await ack(p2.number, "reported", null);
    expect(await notes(fin)).toBe(2);
    await asAdmin((q) => q(`update public.memberships set permission_overrides = '{"grant":[],"deny":[]}' where organization_id = $1 and user_id = $2`, [org, fin]));
    expect(params[1]).toMatchObject({ voucher: p.number, received: true });
  });

  it("a note is 3–300 letters or nothing", async () => {
    const p = await pay(agreement, 100);
    expect(await err(ack(p.number, "reported", "ab"))).toContain("invalid note");
    expect(await err(ack(p.number, "reported", "x".repeat(301)))).toContain("invalid note");
    const ok = await ack(p.number, "reported", "   ");
    expect(ok?.note).toBeNull();
  });

  it("a cancelled voucher takes no answer, and keeps one given before", async () => {
    const p = await pay(agreement, 50);
    await ack(p.number, "received");
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'سند بالغلط')", [p.id]));
    expect(await err(ack(p.number, "received"))).toContain("payment not found");
    const kept = await as({ userId: fin }, async (q) => (await q("select status from public.subcontractor_payment_acks where payment_id = $1", [p.id])).rows);
    expect(kept).toEqual([{ status: "received" }]);
  });

  it("another subcontractor's voucher, a wrong or dead link: nothing kept", async () => {
    const p2 = await pay(agreement2, 70);
    expect(await err(ack(p2.number, "received"))).toContain("payment not found");
    expect(await ack(p2.number, "received", null, token())).toBeNull();
    expect(await ack(p2.number, "received", null, tok, sub2Number)).toBeNull();
    const own = await ack(p2.number, "received", null, tok2, sub2Number);
    expect(own?.status).toBe("received");
    const p = await pay(agreement, 40);
    await asAdmin((q) => q("update public.subcontractor_portal_links set expires_at = now() - interval '1 minute' where id = $1", [linkId]));
    expect(await ack(p.number, "received")).toBeNull();
    await asAdmin((q) => q("update public.subcontractor_portal_links set expires_at = now() + interval '30 days' where id = $1", [linkId]));
    expect(await asAdmin(async (q) => (await q("select 1 from public.subcontractor_payment_acks where payment_id = $1", [p.id])).rowCount)).toBe(0);
  });

  it("his page reads his answers by voucher number", async () => {
    const p = await pay(agreement, 30);
    await ack(p.number, "reported", "ما وصل");
    const list = await as("service_role", async (q) => (await q<{ r: { voucher: string; status: string; note: string | null }[] }>("select public.subcontractor_portal_payment_acks($1,$2) as r", [subNumber, tok])).rows[0].r);
    expect(list.find((x) => x.voucher === p.number)).toMatchObject({ status: "reported", note: "ما وصل" });
    expect(list.every((x) => !("ip" in x))).toBe(true);
    expect(await as("service_role", async (q) => (await q("select public.subcontractor_portal_payment_acks($1,$2) as r", [subNumber, token()])).rows[0].r)).toBeNull();
  });
});

describe("who reads the answers", () => {
  it("finance reads them within its projects, the field supervisor never, nobody writes, nobody reads the IP", async () => {
    const p = await pay(agreement, 20);
    await ack(p.number, "received");
    const p2 = await pay(agreement2, 20);
    await ack(p2.number, "received", null, tok2, sub2Number);
    const read = (u: string) => as({ userId: u }, async (q) => (await q<{ payment_id: string }>("select payment_id from public.subcontractor_payment_acks")).rows.map((x) => x.payment_id));
    expect(await read(fin)).toEqual(expect.arrayContaining([p.id, p2.id]));
    expect(await read(field)).toEqual([]);
    const mine = await read(scoped);
    expect(mine).toContain(p2.id);
    expect(mine).not.toContain(p.id);
    // the evidence (IP, link) is the database's alone
    expect(await err(as({ userId: owner }, (q) => q("select ip from private.subcontractor_payment_ack_evidence")))).toContain("permission denied");
    expect(await err(as({ userId: owner }, (q) => q("insert into public.subcontractor_payment_acks (payment_id, organization_id, agreement_id, subcontractor_id, status, received_at) values ($1,$2,$3,$4,'received',now())", [p.id, org, agreement, sub])))).toContain("permission denied");
    expect(await err(as({ userId: owner }, (q) => q("update public.subcontractor_payment_acks set status = 'reported' where payment_id = $1", [p.id])))).toContain("permission denied");
    // the audit line follows the vouchers' rule and the project
    const audit = (u: string) => as({ userId: u }, async (q) => (await q<{ record_id: string }>("select record_id from public.audit_log where table_name = 'subcontractor_payment_acks'")).rows.map((x) => x.record_id));
    expect(await audit(owner)).toEqual(expect.arrayContaining([p.id, p2.id]));
    expect(await audit(field)).toEqual([]);
    const sAudit = await audit(scoped);
    expect(sAudit).not.toContain(p.id);
    // …and does see his own project's (Munira: a member who sees nothing would also pass the line above)
    expect(sAudit).toContain(p2.id);
  });
  it("an empty answer is refused, never taken as a report (Munira)", async () => {
    const p = await pay(agreement, 15);
    expect(await err(as("service_role", (q) => q("select public.subcontractor_portal_payment_ack($1,$2,$3,null,null,null,null)", [subNumber, tok, p.number])))).toContain("invalid action");
  });
  it("the functions are the server's only", async () => {
    expect(await err(as({ userId: owner }, (q) => q("select public.subcontractor_portal_payment_ack($1,$2,'SP-2026-001','received',null,null,null)", [subNumber, tok])))).toContain("permission denied");
    expect(await err(as({ userId: owner }, (q) => q("select public.subcontractor_portal_payment_acks($1,$2)", [subNumber, tok])))).toContain("permission denied");
  });
});
