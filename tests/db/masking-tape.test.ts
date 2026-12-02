import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { as, asAdmin, closePool, createUser, resetDatabase } from "./db";

/**
 * Masking tape by length (owner, Dec 2026: «every 100 m² needs at least 20 linear metres»): a new
 * category counted in metres per roll, and the editable rate 0.2 m per painted m².
 */
let owner: string, org: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009501");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("select public.seed_pricing_engine($1)", [org]));
});
afterAll(closePool);

describe("masking tape by length", () => {
  it("is seeded as a roll of 18.3 m in its own category", async () => {
    const r = await as({ userId: owner }, (q) =>
      q(`select g.category as line_category, g.contents_per_pack::float as line_contents, p.category, p.contents_per_pack::float as contents,
                k.size::float as size, k.label, cp.unit_price::float as price
           from public.equivalence_groups g join public.products p on p.equivalence_group_id = g.id
           join public.product_packs k on k.product_id = p.id
           join public.product_current_prices cp on cp.pack_id = k.id
          where g.role = 'masking_tape'`),
    );
    expect(r.rows).toEqual([{ line_category: "masking_tape", line_contents: 18.3, category: "masking_tape", contents: 18.3, size: 18.3, label: "لفة 18.3 م", price: 6 }]);
  });

  it("seeds the rate 0.2 m per painted m², editable", async () => {
    const r = await as({ userId: owner }, (q) => q<{ value: string; unit: string }>("select value::float as value, unit from public.consumption_rates where organization_id = $1 and key = 'interior.maskingTapePerM2'", [org]));
    expect(r.rows).toEqual([{ value: 0.2, unit: "m" }]);
    await as({ userId: owner }, (q) => q("update public.consumption_rates set value = 0.25 where organization_id = $1 and key = 'interior.maskingTapePerM2'", [org]));
  });

  it("accepts the new category on lines and products, and still refuses an unknown one", async () => {
    await as({ userId: owner }, (q) =>
      q("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, contents_per_pack) values ($1,'masking_tape','شريط لاصق 50م','masking_tape','roll',50)", [org]),
    );
    await expect(
      as({ userId: owner }, (q) => q("insert into public.products (organization_id, name, category, purchase_unit) values ($1,'x','tape_x','roll')", [org])),
    ).rejects.toThrow(/products_category_check/);
  });

  it("moves an existing line counted by m² to 18.3 m rolls, keeping its price", async () => {
    const ids = await as({ userId: owner }, async (q) => {
      const g = (await q<{ id: string }>("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, contents_per_pack) values ($1,'masking_tape','شريط قديم','sundry','roll',60) returning id", [org])).rows[0].id;
      const p = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit, contents_per_pack) values ($1,$2,'شريط لاصق (≈60 م²)','sundry','roll',60) returning id", [org, g])).rows[0].id;
      const k = (await q<{ id: string }>("insert into public.product_packs (organization_id, product_id, size, label) values ($1,$2,60,'لفة') returning id", [org, p])).rows[0].id;
      await q("insert into public.product_prices (organization_id, product_id, pack_id, unit_price) values ($1,$2,$3,6)", [org, p, k]);
      // a roll read from a supplier's quote with its own length keeps it (its price is that roll's)
      const p2 = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit, contents_per_pack) values ($1,$2,'شريط لاصق (≈60 م²)','sundry','roll',60) returning id", [org, g])).rows[0].id;
      await q("insert into public.product_packs (organization_id, product_id, size, label) values ($1,$2,60,'لفة 45.7 م × 5 سم')", [org, p2]);
      // a sundry of another role stays as it is
      await q("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, contents_per_pack) values ($1,'floor_nylon','نايلون قديم','sundry','roll',50)", [org]);
      return { g, p, k };
    });
    const sql = readFileSync("supabase/migrations/20270218000001_masking_tape_length.sql", "utf8");
    const convert = sql.slice(sql.indexOf("with lines as ("), sql.indexOf("-- the new rate"));
    await asAdmin((q) => q(convert));
    const r = await as({ userId: owner }, (q) =>
      q(`select g.category as line_category, g.contents_per_pack::float as line_contents, p.category, p.contents_per_pack::float as contents,
                k.size::float as size, k.label, (select unit_price::float from public.product_prices where pack_id = k.id) as price,
                (select category from public.equivalence_groups where name = 'نايلون قديم') as nylon
           from public.equivalence_groups g, public.products p, public.product_packs k where g.id = $1 and p.id = $2 and k.id = $3`, [ids.g, ids.p, ids.k]),
    );
    const other = await as({ userId: owner }, (q) => q("select k.size::float as size, p.name, p.category from public.product_packs k join public.products p on p.id = k.product_id where p.equivalence_group_id = $1 and k.label = 'لفة 45.7 م × 5 سم'", [ids.g]));
    expect(other.rows).toEqual([{ size: 60, name: "شريط لاصق 18.3 م", category: "masking_tape" }]);
    expect(r.rows).toEqual([{ line_category: "masking_tape", line_contents: 18.3, category: "masking_tape", contents: 18.3, size: 18.3, label: "لفة 18.3 م", price: 6, nylon: "sundry" }]);
  });
});
