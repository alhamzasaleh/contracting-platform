import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Owner report (Dec 2026, PO-2026-001): a purchase line linked to a bill-of-quantities line keeps
 * what was bought and names the quoted product it stands for (`plan_product_id`).
 */
let owner: string, ownerB: string, org: string, orgB: string, jotun: string, foreign: string, item: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500000951");
  ownerB = await createUser("966500000952");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  orgB = await as({ userId: ownerB }, async (q) => (await q<{ id: string }>("select public.create_organization('Org B') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  jotun = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.products (organization_id, name, category, purchase_unit) values ($1,'أساس خارجي','exterior_primer','L') returning id", [org])).rows[0].id);
  foreign = await as({ userId: ownerB }, async (q) => (await q<{ id: string }>("insert into public.products (organization_id, name, category, purchase_unit) values ($1,'أساس','exterior_primer','L') returning id", [orgB])).rows[0].id);
  item = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.inventory_items (organization_id, name, unit, is_general) values ($1,'MAX PRIMER','pack',true) returning id", [org])).rows[0].id);
});
afterAll(closePool);

const line = (plan: string | null, kind = "material") =>
  as({ userId: owner }, async (q) => {
    const p = (await q<{ id: string }>("insert into public.purchases (organization_id, subtotal, vat, total) values ($1,226.8,0,226.8) returning id", [org])).rows[0].id;
    await q(
      "insert into public.purchase_lines (organization_id, purchase_id, seq, kind, item_id, description, quantity, unit, unit_price, amount, plan_product_id) values ($1,$2,1,$3,$4,'MAX PRIMER',2,'pack',113.4,226.8,$5)",
      [org, p, kind, kind === "material" ? item : null, plan],
    );
    return (await q<{ plan_product_id: string | null }>("select plan_product_id from public.purchase_lines where purchase_id = $1", [p])).rows[0].plan_product_id;
  });

describe("a purchase line standing for a bill-of-quantities line", () => {
  it("keeps the quoted product it covers", async () => {
    expect(await line(jotun)).toBe(jotun);
  });
  it("never another organization's product", async () => {
    await expectDenied(line(foreign), /plan product not found/);
  });
  it("only on a material line", async () => {
    await expectDenied(line(jotun, "expense"), /only a material line/);
  });
});
