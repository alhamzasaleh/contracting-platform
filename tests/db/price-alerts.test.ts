import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Supplier prices, batch 2 (owner, Nov 2026): alerts when a price rises, when a supplier is clearly
 * cheaper than the preferred one / the usual price, when an open quote was costed lower than a new
 * price, and a monthly reminder for prices nobody has updated. costs.view only. An invoice updates
 * a pack's price once.
 */
let owner: string, viewer: string, org: string;
let product: string, pack: string, pack2: string, supA: string, supB: string, quote: string;

const ins = (sql: string, params: unknown[]) => as({ userId: owner }, (q) => q(sql, params));
const priceRow = (supplier: string | null, price: number, daysAgo = 0, p = pack) =>
  ins(`insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, effective_from) values ($1,$2,$3,$4,$5,current_date - ${daysAgo})`, [org, product, p, supplier, price]);
const notes = (kind: string, user = owner) =>
  asAdmin((q) => q<{ params: Record<string, unknown>; link: string }>("select params, link from public.notifications where kind = $1 and user_id = $2 order by created_at", [kind, user])).then((r) => r.rows);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009401");
  viewer = await createUser("966500009402");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    const line = (await q<{ id: string }>("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, coverage_per_unit) values ($1,'wall_finish','دهان جدران','finish_paint','L',8) returning id", [org])).rows[0].id;
    product = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit) values ($1,$2,'دهان جدران','finish_paint','L') returning id", [org, line])).rows[0].id;
    pack = (await q<{ id: string }>("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,18) returning id", [org, product])).rows[0].id;
    pack2 = (await q<{ id: string }>("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,4) returning id", [org, product])).rows[0].id;
    supA = (await q<{ id: string }>("insert into public.suppliers (organization_id, name, vat_number) values ($1,'المورد أ','300000000000013') returning id", [org])).rows[0].id;
    supB = (await q<{ id: string }>("insert into public.suppliers (organization_id, name, vat_number) values ($1,'المورد ب','300000000000023') returning id", [org])).rows[0].id;
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name) values ($1,'966500008811','أبو فهد') returning id", [org])).rows[0].id;
    quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client])).rows[0].id;
    const v = (await asServer<{ id: string }>(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}','{}',1000,0,0,1000) returning id", [org, quote])).rows[0].id;
    // costed at 100 per 18 L pack (2 packs = 200)
    const list = [{ key: "wall", label: "دهان", brand: null, colour: "لون 1", packs: [{ size: 18, count: 2 }], qty: 2, unit: "pack", leftover: 0, cost: 200, productId: product }];
    await asServer(q, "insert into public.quote_version_costs (quote_version_id, organization_id, cost, cost_with_contingency, margin_percent, lines, purchase_list) values ($1,$2,200,210,30,'[]',$3::jsonb)", [v, org, JSON.stringify(list)]);
  });
});
afterAll(closePool);

describe("a supplier raises his price", () => {
  it("≥ 10 % above his previous price → «price_rise» to costs.view holders, with the old and new price", async () => {
    await priceRow(supA, 100, 30);
    await priceRow(supA, 105, 20); // +5 % — under the threshold
    expect(await notes("price_rise")).toEqual([]);
    await priceRow(supA, 118, 0); // +12.4 % on 105
    const n = await notes("price_rise");
    expect(n).toHaveLength(1);
    expect(n[0].params).toMatchObject({ supplier: "المورد أ", from: 105, to: 118, percent: 12.4, size: 18 });
    expect(n[0].link).toMatch(/^\/catalogue\/products\/MT-/);
    expect(await notes("price_rise", viewer)).toEqual([]);
  });

  it("the threshold is the owner's setting", async () => {
    await ins("insert into public.pricing_settings (organization_id, price_rise_percent) values ($1, 30) on conflict (organization_id) do update set price_rise_percent = 30", [org]);
    await priceRow(supA, 135, 0, pack); // +14 % on 118, under 30 %
    expect(await notes("price_rise")).toHaveLength(1);
    await ins("update public.pricing_settings set price_rise_percent = 10 where organization_id = $1", [org]);
  });
});

