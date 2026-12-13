import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asServer, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * The owner's own price for one item line (owner, Dec 2026): a line typed under the minimum margin
 * needs the owner's approval before anyone else issues the quote, even when the quote's own margin
 * is above the minimum — checked by the database, not only by the app.
 */
let owner: string, sup: string, org: string, client: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500019001");
  sup = await createUser("966500019002");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'supervisor')", [org, sup]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name, id_number) values ($1,'966500018888','عميل','1000000008') returning id", [org])).rows[0].id;
  });
});
afterAll(closePool);

/** A draft items quote whose frozen cost lines carry one typed line (margin `lineMargin`); quote margin 25 %. */
async function quoteWith(lineMargin: number | null): Promise<string> {
  return as({ userId: sup }, async (q) => {
    const id = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    const v = (await asServer<{ id: string }>(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000) returning id", [org, id])).rows[0].id;
    const lines = [
      { name: "كاميرا", cost: 3000, price: 640, total: 5120, manual: lineMargin != null, marginPercent: lineMargin ?? 28 },
      { name: "تركيب", cost: 750, price: 1000, total: 1000, manual: false, marginPercent: 25 },
    ];
    await asServer(q, "insert into public.quote_version_costs (quote_version_id, organization_id, cost, cost_with_contingency, margin_percent, lines, purchase_list) values ($1,$2,3750,3750,25,$3,'[]')", [v, org, JSON.stringify(lines)]);
    return id;
  });
}

describe("a line priced by hand under the minimum", () => {
  it("someone without approvals.decide can't issue it until the owner approves", async () => {
    const quote = await quoteWith(15.1);
    await expectDenied(as({ userId: sup }, (q) => q("select public.issue_quote($1, null)", [quote])), /approval/);
    await as({ userId: sup }, (q) => q("insert into public.approvals (organization_id, kind, entity, entity_id, details) values ($1,'quote_margin','quote',$2,'{\"version\":1}')", [org, quote]));
    await as({ userId: owner }, (q) => q("update public.approvals set status = 'approved' where entity_id = $1 and status = 'pending'", [quote]));
    await as({ userId: sup }, (q) => q("select public.issue_quote($1, null)", [quote]));
    const s = await asAdmin((q) => q<{ status: string }>("select status from public.quotes where id = $1", [quote]));
    expect(s.rows[0].status).toBe("issued");
  });

  it("a typed line above the minimum, or none typed, issues as before; the owner issues it himself", async () => {
    for (const m of [22.38, null]) {
      const quote = await quoteWith(m);
      await as({ userId: sup }, (q) => q("select public.issue_quote($1, null)", [quote]));
    }
    const low = await quoteWith(-8.68);
    await as({ userId: owner }, (q) => q("select public.issue_quote($1, null)", [low]));
  });

  it("the helper isn't callable by users", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("select private.manual_line_below_min(gen_random_uuid(), 20)")), /permission|denied/);
  });
});
