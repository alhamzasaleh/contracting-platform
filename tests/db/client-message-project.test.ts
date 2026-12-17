import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Automatic WhatsApp names the project, never our numbering (owner, Dec 2026: «they don't know our
 * numbers»): `client_message_project` gives the sender the project of a queued message — its own
 * contract, the contract number it names (partner / subcontractor) or the quote's (reminder) — only
 * within the message's organization, and only to the service role.
 */
let owner: string, other: string, org: string, org2: string, contract: string, quote: string;

const queue = (o: string, c: string | null, kind: string, params: object) =>
  asAdmin(async (q) => (await q<{ id: string }>("insert into public.client_messages (organization_id, contract_id, phone, kind, params) values ($1,$2,'966549770001',$3,$4::jsonb) returning id", [o, c, kind, JSON.stringify(params)])).rows[0].id);
const project = (id: string) => as("service_role", async (q) => (await q<{ p: Record<string, string | null> | null }>("select public.client_message_project($1) as p", [id])).rows[0].p);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009601");
  other = await createUser("966500009602");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org W') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  org2 = await as({ userId: other }, async (q) => (await q<{ id: string }>("select public.create_organization('Org X') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  const make = (u: string, o: string, title: string) => as({ userId: u }, async (q) => {
    const cl = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'سعد السهلي','966549770001') returning id", [o])).rows[0].id;
    const s = (await q<{ id: string }>("insert into public.surveys (organization_id, client_id, title) values ($1,$2,$3) returning id", [o, cl, title])).rows[0].id;
    return (await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service, survey_id) values ($1,$2,'interior',$3) returning id, number", [o, cl, s])).rows[0];
  });
  const qt = await make(owner, org, "مجلس السهلي");
  quote = qt.number;
  await make(other, org2, "مشروع منظمة ثانية"); // the same quote number in another organization
  contract = await asAdmin(async (q) => {
    await q("set local session_replication_role = replica"); // a fixture contract without the workflow
    const cl = (await q<{ id: string }>("select id from public.clients where organization_id = $1 limit 1", [org])).rows[0].id;
    return (await q<{ id: string }>("insert into public.contracts (organization_id, number, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, title) values ($1,'C-2026-088',$3,1,$2,'interior',current_date,10,1000,'accepted','مجلس السهلي') returning id", [org, cl, qt.id])).rows[0].id;
  });
});
afterAll(closePool);

describe("client_message_project", () => {
  it("the message's own contract, a contract number it names, or the quote's", async () => {
    // a contract also says whether it is supply only (Dec 2026: «عند الاستلام» in its payment line)
    const want = { title: "مجلس السهلي", service: "interior", client: "سعد السهلي" };
    expect(await project(await queue(org, contract, "payment_request", { contract: "C-2026-088" }))).toEqual({ ...want, supply: false });
    expect(await project(await queue(org, null, "sub_paid", { project: "C-2026-088", voucher: "SP-2026-001" }))).toEqual({ ...want, supply: false });
    expect(await project(await queue(org, null, "partner_paid", { contract: "C-2026-088" }))).toEqual({ ...want, supply: false });
    expect(await project(await queue(org, null, "quote_pending", { number: quote }))).toEqual(want);
    // nothing to name: no project
    expect(await project(await queue(org, null, "survey_booked", { date: "2026-12-06" }))).toBeNull();
  });

  it("never another organization's project, and never for signed-in users", async () => {
    // org2 holds the same quote number: a message of org2 reads org2's quote only
    const id = await queue(org2, null, "quote_pending", { number: quote });
    expect((await project(id))?.title).toBe("مشروع منظمة ثانية");
    // a contract number of org named by org2's message finds nothing
    expect(await project(await queue(org2, null, "sub_paid", { project: "C-2026-088" }))).toBeNull();
    await expectDenied(as({ userId: owner }, (q) => q("select public.client_message_project($1)", [id])));
    await expectDenied(as("anon", (q) => q("select public.client_message_project($1)", [id])));
  });
});
