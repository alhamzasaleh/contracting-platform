import { describe, expect, it } from "vitest";
import { defaultSelection, EMPTY_QUANTITIES, extraPerM2, priceSelection, type PricingContext, type Selection } from "@/lib/pricing";
import { selectionSchema } from "@/lib/pricing/schema";
import { buildSnapshot } from "@/lib/quotes";
import { seededProducts, seededRates } from "./helpers/seed";

/**
 * Materials bought outside the bill of quantities (owner, Dec 2026): «أضفها لقالب الخدمة» adds the
 * product to the service's pricing template with its quantity per m², so every new quote includes it.
 */
const products = [
  ...seededProducts(),
  { id: "silicone", role: null, brand: "Sika", name: "سيليكون", lineId: "line-sil", unit: "piece", refPackSize: 1, coveragePerPack: null, surfaceFactor: 1, lengthM: null, contentsPerPack: null, areaM2: null, colourSpecific: false, wastePercent: null, packs: [{ size: 1, price: 12 }] },
  { id: "noprice", role: null, brand: "X", name: "مادة بلا سعر", lineId: "line-np", unit: "kg", refPackSize: 5, coveragePerPack: null, surfaceFactor: 1, lengthM: null, contentsPerPack: null, areaM2: null, colourSpecific: false, wastePercent: null, packs: [{ size: 5, price: null }] },
];
const ctx: PricingContext = { catalogue: { products, rates: seededRates() }, external: [], crew: [], vatPercent: 15 };
const q = { ...EMPTY_QUANTITIES, walls: 300, ceilings: 100, colours: 1, ceilingColours: 1 };
const sel = (extras: Selection["extras"], projectType: "full" | "labour" = "full"): Selection => {
  const s = defaultSelection("interior", ctx.catalogue);
  return { ...s, options: { ...s.options, projectType }, extras };
};

describe("template extras", () => {
  it("an extra is priced on the whole area and bought in its packs", () => {
    const o = priceSelection(sel([{ productId: "silicone", perM2: 0.05 }]), q, ctx);
    const line = o.result.lines.find((l) => l.productId === "silicone")!;
    expect(line.group).toBe("material");
    expect(line.need).toBeCloseTo(20); // 400 m² × 0.05
    expect(line.qty).toBe(20);
    expect(line.cost).toBeCloseTo(240);
    expect(o.problems).toEqual([]);
    const snap = buildSnapshot(sel([{ productId: "silicone", perM2: 0.05 }]), q, o, { discountPercent: 0, method: "unit", estimated: false, vatPercent: 15, catalogue: ctx.catalogue });
    expect(snap.purchaseList.some((p) => p.productId === "silicone" && p.qty === 20)).toBe(true);
  });

  it("the price goes up by the extra's cost", () => {
    const a = priceSelection(sel([]), q, ctx).price.subtotal;
    const b = priceSelection(sel([{ productId: "silicone", perM2: 0.05 }]), q, ctx).price.subtotal;
    expect(b).toBeGreaterThan(a);
  });

  it("labour only: the client supplies materials — no extra", () => {
    const o = priceSelection(sel([{ productId: "silicone", perM2: 0.05 }], "labour"), q, ctx);
    expect(o.result.lines.some((l) => l.productId === "silicone")).toBe(false);
  });

  it("a product gone or without a price is a problem, never dropped silently", () => {
    expect(priceSelection(sel([{ productId: "gone", perM2: 0.1 }]), q, ctx).problems).toContainEqual(expect.objectContaining({ step: "extras", reason: "no_product" }));
    expect(priceSelection(sel([{ productId: "noprice", perM2: 0.1 }]), q, ctx).problems).toContainEqual(expect.objectContaining({ step: "extras", reason: "no_price" }));
  });

  it("the template schema keeps extras within limits", () => {
    const base = { kind: "interior", options: { method: "roller", variant: "new", suspension: "rod", layers: 1, hangingHeight: 0.4, cSpacing: 0.4, omegaSpacing: 0.4 }, steps: {}, excluded: [], labour: { source: "rates" }, marginPercent: null, extras: [{ productId: "00000000-0000-4000-8000-000000000001", perM2: 0.05 }] };
    expect(selectionSchema.safeParse(base).success).toBe(true);
    expect(selectionSchema.safeParse({ ...base, extras: [{ productId: "00000000-0000-4000-8000-000000000001", perM2: 0 }] }).success).toBe(false);
    expect(selectionSchema.safeParse({ ...base, extras: [{ productId: "x", perM2: 1 }] }).success).toBe(false);
  });

  it("quantity per m² from what was bought for a project", () => {
    // 2 pails of 18 L for a 400 m² project → 0.09 L per m²
    expect(extraPerM2({ quantity: 2, unit: "pack", packs: [18], productUnit: "L", area: 400 })).toBeCloseTo(0.09);
    // typed in the product's own unit
    expect(extraPerM2({ quantity: 36, unit: "L", packs: [18], productUnit: "L", area: 400 })).toBeCloseTo(0.09);
    // pieces of a one-piece product
    expect(extraPerM2({ quantity: 20, unit: "pcs", packs: [1], productUnit: "piece", area: 400 })).toBeCloseTo(0.05);
    // a pack of a product with several sizes, or another unit: can't tell
    expect(extraPerM2({ quantity: 2, unit: "pack", packs: [18, 4], productUnit: "L", area: 400 })).toBeNull();
    expect(extraPerM2({ quantity: 2, unit: "kg", packs: [18], productUnit: "L", area: 400 })).toBeNull();
    expect(extraPerM2({ quantity: 2, unit: "pack", packs: [18], productUnit: "L", area: 0 })).toBeNull();
  });
});
