import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Piece 4هـ-1 (Abdulaziz's sheet; Saleh: «نعم أضفه وأرسل»): staff forward a client's warranty request to
 * the subcontractor who did the work, with their own words and the photos they pick; he answers from his
 * page (accept with a visit day, decline with a reason, then «أنهيت الإصلاح»). The client's request never
 * changes by his answer, and he never sees its number, the client's phone, staff notes or any cost.
 */
let owner: string, field: string, outsider: string, org: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");
const svc = <T extends Record<string, unknown>,>(sql: string, params: unknown[] = []) => as("service_role", async (q) => (await q<T>(sql, params)).rows);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007401");
  field = await createUser("966500007402");
  outsider = await createUser("966500007403");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org M') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]));
  // a supervisor limited to the projects given to him (none here)
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'supervisor','assigned')", [org, outsider]));
  await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
});
afterAll(closePool);

let k = 0;
/** a handed-over project (6 months' warranty) with «مؤسسة الإتقان» and «أبو فهد» on it, and a client's request with 3 photos */
async function project(opts: { months?: number; handedDaysAgo?: number; covered?: boolean } = {}) {
  k++;
  const ids = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'خالد العتيبي','966511118888','1099999997') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const contract = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, warranty_months) values ($1,$2,1,$3,'interior',current_date - 60,10,5000,'sent',$4) returning id, number", [org, quote, client, opts.months ?? 6])).rows[0];
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract.id]);
    const mk = async (name: string) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,$2,$3) returning id, number", [org, `${name} ${k}`, `9665540${String(k).padStart(3, "0")}${name === "أبو فهد" ? "1" : "2"}`])).rows[0];
    return { contract, client, itqan: await mk("مؤسسة الإتقان"), abuFahd: await mk("أبو فهد"), other: await mk("مقاول ثالث") };
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '60 days' where id = $1", [ids.contract.id]));
  // the project's name is the database's own (taken from the survey): set here as it would be
  await asAdmin(async (q) => { await q("select set_config('app.contract_title', 'on', true)"); await q("update public.contracts set title = 'فلة حي النرجس' where id = $1", [ids.contract.id]); });
  for (const s of [ids.itqan, ids.abuFahd])
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'دهان','per_m2',20,100,'weekly',false)", [org, s.id, ids.contract.id]));
  // the other one works on another project only
  await asAdmin((q) => q("update public.project_stages set status = 'confirmed', progress = 100, confirmed_at = now() - make_interval(days => $2) where contract_id = $1", [ids.contract.id, opts.handedDaysAgo ?? 30]));
  const photos = [1, 2, 3].map((i) => `${org}/${ids.contract.id}/client/0000000${i}-0000-4000-8000-00000000000${i}.jpg`);
  const request = (await asAdmin((q) => q<{ id: string; number: string }>("insert into public.maintenance_requests (organization_id, contract_id, body, photos, source, covered) values ($1,$2,'تشققات في دهان سقف المجلس — جوالي 0511118888',$3,'client',$4) returning id, number", [org, ids.contract.id, photos, opts.covered ?? true]))).rows[0];
  const links: Record<string, string> = {};
  for (const s of [ids.itqan, ids.abuFahd]) {
    links[s.id] = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [s.id, hash(links[s.id])]));
  }
  return { ...ids, request, photos, links };
}
type P = Awaited<ReturnType<typeof project>>;
const forward = (user: string, p: P, sub: string, body = "تشققات في دهان سقف المجلس، الجهة الشمالية، حوالي 2 متر", photos = p.photos.slice(0, 2)) =>
  as({ userId: user }, async (q) => (await q<{ id: string }>("select public.forward_maintenance($1,$2,$3,$4) as id", [p.request.id, sub, body, photos])).rows[0].id);
const page = async (p: P, sub: { id: string; number: string }) =>
  (await svc<{ v: { id: string; body: string; photos: string[]; status: string; client: string; title: string; visit_on: string | null; reason: string | null }[] }>("select public.subcontractor_portal_maintenance($1,$2) as v", [sub.number, p.links[sub.id]]))[0].v;
