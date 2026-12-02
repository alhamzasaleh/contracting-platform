import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closePool, createUser, resetDatabase } from "./db";

/**
 * Each maker's own name for a material (owner, Dec 2026: Al-Jazeera's profile = «NEWTEX»): kept on
 * the brand row, 3–120 letters, written only by those who manage the catalogue, in the audit log.
 */
let owner: string, viewer: string, org: string, product: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009401");
  viewer = await createUser("966500009402");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    const line = (await q<{ id: string }>("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, coverage_per_unit) values ($1,'profile','بروفايل','profile_texture','kg',0.33) returning id", [org])).rows[0].id;
    product = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit) values ($1,$2,'بروفايل','profile_texture','kg') returning id", [org, line])).rows[0].id;
  });
});
afterAll(closePool);

describe("a brand row's maker name", () => {
  it("is kept and audited", async () => {
    await as({ userId: owner }, (q) => q("update public.products set trade_name = 'NEWTEX' where id = $1", [product]));
    const row = await as({ userId: owner }, (q) => q<{ trade_name: string }>("select trade_name from public.products where id = $1", [product]));
    expect(row.rows[0].trade_name).toBe("NEWTEX");
    const audit = await as({ userId: owner }, (q) => q<{ n: number }>("select count(*)::int n from public.audit_log where table_name = 'products' and record_id = $1::text and after->>'trade_name' = 'NEWTEX'", [product]));
    expect(audit.rows[0].n).toBeGreaterThan(0);
  });
  it("is 3–120 letters", async () => {
    await expect(as({ userId: owner }, (q) => q("update public.products set trade_name = 'SP' where id = $1", [product]))).rejects.toThrow(/check/);
    await expect(as({ userId: owner }, (q) => q("update public.products set trade_name = $2 where id = $1", [product, "x".repeat(121)]))).rejects.toThrow(/check/);
  });
  it("can't be written by someone who doesn't manage the catalogue", async () => {
    const r = await as({ userId: viewer }, (q) => q("update public.products set trade_name = 'OTHER' where id = $1 returning id", [product]));
    expect(r.rowCount).toBe(0);
    const row = await as({ userId: owner }, (q) => q<{ trade_name: string }>("select trade_name from public.products where id = $1", [product]));
    expect(row.rows[0].trade_name).toBe("NEWTEX");
  });
});

describe("one active row per named brand under a material (review)", () => {
  it("a hidden copy can't be shown while another copy of that brand is active", async () => {
    const { g, brand, a, b } = await as({ userId: owner }, async (q) => {
      const g = (await q<{ id: string }>("select equivalence_group_id id from public.products where id = $1", [product])).rows[0].id;
      const brand = (await q<{ id: string }>("insert into public.brands (organization_id, name, families) values ($1,'الجزيرة','{paint}') returning id", [org])).rows[0].id;
      const a = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, brand_id, name, category, purchase_unit) values ($1,$2,$3,'بروفايل','profile_texture','kg') returning id", [org, g, brand])).rows[0].id;
      const b = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, brand_id, name, category, purchase_unit, is_active) values ($1,$2,$3,'بروفايل','profile_texture','kg', false) returning id", [org, g, brand])).rows[0].id;
      return { g, brand, a, b };
    });
    expect(g && brand).toBeTruthy();
    await expect(as({ userId: owner }, (q) => q("update public.products set is_active = true where id = $1", [b]))).rejects.toThrow(/products_one_active_brand_row/);
    // hide the first, then the copy can come back
    await as({ userId: owner }, async (q) => {
      await q("update public.products set is_active = false where id = $1", [a]);
      await q("update public.products set is_active = true where id = $1", [b]);
    });
  });
});