describe("open quotes costed lower than a new price", () => {
  it("names the quote, the price it used and the new one (quotes.view + costs.view)", async () => {
    const n = await notes("quote_price_rise");
    // 118 (and 135) per pack vs 100 in the quote
    expect(n.length).toBeGreaterThanOrEqual(1);
    expect(n[0].params).toMatchObject({ number: expect.stringMatching(/^Q-/), from: 100, to: 118, percent: 18 });
    expect(n[0].link).toMatch(/^\/quotations\/Q-/);
    expect(await notes("quote_price_rise", viewer)).toEqual([]);
  });

  it("a quote whose contract is accepted, or another pack size, is not alerted", async () => {
    await asAdmin((q) => q("delete from public.notifications where kind = 'quote_price_rise'"));
    await priceRow(supB, 60, 0, pack2); // the quote bought 18 L packs only
    expect(await notes("quote_price_rise")).toEqual([]);
    await asAdmin((q) => q("update public.quotes set status = 'rejected' where id = $1", [quote]));
    await priceRow(supB, 200, 0);
    expect(await notes("quote_price_rise")).toEqual([]);
  });
});

describe("a supplier clearly cheaper", () => {
  it("than the preferred supplier (≥ 5 %) → «price_drop» basis preferred", async () => {
    await ins("insert into public.pack_preferred_suppliers (organization_id, pack_id, supplier_id) values ($1,$2,$3)", [org, pack, supB]);
    await asAdmin((q) => q("delete from public.notifications where kind = 'price_drop'"));
    await priceRow(supA, 180, 0); // supB (preferred) 200 → 10 % cheaper
    const n = await notes("price_drop");
    expect(n).toHaveLength(1);
    expect(n[0].params).toMatchObject({ basis: "preferred", from: 200, to: 180, percent: 10, supplier: "المورد أ" });
  });

  it("than the usual price when there is no preferred supplier", async () => {
    await ins("delete from public.pack_preferred_suppliers where pack_id = $1", [pack]);
    await asAdmin((q) => q("delete from public.notifications where kind = 'price_drop'"));
    // usual = average of the 12 months' prices (100, 105, 118, 135, 200, 180) = 139.67
    await priceRow(supB, 120, 0);
    const n = await notes("price_drop");
    expect(n).toHaveLength(1);
    expect(n[0].params).toMatchObject({ basis: "usual", to: 120 });
    expect(Number(n[0].params.from)).toBeCloseTo(139.67, 2);
  });
});

describe("prices nobody updated", () => {
  it("one monthly notice with how many packs, service role only", async () => {
    const other = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,1) returning id", [org, product])).rows[0].id);
    await priceRow(supA, 10, 120, other);
    await expectDenied(as({ userId: owner }, (q) => q("select public.run_price_reminders()")));
    await as({ userId: owner }, (q) => asServer(q, "select public.run_price_reminders()"));
    await as({ userId: owner }, (q) => asServer(q, "select public.run_price_reminders()"));
    const n = await notes("price_stale");
    expect(n).toHaveLength(1);
    expect(n[0].params).toMatchObject({ count: 1, days: 90 });
    expect(n[0].link).toBe("/catalogue/products?stale=1");
  });
});

describe("an invoice updates a pack once", () => {
  it("a second price from the same purchase and pack is refused", async () => {
    const purchase = (await asAdmin((q) => q("insert into public.purchases (organization_id, supplier_id, status, subtotal, total, recorded_at) values ($1,$2,'recorded',100,100,now()) returning id", [org, supA]))).rows[0].id as string;
    await ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, purchase_id) values ($1,$2,$3,$4,99,'invoice',$5)", [org, product, pack2, supA, purchase]);
    await expectDenied(ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, purchase_id) values ($1,$2,$3,$4,98,'invoice',$5)", [org, product, pack2, supA, purchase]), /duplicate|unique/);
  });
});