const answer = (p: P, sub: { id: string; number: string }, id: string, action: string, extra: { visit?: string | null; reason?: string | null; photos?: string[] } = {}) =>
  svc<{ ok: boolean }>("select public.subcontractor_portal_answer_maintenance($1,$2,$3,$4,$5::date,$6,$7) as ok", [sub.number, p.links[sub.id], id, action, extra.visit ?? null, extra.reason ?? null, extra.photos ?? []]);
const today = async () => (await asAdmin((q) => q<{ d: string }>("select ((now() at time zone 'Asia/Riyadh')::date)::text as d"))).rows[0].d;
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe("forwarding a warranty request", () => {
  it("the field supervisor forwards it with his words and two of the three photos (criteria 1, 11)", async () => {
    const p = await project();
    const id = await forward(field, p, p.itqan.id);
    const v = await page(p, p.itqan);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ id, body: "تشققات في دهان سقف المجلس، الجهة الشمالية، حوالي 2 متر", status: "sent", client: "خالد العتيبي", title: "فلة حي النرجس" });
    expect(v[0].photos).toEqual(p.photos.slice(0, 2));
    // never our request number, the client's own words / phone, staff notes or a cost
    const text = JSON.stringify(v);
    expect(text).not.toContain(p.request.number);
    expect(text).not.toContain("0511118888");
    expect(text).not.toMatch(/cost|internal|phone/);
    // the other subcontractor on the project sees nothing of it
    expect(await page(p, p.abuFahd)).toEqual([]);
  });

  it("his WhatsApp: name, client · project, the words — never our numbers (criterion 2)", async () => {
    const p = await project();
    const id = await forward(owner, p, p.itqan.id);
    const m = await asAdmin((q) => q<{ kind: string; contract_id: string | null; dedupe_key: string; params: Record<string, string> }>("select kind, contract_id, dedupe_key, params from public.client_messages where dedupe_key = $1", [`sub_warranty:${id}`]));
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0]).toMatchObject({ kind: "sub_warranty", contract_id: null, params: { project: p.contract.number, body: "تشققات في دهان سقف المجلس، الجهة الشمالية، حوالي 2 متر" } });
    expect(m.rows[0].params.name).toContain("مؤسسة الإتقان");
    expect(JSON.stringify(m.rows[0].params)).not.toContain(p.request.number);
  });

  it("only to a subcontractor on this project, with photos of the request, a covered request still open, in warranty (criteria 3, 8, 9)", async () => {
    const p = await project();
    await expectDenied(forward(owner, p, p.other.id), /not on this project/);
    await expectDenied(forward(owner, p, p.itqan.id, "تشققات", [`${org}/${p.contract.id}/client/ffffffff-0000-4000-8000-000000000000.jpg`]), /photo/);
    await expectDenied(forward(owner, p, p.itqan.id, "قصير"), /invalid/);
    const notCovered = await project({ covered: false });
    await expectDenied(forward(owner, notCovered, notCovered.itqan.id), /not covered/);
    // handed over 200 days ago, 6 months' warranty → ended
    const ended = await project({ handedDaysAgo: 200 });
    await expectDenied(forward(owner, ended, ended.itqan.id), /warranty ended/);
    const resolved = await project();
    await asAdmin((q) => q("update public.maintenance_requests set status = 'resolved', resolved_at = now() where id = $1", [resolved.request.id]));
    await expectDenied(forward(owner, resolved, resolved.itqan.id), /not open/);
  });

  it("one subcontractor at a time: another only after he declined or it was withdrawn; nothing is deleted (criterion 4 of the rules)", async () => {
    const p = await project();
    const first = await forward(owner, p, p.itqan.id);
    await expectDenied(forward(owner, p, p.abuFahd.id), /already forwarded/);
    await expectDenied(as({ userId: owner }, (q) => q("select public.withdraw_maintenance_forward($1,'')", [first])), /reason/);
    await as({ userId: owner }, (q) => q("select public.withdraw_maintenance_forward($1,'الفريق بيصلحها بنفسه')", [first]));
    const second = await forward(owner, p, p.abuFahd.id);
    const rows = await as({ userId: owner }, async (q) => (await q<{ id: string; status: string; withdraw_reason: string | null }>("select id, status, withdraw_reason from public.maintenance_forwards where maintenance_id = $1 order by created_at", [p.request.id])).rows);
    expect(rows).toEqual([
      { id: first, status: "withdrawn", withdraw_reason: "الفريق بيصلحها بنفسه" },
      { id: second, status: "sent", withdraw_reason: null },
    ]);
    // a withdrawn one is no longer on his page
    expect(await page(p, p.itqan)).toEqual([]);
  });

  it("a member who can't reach the project can't forward; users never write the table themselves (criterion 11)", async () => {
    const p = await project();
    await expectDenied(forward(outsider, p, p.itqan.id), /not allowed/);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.maintenance_forwards (organization_id, maintenance_id, contract_id, subcontractor_id, body) values ($1,$2,$3,$4,'تشققات كثيرة')", [org, p.request.id, p.contract.id, p.itqan.id])), /permission denied|row-level security/);
    const id = await forward(owner, p, p.itqan.id);
    await expectDenied(as({ userId: owner }, (q) => q("update public.maintenance_forwards set status = 'done' where id = $1", [id])), /permission denied/);
    expect(await as({ userId: outsider }, async (q) => (await q("select 1 from public.maintenance_forwards where id = $1", [id])).rows)).toEqual([]);
  });
});

