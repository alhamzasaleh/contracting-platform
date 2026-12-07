import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * One page per client (owner, Dec 2026, choice «ب»): /c/<CL>/<token> lists every project of his
 * that was sent to him (quotes and contracts), and opens each one with the same token — never
 * another client's, never one not sent or whose link was revoked.
 */
let owner: string, sup: string, other: string, org: string, orgB: string, client: string, client2: string, clientB: string, clientNo: string;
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
const pageLink = (u: string, cl: string, t: string) => as({ userId: u }, (q) => q<{ id: string }>("select public.issue_client_page_link($1,$2) as id", [cl, hash(t)]).then((r) => r.rows[0].id));
type Page = { client: { name: string; number: string }; org: { name: string }; projects: { number: string; kind: string; title: string | null; service: string; status: string }[] } | null;
const page = (n: string, t: string) => svc<{ v: Page }>("select public.client_page_view($1,$2) as v", [n, t]).then((r) => r.rows[0].v);
const view = (n: string, t: string) => svc<{ v: { stage: string; project: string; client_page: string | null } | null }>("select public.portal_view($1,$2) as v", [n, t]).then((r) => r.rows[0].v);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009401");
  sup = await createUser("966500009402");
  other = await createUser("966500009403");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  orgB = await as({ userId: other }, async (q) => (await q<{ id: string }>("select public.create_organization('Org B') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'supervisor')", [org, sup]);
    const c = (await q<{ id: string; number: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عبدالله السهلي','966549773333','1000000008') returning id, number", [org])).rows[0];
    client = c.id;
    clientNo = c.number;
    client2 = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل ثاني','966549773334','1000000008') returning id", [org])).rows[0].id;
  });
  clientB = await as({ userId: other }, (q) => q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل ب','966500008888','1000000008') returning id", [orgB])).then((r) => r.rows[0].id);
});
afterAll(closePool);

describe("the client's own page", () => {
  it("lists every project sent to him, each opening with the same token; nothing not sent", async () => {
    const a = await issuedQuote(client, "مجلس السهلي");
    const b = await issuedQuote(client, "ملحق السهلي");
    const notSent = await issuedQuote(client, "لم يرسل");
    const his2 = await issuedQuote(client2, "مشروع غيره");
    await quoteLink(owner, a.id, tok("a"));
    await quoteLink(owner, b.id, tok("b"));
    await quoteLink(owner, his2.id, tok("z"));
    const T = tok("c");
    await pageLink(owner, client, T);
    const p = await page(clientNo, T);
    expect(p?.client.name).toBe("عبدالله السهلي");
    expect(p?.projects.map((x) => x.number).sort()).toEqual([a.number, b.number].sort());
    expect(p?.projects.find((x) => x.number === a.number)?.title).toBe("مجلس السهلي");
    // the project's own page opens with his page's token
    expect((await view(a.number, T))?.project).toBe("مجلس السهلي");
    // opened from his page: the way back to it; opened with the project's own link: none
    expect((await view(a.number, T))?.client_page).toBe(clientNo);
    expect((await view(a.number, tok("a")))?.client_page).toBeNull();
    // never a quote that wasn't sent, another client's, or by a wrong number
    expect(await view(notSent.number, T)).toBeNull();
    expect(await view(his2.number, T)).toBeNull();
    expect(await page("CL-2099-999", T)).toBeNull();
    // the quote's own link still works
    expect((await view(a.number, tok("a")))?.stage).toBe("quote");
  });

  it("follows the contract made from the quote; a revoked project link closes it here too", async () => {
    const q = await issuedQuote(client, "فيلا الحمراء");
    await quoteLink(owner, q.id, tok("d"));
    const T = tok("e");
    await pageLink(owner, client, T);
    const c = await as({ userId: owner }, (x) => x<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date, 10, 6, null, $2::jsonb) as r", [q.id, PAY])).then((r) => r.rows[0].r);
    await as({ userId: owner }, (x) => x("update public.contracts set status = 'sent' where id = $1", [c.id]));
    const p = await page(clientNo, T);
    const row = p?.projects.find((x) => x.title === "فيلا الحمراء");
    expect(row).toMatchObject({ number: c.number, kind: "contract", status: "sent" });
    expect((await view(c.number, T))?.stage).toBe("contract");
    await asAdmin((x) => x("update public.client_portal_links set revoked_at = now() where contract_id = $1", [c.id]));
    expect(await view(c.number, T)).toBeNull();
    expect((await page(clientNo, T))?.projects.some((x) => x.number === c.number)).toBe(false);
  });

  it("a new page link replaces the old; revoking closes the page and its doors", async () => {
    const q = await issuedQuote(client, "استراحة");
    await quoteLink(owner, q.id, tok("f"));
    const T1 = tok("g");
    const T2 = tok("h");
    await pageLink(owner, client, T1);
    await pageLink(owner, client, T2);
    expect(await page(clientNo, T1)).toBeNull();
    expect(await page(clientNo, T2)).not.toBeNull();
    await as({ userId: owner }, (x) => x("select public.revoke_client_page_links($1)", [client]));
    expect(await page(clientNo, T2)).toBeNull();
    expect(await view(q.number, T2)).toBeNull();
    expect((await view(q.number, tok("f")))?.stage).toBe("quote");
  });

  it("only staff who manage quotes and see all his projects issue it; no one writes the table; other orgs can't", async () => {
    await expectDenied(pageLink(other, client, tok("i")), /not allowed/);
    await expectDenied(pageLink(owner, clientB, tok("j")), /not allowed/);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.client_page_links (organization_id, client_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '1 day')", [org, client, hash(tok("k"))])));
    // a supervisor limited to assigned projects can't open a page that shows all of them
    await as({ userId: owner }, (q) => q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, sup]));
    const q = await issuedQuote(client, "مشروع مخصص");
    await as({ userId: owner }, (x) => x("select public.create_contract($1, current_date, 10, 6, null, $2::jsonb)", [q.id, PAY]));
    await expectDenied(pageLink(sup, client, tok("l")), /not allowed/);
    // anon / signed-in users can't call the view
    await expectDenied(as({ userId: owner }, (x) => x("select public.client_page_view($1,$2)", [clientNo, tok("h")])));
  });
});

describe("review fixes", () => {
  it("a draft contract (not sent yet) still reads as the quote — never «contract awaiting your signature»", async () => {
    const q = await issuedQuote(client, "مسودة عقد");
    await quoteLink(owner, q.id, tok("m"));
    const T = tok("n");
    await pageLink(owner, client, T);
    await as({ userId: owner }, (x) => x("select public.create_contract($1, current_date, 10, 6, null, $2::jsonb)", [q.id, PAY]));
    const row = (await page(clientNo, T))?.projects.find((x) => x.title === "مسودة عقد");
    expect(row).toMatchObject({ number: q.number, kind: "quote" });
  });

  it("tells staff whether they may issue it (quotes.manage + every project of his)", async () => {
    const can = (u: string, cl: string) => as({ userId: u }, (x) => x<{ ok: boolean }>("select public.client_page_allowed_for($1) as ok", [cl])).then((r) => r.rows[0].ok);
    expect(await can(owner, client)).toBe(true);
    // a supervisor limited to assigned projects never issues it — the page opens every project of his, also future ones
    expect(await can(sup, client)).toBe(false);
    expect(await can(owner, clientB)).toBe(false);
  });

  it("a malformed token never reaches the lookup", async () => {
    expect(await page(clientNo, "x")).toBeNull();
  });
});
