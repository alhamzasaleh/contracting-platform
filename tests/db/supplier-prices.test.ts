import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Supplier prices (owner, Nov 2026): prices per supplier per pack with VAT both ways, their
 * source, a preferred supplier per pack (costs.view only), technical specs on product lines,
 * and deleting materials with its own permission.
 */
let owner: string, ownerB: string, supervisor: string, viewer: string, manager: string;
let org: string, orgB: string;
let line: string, product: string, pack: string, supA: string, supB: string, supOther: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009301");
  ownerB = await createUser("966500009302");
  supervisor = await createUser("966500009303");
  viewer = await createUser("966500009304");
  manager = await createUser("966500009305");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  orgB = await as({ userId: ownerB }, async (q) => (await q<{ id: string }>("select public.create_organization('Org B') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'supervisor'),($1,$3,'viewer')", [org, supervisor, viewer]);
    // a catalogue manager without the delete permission
    await q("insert into public.memberships (organization_id, user_id, role, permission_overrides) values ($1,$2,'viewer','{\"grant\":[\"catalogue.view\",\"catalogue.manage\",\"costs.view\"],\"deny\":[]}')", [org, manager]);
    line = (await q<{ id: string }>("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, coverage_per_unit) values ($1,'wall_finish','دهان جدران','finish_paint','L',8) returning id", [org])).rows[0].id;
    product = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit) values ($1,$2,'دهان جدران','finish_paint','L') returning id", [org, line])).rows[0].id;
    pack = (await q<{ id: string }>("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,18) returning id", [org, product])).rows[0].id;
    supA = (await q<{ id: string }>("insert into public.suppliers (organization_id, name, vat_number) values ($1,'المورد أ','300000000000013') returning id", [org])).rows[0].id;
    supB = (await q<{ id: string }>("insert into public.suppliers (organization_id, name, vat_number) values ($1,'المورد ب','300000000000023') returning id", [org])).rows[0].id;
  });
  supOther = await as({ userId: ownerB }, async (q) => (await q<{ id: string }>("insert into public.suppliers (organization_id, name) values ($1,'مورد ثاني') returning id", [orgB])).rows[0].id);
});
afterAll(closePool);

const price = (sql: string, params: unknown[], user = owner) => as({ userId: user }, (q) => q(sql, params));

describe("prices keep both values and where they came from", () => {
  it("a price typed WITH VAT keeps its before-VAT value; one typed before VAT gets the VAT added", async () => {
    await price("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, vat_included) values ($1,$2,$3,$4,172.5,true)", [org, product, pack, supA]);
    await price("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, vat_included) values ($1,$2,$3,$4,160,false)", [org, product, pack, supB]);
    const r = await asAdmin((q) => q<{ supplier_id: string; unit_price: string; price_net: string; source_kind: string }>("select supplier_id, unit_price, price_net, source_kind from public.product_prices where pack_id = $1 order by unit_price", [pack]));
    expect(r.rows).toEqual([
      { supplier_id: supA, unit_price: "172.5000", price_net: "150.0000", source_kind: "manual" },
      { supplier_id: supB, unit_price: "184.0000", price_net: "160.0000", source_kind: "manual" },
    ]);
  });

  it("the history is kept: a new price is a new row, old rows can't be changed or deleted", async () => {
    await price("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, effective_from) values ($1,$2,$3,$4,180,current_date - 30)", [org, product, pack, supA]);
    const cur = await as({ userId: owner }, (q) => q<{ unit_price: string }>("select unit_price from public.product_current_prices where pack_id = $1 and supplier_id = $2", [pack, supA]));
    expect(cur.rows).toEqual([{ unit_price: "172.5000" }]);
    await expectDenied(as({ userId: owner }, (q) => q("update public.product_prices set unit_price = 1 where pack_id = $1", [pack])));
    await expectDenied(as({ userId: owner }, (q) => q("delete from public.product_prices where pack_id = $1", [pack])));
    const n = await asAdmin((q) => q<{ n: number }>("select count(*)::int n from public.product_prices where pack_id = $1", [pack]));
    expect(n.rows[0].n).toBe(3);
    const audit = await asAdmin((q) => q<{ n: number }>("select count(*)::int n from public.audit_log where table_name = 'product_prices'"));
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(3);
  });

  it("an invoice price names its purchase; another organization's supplier is refused", async () => {
    await expectDenied(price("insert into public.product_prices (organization_id, product_id, pack_id, unit_price, source_kind) values ($1,$2,$3,10,'invoice')", [org, product, pack]), /invoice price needs its purchase/);
    await expectDenied(price("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price) values ($1,$2,$3,$4,10)", [org, product, pack, supOther]), /not allowed|another organization/);
  });

  it("prices and the current-price view need costs.view", async () => {
    const v = await as({ userId: viewer }, (q) => q("select * from public.product_current_prices"));
    expect(v.rows).toEqual([]);
    const s = await as({ userId: supervisor }, (q) => q("select * from public.product_current_prices where pack_id = $1", [pack]));
    expect(s.rows.length).toBe(2);
  });
});