describe("piece 4ح: forwarding is a movement on his account", () => {
  it("his live link runs 90 days from today once a request is forwarded to him", async () => {
    const p = await project();
    await asAdmin((q) => q("update public.subcontractor_portal_links set expires_at = now() + interval '20 days' where subcontractor_id = $1 and revoked_at is null", [p.itqan.id]));
    await forward(field, p, p.itqan.id);
    const r = await asAdmin((q) => q<{ ok: boolean }>("select bool_and(expires_at = ((now() at time zone 'Asia/Riyadh')::date + 91)::timestamp at time zone 'Asia/Riyadh') ok from public.subcontractor_portal_links where subcontractor_id = $1 and revoked_at is null", [p.itqan.id]));
    expect(r.rows[0].ok).toBe(true);
  });
});

describe("his answer from his page", () => {
  it("accept with a visit day: staff are told, the request stays as it was, his link lives 90 days from now (criteria 4, 12)", async () => {
    const p = await project();
    const id = await forward(owner, p, p.itqan.id);
    const d = await today();
    await expect(answer(p, p.itqan, id, "accept", { visit: plus(d, -1) })).rejects.toThrow(/visit day/);
    await asAdmin((q) => q("update public.subcontractor_portal_links set expires_at = now() + interval '3 days' where subcontractor_id = $1 and revoked_at is null", [p.itqan.id]));
    expect((await answer(p, p.itqan, id, "accept", { visit: plus(d, 3) }))[0].ok).toBe(true);
    const v = await page(p, p.itqan);
    expect(v[0]).toMatchObject({ status: "accepted", visit_on: plus(d, 3) });
    const n = await asAdmin((q) => q<{ user_id: string; params: Record<string, string>; link: string }>("select user_id, params, link from public.notifications where kind = 'maintenance_sub_reply' and params ->> 'number' = $1", [p.request.number]));
    expect(n.rows.map((r) => r.user_id).sort()).toEqual([owner, field].sort());
    expect(n.rows[0].params).toMatchObject({ action: "accepted", visit_on: plus(d, 3) });
    expect(n.rows[0].link).toBe(`/maintenance?r=${p.request.number}`);
    expect((await asAdmin((q) => q<{ status: string }>("select status from public.maintenance_requests where id = $1", [p.request.id]))).rows[0].status).toBe("open");
    const exp = await asAdmin((q) => q<{ far: boolean }>("select expires_at > now() + interval '85 days' as far from public.subcontractor_portal_links where subcontractor_id = $1 and revoked_at is null", [p.itqan.id]));
    expect(exp.rows[0].far).toBe(true);
    // in the audit log as his own action
    const a = await asAdmin((q) => q<{ actor_id: string | null; action: string }>("select actor_id, action from public.audit_log where table_name = 'maintenance_forwards' and record_id = $1 and action like 'subcontractor_%'", [id]));
    expect(a.rows).toEqual([{ actor_id: null, action: "subcontractor_maintenance_accepted" }]);
  });

  it("«أنهيت الإصلاح» only after accepting, with his own photos; the client's request still waits for staff (criterion 5)", async () => {
    const p = await project();
    const id = await forward(owner, p, p.itqan.id);
    await expect(answer(p, p.itqan, id, "done")).rejects.toThrow(/not accepted/);
    await answer(p, p.itqan, id, "accept");
    await expect(answer(p, p.itqan, id, "done", { photos: [p.photos[2]] })).rejects.toThrow(/photo/);
    const own = `${org}/${p.contract.id}/sub/0000000a-0000-4000-8000-00000000000a.jpg`;
    expect((await answer(p, p.itqan, id, "done", { photos: [own] }))[0].ok).toBe(true);
    expect((await page(p, p.itqan))[0]).toMatchObject({ status: "done" });
    const r = await asAdmin((q) => q<{ status: string; done_photos: string[] }>("select f.status, f.done_photos from public.maintenance_forwards f where f.id = $1", [id]));
    expect(r.rows[0]).toEqual({ status: "done", done_photos: [own] });
    expect((await asAdmin((q) => q<{ status: string }>("select status from public.maintenance_requests where id = $1", [p.request.id]))).rows[0].status).toBe("open");
    // where his photos go: only his accepted forward's project
    const t = await svc<{ t: { org: string; contract: string } | null }>("select public.subcontractor_portal_forward_target($1,$2,$3) as t", [p.itqan.number, p.links[p.itqan.id], id]);
    expect(t[0].t).toBeNull();
  });

  it("decline needs a reason; then another subcontractor can be asked (criterion 6)", async () => {
    const p = await project();
    const id = await forward(owner, p, p.itqan.id);
    await expect(answer(p, p.itqan, id, "decline", { reason: "  " })).rejects.toThrow(/reason/);
    expect((await answer(p, p.itqan, id, "decline", { reason: "مشغول بمشروع ثاني لين نهاية الشهر" }))[0].ok).toBe(true);
    expect((await page(p, p.itqan))[0]).toMatchObject({ status: "declined", reason: "مشغول بمشروع ثاني لين نهاية الشهر" });
    await forward(owner, p, p.abuFahd.id);
  });

  it("another subcontractor's link, an expired or a revoked one answers nothing (criterion 12)", async () => {
    const p = await project();
    const id = await forward(owner, p, p.itqan.id);
    await expect(svc("select public.subcontractor_portal_answer_maintenance($1,$2,$3,'accept',null,null,'{}') as ok", [p.abuFahd.number, p.links[p.abuFahd.id], id])).rejects.toThrow(/not found/);
    await asAdmin((q) => q("update public.subcontractor_portal_links set expires_at = now() - interval '1 minute' where subcontractor_id = $1", [p.itqan.id]));
    expect((await answer(p, p.itqan, id, "accept"))[0].ok).toBe(false);
    expect((await svc<{ v: unknown }>("select public.subcontractor_portal_maintenance($1,$2) as v", [p.itqan.number, p.links[p.itqan.id]]))[0].v).toBeNull();
  });
});

