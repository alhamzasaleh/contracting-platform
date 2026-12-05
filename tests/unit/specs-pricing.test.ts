import { describe, expect, it } from "vitest";
import { defaultSelection, EMPTY_QUANTITIES, priceSelection, stepGauges, STEPS, type PricingContext } from "@/lib/pricing";
import { buildSnapshot } from "@/lib/quotes";
import { seededProducts, seededRates } from "./helpers/seed";

/**
 * Technical specs (owner, Nov 2026): each thickness / gauge is its own product line with its own
 * prices; pricing picks the steel gauge, and the client's quote names board thickness / type and
 * the steel gauge (never the supplier).
 */
const base = seededProducts();
const cLine = base.find((p) => p.role === "c_channel")!;
const omega = base.find((p) => p.role === "omega")!;
const board = base.find((p) => p.role === "board_normal")!;
// the seeded C channel / omega are 0.5 mm; a 0.4 mm C line exists too, cheaper
const products = [
  ...base.map((p) =>
    p.id === cLine.id || p.id === omega.id ? { ...p, specs: { gaugeMm: 0.5 } } : p.id === board.id ? { ...p, specs: { thicknessMm: 12.5, boardType: "normal" as const } } : p,
  ),
  { ...cLine, id: "c-04", lineId: "line-c-04", name: "قطاع C 0.4", specs: { gaugeMm: 0.4 }, packs: cLine.packs.map((k) => ({ ...k, price: (k.price ?? 0) * 0.8 })) },
];
const ctx: PricingContext = { catalogue: { products, rates: seededRates() }, external: [], crew: [], vatPercent: 15 };
const q = { ...EMPTY_QUANTITIES, ceilings: 100, ceilNormal: 100 };
const metal = STEPS.gypsum.find((s) => s.key === "metal")!;

describe("steel gauge in pricing", () => {
  it("the metal step offers the gauges the catalogue has", () => {
    expect(stepGauges(ctx.catalogue, metal)).toEqual([0.4, 0.5]);
  });
  it("picking 0.4 mm uses the 0.4 mm C channel (the omega with no 0.4 line is then a problem — see #3)", () => {
    const sel = defaultSelection("gypsum", ctx.catalogue);
    const at = (g: number | null) => {
      const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: g } } };
      return priceSelection(s, q, ctx).steps.find((x) => x.key === "metal")!.used;
    };
    expect(at(0.4).find((u) => u.role === "c_channel")?.product?.id).toBe("c-04");
    expect(at(0.4).find((u) => u.role === "omega")?.product).toBeNull();
    expect(at(0.5).find((u) => u.role === "c_channel")?.product?.id).toBe(cLine.id);
  });
});

describe("the client's quote names the specs", () => {
  it("board thickness and type, and the steel gauge, travel with the included steps", () => {
    const sel = defaultSelection("gypsum", ctx.catalogue);
    const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5 } } };
    const snap = buildSnapshot(s, q, priceSelection(s, q, ctx), { discountPercent: 0, method: "unit", estimated: false, vatPercent: 15, catalogue: ctx.catalogue });
    const inc = (k: string) => snap.clientView.included.find((i) => i.step === k);
    expect(inc("board_normal")?.spec).toEqual({ thicknessMm: 12.5, boardType: "normal" });
    expect(inc("metal")?.spec).toEqual({ gaugeMm: 0.5 });
  });
});

describe("review fixes", () => {
  it("#2 a template keeps the chosen steel gauge", () => {
    const sel = defaultSelection("gypsum", ctx.catalogue, { steps: { metal: { lineId: null, brand: null, coats: {}, on: true, gaugeMm: 0.5 } } });
    expect(sel.steps.metal.gaugeMm).toBe(0.5);
  });
  it("#3 a part that doesn't come in the chosen gauge is a problem, never silently another gauge", () => {
    const sel = defaultSelection("gypsum", ctx.catalogue);
    // the omega only exists in 0.5 → choosing 0.4 leaves it without a product
    const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.4 } } };
    const o = priceSelection(s, q, ctx);
    expect(o.steps.find((x) => x.key === "metal")!.used.find((u) => u.role === "omega")?.product).toBeNull();
    expect(o.problems.some((p) => p.role === "omega")).toBe(true);
    // parts without a gauge (rods, hangers…) are unaffected
    expect(o.steps.find((x) => x.key === "metal")!.used.find((u) => u.role === "rod")?.product).not.toBeNull();
  });
});

/**
 * Owner, Dec 2026: «every client picks the gauge». Once a part comes in more than one gauge (a
 * supplier's quote added 0.40 next to our 0.50), «any gauge» would pick one silently — it must ask.
 * A new width of studs (75 next to ours) never takes over pricing by itself.
 */
describe("several gauges: pricing asks, never picks silently", () => {
  it("«any gauge» with two gauges of one part is a problem until the gauge is chosen", () => {
    const sel = defaultSelection("gypsum", ctx.catalogue);
    const any = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: null } } };
    const out = priceSelection(any, q, ctx);
    expect(out.problems).toContainEqual(expect.objectContaining({ step: "metal", role: "c_channel", reason: "gauge" }));
    expect(out.problems.some((p) => p.role === "omega" && p.reason === "gauge")).toBe(false);
    const chosen = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5 } } };
    expect(priceSelection(chosen, q, ctx).problems.some((p) => p.reason === "gauge")).toBe(false);
  });
  it("a stud line of another width added later doesn't replace ours", () => {
    const stud = base.find((p) => p.role === "stud")!;
    const wide = { ...stud, id: "stud-75", lineId: "line-stud-75", name: "ستاد 75", specs: { widthMm: 75 }, packs: stud.packs.map((k) => ({ ...k, price: (k.price ?? 0) * 0.5 })) };
    const c2: PricingContext = { ...ctx, catalogue: { ...ctx.catalogue, products: [wide, ...ctx.catalogue.products] } };
    const sel = defaultSelection("gypsum", c2.catalogue);
    const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5 } } };
    const used = priceSelection(s, { ...q, partitions: 20 }, c2).steps.find((x) => x.key === "metal")!.used;
    expect(used.find((u) => u.role === "stud")?.product?.id).toBe(stud.id);
  });
});
