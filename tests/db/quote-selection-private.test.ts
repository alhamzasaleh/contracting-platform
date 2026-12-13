import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * A quote version's inputs (`selection`: target margin, risk reserve, an items quote's costs per line)
 * are read only with costs.view (owner, Dec 2026). quotes.view alone reads the client's view, totals
 * and the project type / labour choice the contract and schedule need — never the margin or costs.
 */
let owner: string, viewer: string, outsider: string;
let org: string, quote: string;
const SEL = JSON.stringify({ kind: "items", serviceId: null, marginPercent: 25, contingencyPercent: 5,
  options: { projectType: "labour" }, labour: { source: "team", teamId: "11111111-1111-1111-1111-111111111111" },
  lines: [{ name: "كاميرا", qty: 2, cost: 300 }] });

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009101");
  viewer = await createUser("966500009102");
  outsider = await createUser("966500009103");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org S') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  await as({ userId: outsider }, (q) => q("select public.create_organization('Org T')"));
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'عميل','966511110000') returning id", [org])).rows[0].id;
    quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,$3::jsonb,'{}','{\"total\":1000}',1000,1000)", [org, quote, SEL]);
  });
});
afterAll(closePool);

describe("quote version inputs need costs.view", () => {
  it("quotes.view alone reads the version but not its selection", async () => {
    await as({ userId: viewer }, async (q) => {
      const r = await q<{ total: string }>("select id, version, total, client_view, quantities, problems from public.quote_versions where quote_id = $1", [quote]);
      expect(r.rows).toHaveLength(1);
    });
    await as({ userId: viewer }, (q) => expectDenied(q("select selection from public.quote_versions where quote_id = $1", [quote]), /permission denied/));
    await as({ userId: viewer }, (q) => expectDenied(q("select * from public.quote_versions where quote_id = $1", [quote]), /permission denied/));
  });

  it("the selection is given only with costs.view", async () => {
    await as({ userId: viewer }, (q) => expectDenied(q("select * from public.quote_selections($1, array[1])", [quote]), /not allowed/));
    await as({ userId: outsider }, (q) => expectDenied(q("select * from public.quote_selections($1, array[1])", [quote]), /not allowed/));
    const rows = await as({ userId: owner }, async (q) => (await q<{ version: number; selection: { marginPercent: number } }>("select * from public.quote_selections($1, array[1])", [quote])).rows);
    expect(rows).toEqual([{ version: 1, selection: expect.objectContaining({ marginPercent: 25 }) }]);
  });

  it("quotes.view reads the project type and labour choice, without margin or costs", async () => {
    const rows = await as({ userId: viewer }, async (q) => (await q<{ version: number; project_type: string; labour: unknown }>("select * from public.quote_version_facts($1, array[1])", [quote])).rows);
    expect(rows).toEqual([{ version: 1, project_type: "labour", labour: { source: "team", teamId: "11111111-1111-1111-1111-111111111111", externalId: null } }]);
    expect(JSON.stringify(rows)).not.toMatch(/marginPercent|cost/);
    await as({ userId: outsider }, (q) => expectDenied(q("select * from public.quote_version_facts($1, array[1])", [quote]), /not allowed/));
  });
});