describe("no answer", () => {
  it("one reminder to staff two working days after it was sent, never again (criterion 7)", async () => {
    const p = await project();
    const id = await forward(owner, p, p.itqan.id);
    await svc("select public.run_maintenance_forward_reminders()");
    expect((await asAdmin((q) => q("select 1 from public.notifications where kind = 'maintenance_sub_reply' and params ->> 'action' = 'waiting' and params ->> 'number' = $1", [p.request.number]))).rows).toHaveLength(0);
    await asAdmin((q) => q("update public.maintenance_forwards set created_at = now() - interval '5 days' where id = $1", [id]));
    await svc("select public.run_maintenance_forward_reminders()");
    await svc("select public.run_maintenance_forward_reminders()");
    const n = await asAdmin((q) => q<{ n: number }>("select count(distinct user_id)::int as n, count(*)::int as c from public.notifications where kind = 'maintenance_sub_reply' and params ->> 'action' = 'waiting' and params ->> 'number' = $1", [p.request.number]));
    expect(n.rows[0].n).toBe(2);
    expect((await asAdmin((q) => q<{ c: number }>("select count(*)::int as c from public.notifications where kind = 'maintenance_sub_reply' and params ->> 'action' = 'waiting' and params ->> 'number' = $1", [p.request.number]))).rows[0].c).toBe(2);
  });
});