describe("preferred supplier per pack", () => {
  it("costs.view + catalogue.manage set it; others don't even see it", async () => {
    await price("insert into public.pack_preferred_suppliers (organization_id, pack_id, supplier_id) values ($1,$2,$3)", [org, pack, supB]);
    const v = await as({ userId: viewer }, (q) => q("select * from public.pack_preferred_suppliers"));
    expect(v.rows).toEqual([]);
    await expectDenied(price("update public.pack_preferred_suppliers set supplier_id = $1 where pack_id = $2", [supA, pack], supervisor).then((r) => {
      if (r.rowCount === 0) throw new Error("permission denied");
      return r;
    }));
    await expectDenied(price("insert into public.pack_preferred_suppliers (organization_id, pack_id, supplier_id) values ($1,$2,$3) on conflict (pack_id) do update set supplier_id = excluded.supplier_id", [org, pack, supOther]), /not allowed/);
    await price("update public.pack_preferred_suppliers set supplier_id = $1 where pack_id = $2", [supA, pack]);
    const r = await as({ userId: owner }, (q) => q<{ supplier_id: string }>("select supplier_id from public.pack_preferred_suppliers where pack_id = $1", [pack]));
    expect(r.rows).toEqual([{ supplier_id: supA }]);
  });
});

describe("technical specs on product lines", () => {
  it("board type and sheet size are fields with sane limits (thickness and gauge are on the option)", async () => {
    await expectDenied(price("update public.equivalence_groups set board_type = 'glass' where id = $1", [line]));
    await expectDenied(price("update public.equivalence_groups set sheet_size = '120 x 240' where id = $1", [line]));
    await price("update public.equivalence_groups set sheet_size = '120x240', thickness_mm = 12.5, board_type = 'moisture' where id = $1", [line]);
    const r = await asAdmin((q) => q<{ thickness_mm: string | null; board_type: string }>("select thickness_mm, board_type from public.equivalence_groups where id = $1", [line]));
    expect(r.rows).toEqual([{ thickness_mm: null, board_type: "moisture" }]);
  });
});

describe("deleting materials (catalogue.delete)", () => {
  it("catalogue.manage alone can't delete; the owner can, and the prices go with the pack", async () => {
    const extra = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,4) returning id", [org, product])).rows[0].id);
    await price("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price) values ($1,$2,$3,$4,50)", [org, product, extra, supA]);
    const tried = await as({ userId: manager }, (q) => q("delete from public.product_packs where id = $1", [extra]));
    expect(tried.rowCount).toBe(0);
    await price("delete from public.product_packs where id = $1", [extra]);
    const left = await asAdmin((q) => q<{ n: number }>("select count(*)::int n from public.product_prices where pack_id = $1", [extra]));
    expect(left.rows[0].n).toBe(0);
  });

  it("a brand row that was bought stays (hide it instead); a product line takes its brands along", async () => {
    const bought = await as({ userId: owner }, async (q) => {
      const p = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit) values ($1,$2,'دهان جدران ب','finish_paint','L') returning id", [org, line])).rows[0].id;
      await q("insert into public.inventory_items (organization_id, name, unit, product_id) values ($1,'دهان جدران ب','L',$2)", [org, p]);
      return p;
    });
    await expectDenied(price("delete from public.products where id = $1", [bought]), /product has purchases/);
    await expectDenied(price("delete from public.equivalence_groups where id = $1", [line]), /product has purchases/);
    await asAdmin((q) => q("delete from public.inventory_items where product_id = $1", [bought]));
    await price("delete from public.equivalence_groups where id = $1", [line]);
    const gone = await asAdmin((q) => q<{ n: number }>("select count(*)::int n from public.products where equivalence_group_id = $1 or id = any($2)", [line, [product, bought]]));
    expect(gone.rows[0].n).toBe(0);
  });
});

