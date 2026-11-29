import { describe, expect, it } from "vitest";
import { comparable, costPerM2, pickPrice, priceOfUnit, type SupplierPrice } from "@/lib/catalogue/supplier-price";

const p = (supplierId: string | null, gross: number, net = Math.round((gross / 1.15) * 10000) / 10000): SupplierPrice => ({
  supplierId,
  supplierName: supplierId ? `مورد ${supplierId}` : null,
  gross,
  net,
  since: "2026-11-01",
});

describe("the price pricing uses (owner, Nov 2026)", () => {
  it("the preferred supplier's price when he has one", () => {
    const r = pickPrice([p("a", 180), p("b", 172)], "a", false);
    expect(r).toMatchObject({ price: 180, supplierId: "a", source: "preferred", cheapest: 172, saving: 8 });
  });
  it("else the cheapest", () => {
    expect(pickPrice([p("a", 180), p("b", 172)], null, false)).toMatchObject({ price: 172, supplierId: "b", source: "cheapest" });
    // a preferred supplier without a price for this pack → the cheapest
    expect(pickPrice([p("a", 180), p("b", 172)], "z", false)).toMatchObject({ price: 172, supplierId: "b", source: "cheapest" });
  });
  it("one price only → «only»; none → no price", () => {
    expect(pickPrice([p(null, 150)], null, false)).toMatchObject({ price: 150, supplierId: null, source: "only" });
    expect(pickPrice([], null, false)).toMatchObject({ price: null, source: null });
  });
  it("compares with VAT while the company has no VAT number (VAT is a cost), before VAT once it has one", () => {
    expect(comparable(p("a", 115, 100), false)).toBe(115);
    expect(comparable(p("a", 115, 100), true)).toBe(100);
    // a supplier cheaper before VAT but whose VAT differs is judged on the right value
    const list = [p("a", 120, 110), p("b", 118, 112)];
    expect(pickPrice(list, null, false).supplierId).toBe("b");
    expect(pickPrice(list, null, true).supplierId).toBe("a");
  });
});

describe("comparing packs and brands fairly (owner's extra suggestions)", () => {
  it("price per litre / kg: an 18 L pack vs a 4 L pack", () => {
    expect(priceOfUnit(180, 18)).toBe(10);
    expect(priceOfUnit(48, 4)).toBe(12);
    expect(priceOfUnit(null, 18)).toBeNull();
  });
  it("cost per m² per coat: a dearer paint that covers more can be cheaper per metre", () => {
    // 180 SAR / (18 L × 8 m²/L) = 1.25 ; 150 / (18 × 6) = 1.39
    expect(costPerM2(180, 18, 8)).toBe(1.25);
    expect(costPerM2(150, 18, 6)).toBe(1.39);
    expect(costPerM2(150, 18, null)).toBeNull();
  });
});

describe("the supplier stays internal (owner: never to the client)", () => {
  it("the quote's internal purchase list keeps which supplier each pack was priced from; the client's view has no supplier nor purchase price", async () => {
    const { defaultSelection, EMPTY_QUANTITIES, priceSelection } = await import("@/lib/pricing");
    const { buildSnapshot } = await import("@/lib/quotes");
    const { seededProducts, seededRates } = await import("./helpers/seed");
    const SUPPLIER = "مؤسسة الموّرد السري";
    const products = seededProducts().map((p) => ({ ...p, packs: p.packs.map((k) => ({ ...k, supplier: SUPPLIER, source: "preferred" as const })) }));
    const ctx = { catalogue: { products, rates: seededRates() }, external: [], crew: [], vatPercent: 15 };
    const q = { ...EMPTY_QUANTITIES, walls: 600, ceilings: 250, colours: 2 };
    const sel = defaultSelection("interior", ctx.catalogue);
    const snap = buildSnapshot(sel, q, priceSelection(sel, q, ctx), { discountPercent: 0, method: "unit", estimated: false, vatPercent: 15, catalogue: ctx.catalogue });
    const withPacks = snap.purchaseList.filter((i) => i.packs.length > 0);
    expect(withPacks.length).toBeGreaterThan(0);
    expect(withPacks.every((i) => i.packs.every((k) => k.supplier === SUPPLIER && k.source === "preferred"))).toBe(true);
    const client = JSON.stringify(snap.clientView);
    expect(client).not.toContain(SUPPLIER);
    expect(client).not.toMatch(/supplier|unitPrice|"cost"/);
  });
});

describe("which supplier a priced line came from (pricing screen)", () => {
  it("by pack size; several sizes from different suppliers are each named once", async () => {
    const { lineSuppliers, frozenSuppliers } = await import("@/lib/catalogue/supplier-price");
    const products = [{ id: "p", packs: [{ size: 18, supplier: "أ", source: "preferred" as const }, { size: 4, supplier: "ب", source: "cheapest" as const }] }];
    const line = { productId: "p", purchase: { kind: "packs", packs: [{ size: 18 }, { size: 4 }, { size: 18 }] } };
    expect(lineSuppliers(products, line)).toEqual([{ supplier: "أ", source: "preferred" }, { supplier: "ب", source: "cheapest" }]);
    expect(lineSuppliers(products, { purchase: { kind: "packs", packs: [{ size: 18 }] } })).toEqual([]);
    expect(frozenSuppliers({ packs: [{ supplier: null, source: "only" }, { supplier: null, source: "only" }] })).toEqual([{ supplier: null, source: "only" }]);
    expect(frozenSuppliers({ packs: [{}] })).toEqual([]);
  });
});

describe("review fixes", () => {
  it("#1 a price without a supplier no longer counts once a supplier has priced the pack", () => {
    const r = pickPrice([p(null, 180), p("a", 200)], null, false);
    expect(r).toMatchObject({ price: 200, supplierId: "a", source: "only" });
    // still the price when it's the only one
    expect(pickPrice([p(null, 180)], null, false)).toMatchObject({ price: 180, source: "only" });
  });
});
