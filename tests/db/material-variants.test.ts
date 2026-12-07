import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * One material, its options underneath (owner, Dec 2026: «the omega is one material — 0.4 / 0.5 / 0.6
 * are its thicknesses»). Specs live on the brand row (products); materials that differ only by them
 * are merged into one, keeping the merged MT numbers.
 */
let owner: string, ownerB: string;
let org: string, orgB: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009401");
  ownerB = await createUser("966500009402");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  orgB = await as({ userId: ownerB }, async (q) => (await q<{ id: string }>("select public.create_organization('Org B') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
});
afterAll(closePool);

const run = <T extends import("pg").QueryResultRow>(sql: string, params: unknown[] = [], user = owner) =>
  as({ userId: user }, (q) => q<T>(sql, params));
const id = async (sql: string, params: unknown[], user = owner) => (await run<{ id: string }>(sql, params, user)).rows[0].id;

const line = (o: string, role: string, name: string, cat: string, unit: string, user = owner) =>
  id("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, length_m) values ($1,$2,$3,$4,$5,3) returning id", [o, role, name, cat, unit], user);
const brand = (o: string, name: string, user = owner) => id("insert into public.brands (organization_id, name) values ($1,$2) returning id", [o, name], user);
const row = (o: string, g: string, b: string | null, name: string, cat: string, unit: string, opt: { gauge?: number; width?: number; thickness?: number } = {}, user = owner) =>
  id(
    "insert into public.products (organization_id, equivalence_group_id, brand_id, name, category, purchase_unit, gauge_mm, width_mm, thickness_mm) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id",
    [o, g, b, name, cat, unit, opt.gauge ?? null, opt.width ?? null, opt.thickness ?? null],
    user,
  );

describe("an option's specs are on its row", () => {
  it("gauge only on bars, width only on studs / tracks, thickness only on boards", async () => {
    const g = await line(org, "omega", "أوميغا", "omega", "bar");
    const p = await row(org, g, null, "أوميغا", "omega", "bar", { gauge: 0.5, width: 75, thickness: 12.5 });
    const r = await run("select gauge_mm, width_mm, thickness_mm from public.products where id = $1", [p]);
    expect(r.rows).toEqual([{ gauge_mm: "0.50", width_mm: null, thickness_mm: null }]);
    const s = await line(org, "stud", "قائم", "stud", "bar");
    const sp = await row(org, s, null, "قائم", "stud", "bar", { gauge: 0.6, width: 75 });
    expect((await run("select gauge_mm, width_mm from public.products where id = $1", [sp])).rows).toEqual([{ gauge_mm: "0.60", width_mm: "75.0" }]);
    await expectDenied(run("update public.products set gauge_mm = 20 where id = $1", [p]));
  });

  it("one active row per brand AND option: Knauf 0.4 and Knauf 0.5 under one omega, never Knauf 0.5 twice", async () => {
    const g = await line(org, "omega", "أوميغا 2", "omega", "bar");
    const k = await brand(org, "Knauf");
    await row(org, g, k, "أوميغا", "omega", "bar", { gauge: 0.4 });
    await row(org, g, k, "أوميغا", "omega", "bar", { gauge: 0.5 });
    await row(org, g, k, "أوميغا", "omega", "bar");
    await expectDenied(row(org, g, k, "أوميغا", "omega", "bar", { gauge: 0.5 }), /products_one_active_brand_row|duplicate/);
    // a hidden copy may stay
    await run("insert into public.products (organization_id, equivalence_group_id, brand_id, name, category, purchase_unit, gauge_mm, is_active) values ($1,$2,$3,'أوميغا','omega','bar',0.5,false)", [org, g, k]);
  });

  it("a material no longer carries a gauge / width / thickness", async () => {
    const g = await line(org, "c_channel", "قطاع C", "c_channel", "bar");
    await run("update public.equivalence_groups set gauge_mm = 0.5, width_mm = 75, thickness_mm = 12 where id = $1", [g]);
    expect((await run("select gauge_mm, width_mm, thickness_mm from public.equivalence_groups where id = $1", [g])).rows).toEqual([{ gauge_mm: null, width_mm: null, thickness_mm: null }]);
  });
});

describe("price alerts name the option", () => {
  it("a rise on the 0.5 mm omega says «حديد 0.5 مم»", async () => {
    const g = await line(org, "omega", "أوميغا للتنبيه", "omega", "bar");
    const p = await row(org, g, null, "أوميغا للتنبيه", "omega", "bar", { gauge: 0.5 });
    const pack = await id("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,3) returning id", [org, p]);
    const sup = await id("insert into public.suppliers (organization_id, name) values ($1,'مورد التنبيه') returning id", [org]);
    await run("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, effective_from) values ($1,$2,$3,$4,10,current_date - 10)", [org, p, pack, sup]);
    await run("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price) values ($1,$2,$3,$4,13)", [org, p, pack, sup]);
    const n = await asAdmin((q) => q<{ material: string }>("select params->>'material' material from public.notifications where kind = 'price_rise' and organization_id = $1", [org]));
    expect(n.rows[0]?.material).toBe("أوميغا للتنبيه · حديد 0.5 مم");
  });
});

describe("merging materials that differ only by their specs", () => {
  it("studs of three widths become one material; rows, packs, prices and stock links stay; old numbers kept", async () => {
    const k = await brand(org, "Gyproc");
    const a = await line(org, "stud", "قوائم (ستد)", "stud", "bar");
    const b = await line(org, "stud", "قوائم (ستد) — عرض 75 مم", "stud", "bar");
    const c = await line(org, "stud", "قوائم (ستد) — عرض 50 مم — حديد 0.6 مم", "stud", "bar");
    const pa = await row(org, a, k, "قوائم (ستد)", "stud", "bar");
    const pb = await row(org, b, k, "قوائم (ستد) — عرض 75 مم", "stud", "bar", { width: 75 });
    const pc = await row(org, c, k, "قوائم (ستد) — عرض 50 مم", "stud", "bar", { width: 50, gauge: 0.6 });
    const pack = await id("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,3) returning id", [org, pb]);
    await run("insert into public.product_prices (organization_id, product_id, pack_id, unit_price) values ($1,$2,$3,14)", [org, pb, pack]);
    const item = await id("insert into public.inventory_items (organization_id, name, unit, product_id) values ($1,'ستد 75','bar',$2) returning id", [org, pb]);
    const tpl = await id("insert into public.pricing_templates (organization_id, service, data) values ($1,'gypsum',$2) returning id", [org, JSON.stringify({ steps: { stud: { groupId: b } } })]);
    const numbers = (await run<{ id: string; number: string }>("select id, number from public.equivalence_groups where id = any($1)", [[a, b, c]])).rows;
    const num = (x: string) => numbers.find((n) => n.id === x)!.number;

    const merged = await asAdmin((q) => q<{ n: number }>("select private.merge_material_options($1) n", [org]));
    expect(merged.rows[0].n).toBeGreaterThanOrEqual(2);

    const left = await run<{ id: string; name: string; former_numbers: string[] }>("select id, name, former_numbers from public.equivalence_groups where id = any($1)", [[a, b, c]]);
    expect(left.rows).toEqual([{ id: a, name: "قوائم (ستد)", former_numbers: [num(b), num(c)].sort() }]);
    const rows = await run<{ id: string; equivalence_group_id: string; width_mm: string | null; gauge_mm: string | null; is_active: boolean }>(
      "select id, equivalence_group_id, width_mm, gauge_mm, is_active from public.products where id = any($1) order by width_mm nulls first",
      [[pa, pb, pc]],
    );
    expect(rows.rows).toEqual([
      { id: pa, equivalence_group_id: a, width_mm: null, gauge_mm: null, is_active: true },
      { id: pc, equivalence_group_id: a, width_mm: "50.0", gauge_mm: "0.60", is_active: true },
      { id: pb, equivalence_group_id: a, width_mm: "75.0", gauge_mm: null, is_active: true },
    ]);
    expect((await run("select count(*)::int n from public.product_prices where pack_id = $1", [pack])).rows[0]).toEqual({ n: 1 });
    expect((await run("select product_id from public.inventory_items where id = $1", [item])).rows[0]).toEqual({ product_id: pb });
    const t = await run<{ data: { steps: { stud: { groupId: string } } } }>("select data from public.pricing_templates where id = $1", [tpl]);
    expect(t.rows[0].data.steps.stud.groupId).toBe(a);
  });

  it("boards of two thicknesses merge; a moisture board never joins a normal one", async () => {
    const n125 = await line(org, "board_normal", "لوح جبس عادي 12.5 مم", "gypsum_board", "sheet");
    const n15 = await line(org, "board_normal", "لوح جبس عادي 15 مم", "gypsum_board", "sheet");
    const m = await line(org, "board_moisture", "لوح جبس مقاوم للرطوبة", "gypsum_board", "sheet");
    await row(org, n125, null, "لوح عادي 12.5مم", "gypsum_board", "sheet");
    const r15 = await row(org, n15, null, "لوح عادي 15مم", "gypsum_board", "sheet");
    await asAdmin((q) => q("select private.merge_material_options($1)", [org]));
    const left = await run<{ id: string; name: string }>("select id, name from public.equivalence_groups where id = any($1) order by name", [[n125, n15, m]]);
    expect(left.rows).toEqual([
      { id: n125, name: "لوح جبس عادي" },
      { id: m, name: "لوح جبس مقاوم للرطوبة" },
    ]);
    expect((await run("select equivalence_group_id, thickness_mm from public.products where id = $1", [r15])).rows).toEqual([{ equivalence_group_id: n125, thickness_mm: "15.00" }]);
  });

  it("an old number still finds its material; another organization is untouched", async () => {
    const g = await line(orgB, "omega", "أوميغا — حديد 0.5 مم", "omega", "bar", ownerB);
    const h = await line(orgB, "omega", "أوميغا", "omega", "bar", ownerB);
    await asAdmin((q) => q("select private.merge_material_options($1)", [org]));
    expect((await run("select count(*)::int n from public.equivalence_groups where id = any($1)", [[g, h]], ownerB)).rows[0]).toEqual({ n: 2 });
    await asAdmin((q) => q("select private.merge_material_options($1)", [orgB]));
    const kept = await run<{ id: string; former_numbers: string[] }>("select id, former_numbers from public.equivalence_groups where id = any($1)", [[g, h]], ownerB);
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0].id).toBe(h);
    const byOld = await run<{ id: string }>("select id from public.equivalence_groups where $1 = any(former_numbers)", [kept.rows[0].former_numbers[0]], ownerB);
    expect(byOld.rows).toEqual([{ id: h }]);
  });

  it("one brand on two merged materials with the same option: the later row is hidden, the merge never fails", async () => {
    const k = await brand(org, "Siniat");
    const a = await line(org, "omega", "زاوية أوميغا", "omega", "bar");
    const b = await line(org, "omega", "زاوية أوميغا — حديد 0.5 مم", "omega", "bar");
    const pa = await row(org, a, k, "زاوية أوميغا", "omega", "bar", { gauge: 0.5 });
    const pb = await row(org, b, k, "زاوية أوميغا", "omega", "bar", { gauge: 0.5 });
    await asAdmin((q) => q("select private.merge_material_options($1)", [org]));
    const r = await run<{ id: string; equivalence_group_id: string; is_active: boolean }>("select id, equivalence_group_id, is_active from public.products where id = any($1) order by created_at", [[pa, pb]]);
    expect(r.rows).toEqual([
      { id: pa, equivalence_group_id: a, is_active: true },
      { id: pb, equivalence_group_id: a, is_active: false },
    ]);
  });

  it("a saved choice of the 15 mm board keeps 15 mm as its thickness after the merge", async () => {
    const a = await line(org, "board_moisture", "لوح رطوبة 12.5 مم", "gypsum_board", "sheet");
    const b = await line(org, "board_moisture", "لوح رطوبة 15 مم", "gypsum_board", "sheet");
    await row(org, a, null, "لوح رطوبة 12.5مم", "gypsum_board", "sheet");
    await row(org, b, null, "لوح رطوبة 15مم", "gypsum_board", "sheet");
    await asAdmin((q) => q("delete from public.pricing_templates where organization_id = $1", [org]));
    const tpl = await id("insert into public.pricing_templates (organization_id, service, data) values ($1,'gypsum',$2) returning id", [
      org,
      JSON.stringify({ steps: { board_moisture: { lineId: b, brand: null, coats: {}, on: true }, metal: { lineId: null, brand: null, coats: {}, on: true } } }),
    ]);
    await asAdmin((q) => q("select private.merge_material_options($1)", [org]));
    const t = await run<{ data: { steps: Record<string, { lineId: string | null; thicknessMm?: number }> } }>("select data from public.pricing_templates where id = $1", [tpl]);
    expect(t.rows[0].data.steps.board_moisture).toMatchObject({ lineId: a, thicknessMm: 15 });
    expect(t.rows[0].data.steps.metal.thicknessMm).toBeUndefined();
  });

  it("two kept materials ending with one name: only one is renamed (never a clash that stops the merge)", async () => {
    const a = await id("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, length_m) values ($1,'track','مجرى — عرض 75 مم','track','bar',3) returning id", [org]);
    const b = await id("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, length_m) values ($1,'track','مجرى — عرض 50 مم','track','bar',4) returning id", [org]);
    await asAdmin((q) => q("select private.merge_material_options($1)", [org]));
    const r = await run<{ name: string }>("select name from public.equivalence_groups where id = any($1) order by name", [[a, b]]);
    expect(r.rows.map((x) => x.name).sort()).toEqual(["مجرى", "مجرى — عرض 50 مم"].sort());
  });

  it("users can't run the merge themselves", async () => {
    await expectDenied(run("select private.merge_material_options($1)", [org]));
  });
});

describe("a new organization's seed", () => {
  it("names the normal board material without a thickness; its row carries 12.5 mm", async () => {
    await run("select public.seed_pricing_engine($1)", [orgB], ownerB);
    const r = await run<{ name: string; thickness_mm: string | null }>(
      "select g.name, p.thickness_mm from public.equivalence_groups g join public.products p on p.equivalence_group_id = g.id where g.organization_id = $1 and g.role = 'board_normal'",
      [orgB],
      ownerB,
    );
    expect(r.rows).toEqual([{ name: "لوح جبس عادي", thickness_mm: "12.50" }]);
  });
});
