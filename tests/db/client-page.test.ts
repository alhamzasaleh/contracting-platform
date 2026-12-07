import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * One link for the client (owner, Dec 2026, choice «ب»): the link he already has opens every project
 * of his that was sent to him — listed first once there are two or more — and a «this project only»
 * link for someone else (his engineer, an agent) opens that project alone and can't answer for him.
 */
let owner: string, other: string, org: string, orgB: string, client: string, client2: string, clientB: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const PAY = JSON.stringify([{ label: "عند التوقيع", percent: 100, due_event: "signing" }]);
const svc = <T extends Record<string, unknown>>(sql: string, params: unknown[]) => as("service_role", (q) => q<T>(sql, params));

async function issuedQuote(cl: string, title: string, o = org, u = owner) {
  return as({ userId: u }, async (q: Q) => {
    const s = (await q<{ id: string }>("insert into public.surveys (organization_id, client_id, title) values ($1,$2,$3) returning id", [o, cl, title])).rows[0].id;
    const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service, survey_id) values ($1,$2,'interior',$3) returning id, number", [o, cl, s]);
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}','{\"workTypes\":[]}',1000,0,0,1000)", [o, r.rows[0].id]);
    await q("select public.issue_quote($1, current_date + 7)", [r.rows[0].id]);
    return r.rows[0];
  });
}
const quoteLink = (u: string, quote: string, t: string) => as({ userId: u }, (q) => q("select public.issue_quote_link($1,$2)", [quote, hash(t)]));
const shareQuote = (u: string, quote: string, t: string) => as({ userId: u }, (q) => q("select public.issue_share_link($1, null, $2)", [quote, hash(t)]));
type View = { stage: string; project: string | null; shared: boolean; projects: { number: string; kind: string; title: string | null; status: string }[] } | null;
const view = (n: string, t: string) => svc<{ v: View }>("select public.portal_view($1,$2) as v", [n, t]).then((r) => r.rows[0].v);
const single = (n: string, t: string) => svc<{ s: boolean | null }>("select public.portal_link_single($1,$2) as s", [n, t]).then((r) => r.rows[0].s);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009401");
  other = await createUser("966500009403");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  orgB = await as({ userId: other }, async (q) => (await q<{ id: string }>("select public.create_organization('Org B') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عبدالله السهلي','966549773333','1000000008') returning id", [org])).rows[0].id;
    client2 = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل ثاني','966549773334','1000000008') returning id", [org])).rows[0].id;
  });
  clientB = await as({ userId: other }, (q) => q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل ب','966500008888','1000000008') returning id", [orgB])).then((r) => r.rows[0].id);
});
afterAll(closePool);

describe("his link opens all his projects", () => {
  it("lists every project sent to him and opens each with the link he has; never one not sent or another client's", async () => {
    const a = await issuedQuote(client, "مجلس السهلي");
    const b = await issuedQuote(client, "ملحق السهلي");
    const notSent = await issuedQuote(client, "لم يرسل");
    const his2 = await issuedQuote(client2, "مشروع غيره");
    await quoteLink(owner, a.id, tok("a"));
    await quoteLink(owner, b.id, tok("b"));
    await quoteLink(owner, his2.id, tok("z"));
    const va = await view(a.number, tok("a"));
    expect(va?.shared).toBe(false);
    expect(va?.projects.map((x) => x.number).sort()).toEqual([a.number, b.number].sort());
    expect(va?.projects.find((x) => x.number === b.number)?.title).toBe("ملحق السهلي");
    // the other project opens with the same link
    expect((await view(b.number, tok("a")))?.project).toBe("ملحق السهلي");
    expect(await view(notSent.number, tok("a"))).toBeNull();
    expect(await view(his2.number, tok("a"))).toBeNull();
    // the other client's link knows only his own
    expect((await view(his2.number, tok("z")))?.projects.map((x) => x.number)).toEqual([his2.number]);
  });

  it("a draft contract still reads as the quote; a sent one as the contract; a revoked link opens nothing", async () => {
    const q = await issuedQuote(client, "فيلا الحمراء");
    await quoteLink(owner, q.id, tok("d"));
    const c = await as({ userId: owner }, (x) => x<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date, 10, 6, null, $2::jsonb) as r", [q.id, PAY])).then((r) => r.rows[0].r);
    expect((await view(q.number, tok("d")))?.projects.find((x) => x.title === "فيلا الحمراء")).toMatchObject({ number: q.number, kind: "quote" });
    await as({ userId: owner }, (x) => x("update public.contracts set status = 'sent' where id = $1", [c.id]));
    expect((await view(c.number, tok("d")))?.projects.find((x) => x.title === "فيلا الحمراء")).toMatchObject({ number: c.number, kind: "contract", status: "sent" });
    await asAdmin((x) => x("update public.client_portal_links set revoked_at = now() where contract_id = $1", [c.id]));
    expect(await view(c.number, tok("d"))).toBeNull();
    // his other links still work, without the revoked project
    const other = (await view(c.number, tok("a")));
    expect(other).toBeNull();
  });
});