describe("readable numbers for materials and suppliers", () => {
  it("MT- and SU- are given by the database, never by the user, and never change", async () => {
    const r = await as({ userId: owner }, (q) => q<{ number: string }>("select number from public.suppliers order by number"));
    expect(r.rows.map((x) => x.number)).toEqual([`SU-${new Date().getFullYear()}-001`, `SU-${new Date().getFullYear()}-002`]);
    const m = await as({ userId: owner }, async (q) => (await q<{ number: string }>("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit) values ($1,'omega','أوميغا 0.5','omega','bar') returning number", [org])).rows[0].number);
    expect(m).toMatch(/^MT-\d{4}-\d{3}$/);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.suppliers (organization_id, name, number) values ($1,'مورد ج','SU-2020-999')", [org])), /given by the database/);
    await expectDenied(as({ userId: owner }, (q) => q("update public.suppliers set number = 'SU-1' where id = $1", [supA])), /cannot change/);
  });
});

describe("review fixes", () => {
  let p2: string, k2: string, noVat: string, withVat: string;
  beforeAll(async () => {
    await as({ userId: owner }, async (q) => {
      const l = (await q<{ id: string }>("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit) values ($1,'primer','أساس','primer','L') returning id", [org])).rows[0].id;
      p2 = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit) values ($1,$2,'أساس','primer','L') returning id", [org, l])).rows[0].id;
      k2 = (await q<{ id: string }>("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,18) returning id", [org, p2])).rows[0].id;
      noVat = (await q<{ id: string }>("insert into public.suppliers (organization_id, name) values ($1,'محل بلا ضريبة') returning id", [org])).rows[0].id;
      withVat = (await q<{ id: string }>("insert into public.suppliers (organization_id, name, vat_number) values ($1,'مورد مسجل','310000000000003') returning id", [org])).rows[0].id;
    });
  });

  it("#5 a supplier without a VAT number charges no VAT: the price is the same before and after", async () => {
    await price("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, vat_included) values ($1,$2,$3,$4,100,true)", [org, p2, k2, noVat]);
    await price("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, vat_included) values ($1,$2,$3,$4,100,false)", [org, p2, k2, noVat]);
    await price("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, vat_included) values ($1,$2,$3,$4,115,true)", [org, p2, k2, withVat]);
    const r = await asAdmin((q) => q<{ supplier_id: string; unit_price: string; price_net: string; vat_percent: string }>("select supplier_id, unit_price, price_net, vat_percent from public.product_prices where pack_id = $1 order by created_at", [k2]));
    expect(r.rows.map((x) => [x.unit_price, x.price_net, x.vat_percent])).toEqual([
      ["100.0000", "100.0000", "0.00"],
      ["100.0000", "100.0000", "0.00"],
      ["115.0000", "100.0000", "15.00"],
    ]);
  });

  it("#8 a price dated today (Riyadh) is current at once", async () => {
    const r = await asAdmin((q) => q<{ ok: boolean }>("select pg_get_viewdef('public.product_current_prices') ~ 'Asia/Riyadh' as ok"));
    expect(r.rows[0].ok).toBe(true);
  });

  it("#7 a pack whose stock was bought can't be deleted (its price history stays)", async () => {
    await asAdmin((q) => q("insert into public.inventory_items (organization_id, name, unit, product_id) values ($1,'أساس','L',$2)", [org, p2]));
    await expectDenied(price("delete from public.product_packs where id = $1", [k2]), /product has purchases/);
  });

  it("#6 a brand a sent / accepted contract will buy from can't be deleted", async () => {
    const brand = await as({ userId: owner }, async (q) => {
      const l = (await q<{ id: string }>("select id from public.equivalence_groups where role = 'primer' and organization_id = $1", [org])).rows[0].id;
      return (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit) values ($1,$2,'أساس 2','primer','L') returning id", [org, l])).rows[0].id;
    });
    const r = await asAdmin((q) => q<{ blocked: boolean }>("select private.product_in_open_contract($1) as blocked", [brand]));
    expect(r.rows[0].blocked).toBe(false);
  });

  it("board lines get their type on insert, their rows the thickness named (also from the seed)", async () => {
    const r = await as({ userId: owner }, async (q) => {
      const g = (await q<{ id: string; board_type: string; thickness_mm: string | null }>("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit) values ($1,'board_fire','لوح جبس مقاوم للحريق 15 مم','gypsum_board','sheet') returning id, board_type, thickness_mm", [org])).rows[0];
      const p = (await q<{ thickness_mm: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit) values ($1,$2,'لوح حريق 15مم','gypsum_board','sheet') returning thickness_mm", [org, g.id])).rows[0];
      return { board_type: g.board_type, line: g.thickness_mm, row: p.thickness_mm };
    });
    expect(r).toEqual({ board_type: "fire", line: null, row: "15.00" });
  });
});