describe("staff read it", () => {
  it("the forwards with his name, for projects.view within the projects they see", async () => {
    const p = await project();
    await forward(owner, p, p.itqan.id);
    const r = await as({ userId: field }, async (q) => (await q<{ maintenance_id: string; subcontractor_name: string; status: string }>("select maintenance_id, subcontractor_name, status from public.maintenance_forward_list($1) where maintenance_id = $2", [org, p.request.id])).rows);
    expect(r).toEqual([{ maintenance_id: p.request.id, subcontractor_name: `مؤسسة الإتقان ${k}`, status: "sent" }]);
    expect(await as({ userId: outsider }, async (q) => (await q("select * from public.maintenance_forward_list($1)", [org])).rows)).toEqual([]);
    // the pick list: only those on the project, with whether WhatsApp reaches him and his link is live
    const c = await as({ userId: field }, async (q) => (await q<{ subcontractor_id: string; reachable: boolean; link_live: boolean }>("select subcontractor_id, reachable, link_live from public.maintenance_forward_choices($1) where contract_id = $2 order by name", [org, p.contract.id])).rows);
    expect(c.map((x) => x.subcontractor_id).sort()).toEqual([p.itqan.id, p.abuFahd.id].sort());
    expect(c.every((x) => x.reachable && x.link_live)).toBe(true);
  });
});