describe("a link for someone else: this project only", () => {
  it("opens that project alone, says it is shared, and never another of his", async () => {
    const a = await issuedQuote(client, "مشروع للمهندس");
    const b = await issuedQuote(client, "مشروع آخر");
    await quoteLink(owner, a.id, tok("e"));
    await quoteLink(owner, b.id, tok("f"));
    await shareQuote(owner, a.id, tok("g"));
    const v = await view(a.number, tok("g"));
    expect(v?.shared).toBe(true);
    expect(v?.projects).toEqual([]);
    expect(await view(b.number, tok("g"))).toBeNull();
    expect(await single(a.number, tok("g"))).toBe(true);
    expect(await single(a.number, tok("e"))).toBe(false);
    // the client's own link isn't touched by it, nor lists it twice
    expect((await view(a.number, tok("e")))?.projects.filter((x) => x.number === a.number)).toHaveLength(1);
  });

  it("a new link for the client keeps the shared one; a new shared one replaces only the old shared one", async () => {
    const a = await issuedQuote(client, "استراحة");
    await quoteLink(owner, a.id, tok("h"));
    await shareQuote(owner, a.id, tok("i"));
    await quoteLink(owner, a.id, tok("j"));
    expect(await view(a.number, tok("h"))).toBeNull();
    expect(await view(a.number, tok("i"))).not.toBeNull();
    await shareQuote(owner, a.id, tok("k"));
    expect(await view(a.number, tok("i"))).toBeNull();
    expect(await view(a.number, tok("j"))).not.toBeNull();
  });

  it("follows the contract made from the quote; only quotes.manage with access issue it; other orgs can't", async () => {
    const q = await issuedQuote(client, "عقد مشترك");
    await quoteLink(owner, q.id, tok("l"));
    await shareQuote(owner, q.id, tok("m"));
    const c = await as({ userId: owner }, (x) => x<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date, 10, 6, null, $2::jsonb) as r", [q.id, PAY])).then((r) => r.rows[0].r);
    await as({ userId: owner }, (x) => x("update public.contracts set status = 'sent' where id = $1", [c.id]));
    expect((await view(c.number, tok("m")))?.shared).toBe(true);
    await as({ userId: owner }, (x) => x("select public.issue_share_link(null, $1, $2)", [c.id, hash(tok("n"))]));
    expect(await view(c.number, tok("m"))).toBeNull();
    expect((await view(c.number, tok("n")))?.stage).toBe("contract");
    await expectDenied(shareQuote(other, q.id, tok("o")), /not allowed/);
    const notIssued = await as({ userId: owner }, (x) => x<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client])).then((r) => r.rows[0].id);
    await expectDenied(shareQuote(owner, notIssued, tok("p")), /not issued/);
    void clientB;
  });
});

describe("review: the view-only flag is the database's", () => {
  it("staff can't turn a view-only link into the client's link, or the client's into view-only, nor insert one", async () => {
    const a = await issuedQuote(client, "حارس الرابط");
    await quoteLink(owner, a.id, tok("q"));
    await shareQuote(owner, a.id, tok("r"));
    await expectDenied(as({ userId: owner }, (q) => q("update public.client_portal_links set single = false where token_hash = $1", [hash(tok("r"))])), /only be revoked/);
    await expectDenied(as({ userId: owner }, (q) => q("update public.client_portal_links set single = true where token_hash = $1", [hash(tok("q"))])), /only be revoked/);
    // revoking still works
    await as({ userId: owner }, (q) => q("update public.client_portal_links set revoked_at = now() where token_hash = $1", [hash(tok("r"))]));
    expect(await view(a.number, tok("r"))).toBeNull();
    expect(await single(a.number, tok("q"))).toBe(false);
  });

  it("a quote with a draft contract gets no view-only quote link (it would never follow the contract)", async () => {
    const q = await issuedQuote(client, "مسودة عقد");
    await quoteLink(owner, q.id, tok("s"));
    await as({ userId: owner }, (x) => x("select public.create_contract($1, current_date, 10, 6, null, $2::jsonb)", [q.id, PAY]));
    await expectDenied(shareQuote(owner, q.id, tok("t")), /a contract exists/);
  });

  it("a view-only link alone never tells the partner's page the client has the offer", async () => {
    const src = await svc<{ d: string }>("select pg_get_functiondef('public.marketer_portal_view(text,text,text)'::regprocedure) as d", []).then((r) => r.rows[0].d).catch(async () =>
      svc<{ d: string }>("select pg_get_functiondef(p.oid) as d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'marketer_portal_view'", []).then((r) => r.rows[0].d));
    expect(src).toMatch(/pl\.quote_id = q\.id and not pl\.single/);
  });
});
