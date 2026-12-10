import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";

/**
 * Linked pages (owner, Nov 2026): a notification opens the page that explains it — for each
 * recipient by what he may open (contract → project → the general page; none when he can't).
 */
let owner: string, finOnly: string, finProj: string, costPur: string, costOnly: string, costProj: string, org: string, contract: string, number: string;
const member = (user: string, grant: string[], deny: string[]) =>
  asAdmin((q) => q("insert into public.memberships (organization_id, user_id, role, permission_overrides) values ($1,$2,'viewer',$3::jsonb)", [org, user, JSON.stringify({ grant, deny })]));

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009601");
  finOnly = await createUser("966500009602");
  finProj = await createUser("966500009603");
  costPur = await createUser("966500009604");
  costOnly = await createUser("966500009605");
  costProj = await createUser("966500009606");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await member(finOnly, ["finance.view"], ["quotes.view", "projects.view"]);
  await member(finProj, ["finance.view", "projects.view"], ["quotes.view"]);
  await member(costPur, ["costs.view", "purchases.view"], ["quotes.view", "projects.view"]);
  await member(costOnly, ["costs.view"], ["quotes.view", "projects.view", "purchases.view"]);
  // projects.view alone can't read the contract behind the project page (contracts RLS)
  await member(costProj, ["costs.view", "projects.view", "purchases.view"], ["quotes.view", "finance.view"]);
  ({ contract, number } = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name, id_number) values ($1,'966500008831','أبو سالم','1000000008') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const c = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'sent') returning id, number", [org, quote, client])).rows[0];
    return { contract: c.id, number: c.number };
  }));
});
afterAll(closePool);

const linkOf = async (user: string, kind: string) =>
  (await asAdmin((q) => q<{ link: string | null }>("select link from public.notifications where user_id = $1 and kind = $2", [user, kind]))).rows[0]?.link;

describe("payments open the contract, else the project, else the reports", () => {
  it("by what each recipient may open", async () => {
    await asAdmin((q) => q("select private.notify($1,'finance.view','payment_received','{}'::jsonb,'/reports','t1',$2)", [org, contract]));
    expect(await linkOf(owner, "payment_received")).toBe(`/projects/${number}?tab=payments#payments`);
    expect(await linkOf(finProj, "payment_received")).toBe(`/projects/${number}`);
    expect(await linkOf(finOnly, "payment_received")).toBe("/reports");
  });
});

describe("over budget / losing open the project's cost card", () => {
  it("else the costs page for purchasing staff, else no link (never a page he can't open)", async () => {
    await asAdmin((q) => q("select private.notify($1,'costs.view','project_over_budget','{}'::jsonb,'/purchases/costs','t2',$2)", [org, contract]));
    expect(await linkOf(owner, "project_over_budget")).toBe(`/projects/${number}?tab=costs`);
    expect(await linkOf(costPur, "project_over_budget")).toBe("/purchases/costs");
    expect(await linkOf(costOnly, "project_over_budget")).toBeNull();
    // the project file's costs tab opens with projects.view + costs.view (Dec 2026)
    expect(await linkOf(costProj, "project_over_budget")).toBe(`/projects/${number}?tab=costs`);
  });
});

describe("other notifications keep their link", () => {
  it("a maintenance or quote link is untouched", async () => {
    await asAdmin((q) => q("select private.notify($1,'finance.view','commission_due','{}'::jsonb,'/partners?k=x','t3',$2)", [org, contract]));
    expect(await linkOf(finOnly, "commission_due")).toBe("/partners?k=x");
  });
});