// Munira's review of 4هـ-1 (Dec 2026)
describe("review fixes", () => {
  it("the client's phone never reaches him: a text holding a mobile number in any form is refused", async () => {
    const p = await project();
    for (const body of [
      "تشققات في دهان سقف المجلس — جوالي 0511118888",
      "تشققات في السقف، جواله ٠٥١١١١٨٨٨٨",
      "تشققات في السقف، 05 1111 8888",
      "تشققات في السقف +966 51 111 8888",
      "تشققات في السقف 00966511118888",
      "تشققات في السقف 966-511-118-888",
    ]) await expect(forward(owner, p, p.itqan.id, body)).rejects.toThrow(/phone in the text/);
    // sizes and short numbers stay
    await forward(owner, p, p.itqan.id, "تشققات 2 متر في الغرفة 3 جهة الباب 120 سم");
    expect((await asAdmin((q) => q("select 1 from public.client_messages where kind = 'sub_warranty' and params ->> 'body' ~ '[0-9]{9}'"))).rows).toHaveLength(0);
  });

  it("taken back after «أنهيت» (staff found it incomplete), then sent again — never stuck on him", async () => {
    const p = await project();
    const id = await forward(owner, p, p.itqan.id);
    await answer(p, p.itqan, id, "accept", { visit: await today() });
    await answer(p, p.itqan, id, "done", { photos: [] });
    await as({ userId: owner }, (q) => q("select public.withdraw_maintenance_forward($1,'الإصلاح ناقص، الشق ظاهر')", [id]));
    expect((await page(p, p.itqan)).find((x) => x.id === id)).toBeUndefined();
    await forward(owner, p, p.itqan.id);
  });

  it("closing the request (or charging it to the client) takes back what is still with him", async () => {
    const p = await project();
    const id = await forward(owner, p, p.itqan.id);
    await asAdmin((q) => q("update public.maintenance_requests set status = 'closed' where id = $1", [p.request.id]));
    const f = (await asAdmin((q) => q<{ status: string; withdraw_reason: string }>("select status, withdraw_reason from public.maintenance_forwards where id = $1", [id]))).rows[0];
    expect(f.status).toBe("withdrawn");
    expect(f.withdraw_reason).toBeTruthy();
    expect(await page(p, p.itqan)).toEqual([]);
    const p2 = await project();
    const id2 = await forward(owner, p2, p2.itqan.id);
    await answer(p2, p2.itqan, id2, "accept", { visit: await today() });
    await asAdmin((q) => q("update public.maintenance_requests set covered = false where id = $1", [p2.request.id]));
    expect((await asAdmin((q) => q<{ status: string }>("select status from public.maintenance_forwards where id = $1", [id2]))).rows[0].status).toBe("withdrawn");
  });

  it("once he declined he no longer sees the client's photos", async () => {
    const p = await project();
    const id = await forward(owner, p, p.itqan.id);
    await answer(p, p.itqan, id, "decline", { reason: "مشغول بمشروع ثاني" });
    const v = (await page(p, p.itqan)).find((x) => x.id === id)!;
    expect(v.status).toBe("declined");
    expect(v.photos).toEqual([]);
  });

  it("never to a subcontractor without a live page link: he couldn't open it, so it proves nothing (Sara, 4هـ-1)", async () => {
    const p = await project();
    await as({ userId: owner }, (q) => q("select public.revoke_subcontractor_links($1)", [p.itqan.id]));
    await expectDenied(forward(owner, p, p.itqan.id), /no live link/);
    // nothing written, nothing queued
    expect((await asAdmin((q) => q("select 1 from public.maintenance_forwards where maintenance_id = $1", [p.request.id]))).rows).toHaveLength(0);
    // the choices say so, with his scope of work on the project under his name
    const c = await as({ userId: owner }, async (q) => (await q<{ subcontractor_id: string; link_live: boolean; scope: string; link_extendable: boolean }>("select subcontractor_id, link_live, scope, link_extendable from public.maintenance_forward_choices($1) where contract_id = $2", [org, p.contract.id])).rows);
    expect(c.find((x) => x.subcontractor_id === p.itqan.id)).toMatchObject({ link_live: false, scope: "دهان", link_extendable: false });
    // his link issued again → it goes
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [p.itqan.id, hash(token())]));
        await forward(owner, p, p.itqan.id);
  });

  it("an expired link (never revoked) is offered to extend in the dialog; extended, the request goes (piece 4ح)", async () => {
    const p = await project();
    await asAdmin((q) => q("update public.subcontractor_portal_links set expires_at = now() - interval '2 days' where subcontractor_id = $1 and revoked_at is null", [p.itqan.id]));
    const pick = async () => (await as({ userId: owner }, async (q) => (await q<{ subcontractor_id: string; link_live: boolean; link_extendable: boolean }>("select subcontractor_id, link_live, link_extendable from public.maintenance_forward_choices($1) where contract_id = $2", [org, p.contract.id])).rows)).find((x) => x.subcontractor_id === p.itqan.id);
    expect(await pick()).toMatchObject({ link_live: false, link_extendable: true });
    await expectDenied(forward(owner, p, p.itqan.id), /no live link/);
    await as({ userId: owner }, (q) => q("select public.extend_subcontractor_link($1)", [p.itqan.id]));
    expect(await pick()).toMatchObject({ link_live: true, link_extendable: true });
    await forward(owner, p, p.itqan.id);
  });

  it("the dialog offers «مدّد» only to who may extend it — the function's own rule (Munira, 4ح)", async () => {
    const p = await project();
    const canExtend = async (user: string) => (await as({ userId: user }, async (q) => (await q<{ subcontractor_id: string; can_extend: boolean }>("select subcontractor_id, can_extend from public.maintenance_forward_choices($1) where contract_id = $2", [org, p.contract.id])).rows)).find((x) => x.subcontractor_id === p.itqan.id)?.can_extend;
    expect(await canExtend(owner)).toBe(true);
    // the field supervisor forwards requests but has no costs.view: told to ask, no button
    expect(await canExtend(field)).toBe(false);
    await expectDenied(as({ userId: field }, (q) => q("select public.extend_subcontractor_link($1)", [p.itqan.id])), /not allowed/);
  });
});
