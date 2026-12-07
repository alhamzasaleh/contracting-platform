import { describe, expect, it } from "vitest";
import { defaultSelection, EMPTY_QUANTITIES, priceSelection, stepGauges, stepLines, stepThicknesses, stepWidths, STEPS, type PricingContext } from "@/lib/pricing";
import { buildSnapshot, stepSpec } from "@/lib/quotes";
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

/**
 * Owner, Dec 2026: «the profile width must be chosen in pricing, else the price isn't right». Once
 * studs / tracks come in more than one width, the metal step asks for the width; the chosen width
 * prices that width's line, and the quote names it to the client.
 */
describe("profile width: chosen in pricing", () => {
  const stud = base.find((p) => p.role === "stud")!;
  const track = base.find((p) => p.role === "track")!;
  const w = (p: typeof stud, id: string, mm: number, k: number) => ({ ...p, id, lineId: `line-${id}`, name: `${p.name} ${mm}`, specs: { ...(p.specs ?? {}), widthMm: mm }, packs: p.packs.map((x) => ({ ...x, price: (x.price ?? 0) * k })) });
  const products = ctx.catalogue.products.map((p) => (p.id === stud.id ? { ...p, specs: { ...(p.specs ?? {}), widthMm: 50 } } : p.id === track.id ? { ...p, specs: { ...(p.specs ?? {}), widthMm: 50 } } : p));
  const c2: PricingContext = { ...ctx, catalogue: { ...ctx.catalogue, products: [...products, w(stud, "stud-75", 75, 1.4), w(track, "track-75", 75, 1.3)] } };
  const withPart = { ...q, partitions: 20 };
  const pick = (widthMm: number | null) => {
    const sel = defaultSelection("gypsum", c2.catalogue);
    return { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5, widthMm } } };
  };

  it("lists the widths the studs / tracks come in", () => {
    const metal = STEPS.gypsum.find((s) => s.key === "metal")!;
    expect(stepWidths(c2.catalogue, metal)).toEqual([50, 75]);
    expect(stepWidths(ctx.catalogue, metal)).toEqual([]);
  });
  it("«any width» with two widths is a problem only when the job has partitions", () => {
    const out = priceSelection(pick(null), withPart, c2);
    expect(out.problems).toContainEqual(expect.objectContaining({ step: "metal", role: "stud", reason: "width" }));
    expect(out.problems).toContainEqual(expect.objectContaining({ step: "metal", role: "track", reason: "width" }));
    expect(priceSelection(pick(null), { ...q, partitions: 0 }, c2).problems.some((p) => p.reason === "width")).toBe(false);
  });
  it("the chosen width prices that width's line and the quote names it", () => {
    for (const mm of [50, 75]) {
      const out = priceSelection(pick(mm), withPart, c2);
      expect(out.problems.some((p) => p.reason === "width")).toBe(false);
      const used = out.steps.find((x) => x.key === "metal")!.used;
      expect(used.find((u) => u.role === "stud")?.product?.specs?.widthMm).toBe(mm);
      expect(used.find((u) => u.role === "track")?.product?.specs?.widthMm).toBe(mm);
    }
    const a = priceSelection(pick(50), withPart, c2).price.total;
    const b = priceSelection(pick(75), withPart, c2).price.total;
    expect(b).toBeGreaterThan(a);
    const used = priceSelection(pick(75), withPart, c2).steps.find((x) => x.key === "metal")!.used;
    expect(stepSpec(used)?.widthMm).toBe(75);
  });
  it("a width nobody sells leaves the stud without a product (never another width)", () => {
    const used = priceSelection(pick(100), withPart, c2).steps.find((x) => x.key === "metal")!.used;
    expect(used.find((u) => u.role === "stud")?.product).toBeNull();
  });
  it("an unspecced stud next to a 75 one: still asks", () => {
    const c3: PricingContext = { ...ctx, catalogue: { ...ctx.catalogue, products: [...ctx.catalogue.products, w(stud, "stud-75", 75, 1.4)] } };
    const sel = defaultSelection("gypsum", c3.catalogue);
    const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5, widthMm: null } } };
    expect(priceSelection(s, withPart, c3).problems.some((p) => p.role === "stud" && p.reason === "width")).toBe(true);
    const s75 = { ...s, steps: { ...s.steps, metal: { ...s.steps.metal, widthMm: 75 } } };
    expect(priceSelection(s75, withPart, c3).steps.find((x) => x.key === "metal")!.used.find((u) => u.role === "stud")?.product?.id).toBe("stud-75");
    // our own stud (no width on file) can be chosen: «بدون عرض مسجّل» = 0
    const metal = STEPS.gypsum.find((x) => x.key === "metal")!;
    expect(stepWidths(c3.catalogue, metal, { unset: true })).toEqual([0, 75]);
    const s0 = { ...s, steps: { ...s.steps, metal: { ...s.steps.metal, widthMm: 0 } } };
    const out0 = priceSelection(s0, withPart, c3);
    expect(out0.problems.some((p) => p.reason === "width")).toBe(false);
    expect(out0.steps.find((x) => x.key === "metal")!.used.find((u) => u.role === "stud")?.product?.id).toBe(stud.id);
  });
  it("a chosen width the stud lacks never falls back to the unspecced stud", () => {
    const c4: PricingContext = { ...ctx, catalogue: { ...ctx.catalogue, products: [...ctx.catalogue.products, w(stud, "stud-50", 50, 1), w(track, "track-75", 75, 1.3)] } };
    const sel = defaultSelection("gypsum", c4.catalogue);
    const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5, widthMm: 75 } } };
    const out = priceSelection(s, withPart, c4);
    expect(out.steps.find((x) => x.key === "metal")!.used.find((u) => u.role === "stud")?.product).toBeNull();
    expect(out.problems.some((p) => p.role === "stud")).toBe(true);
  });
  it("the client's quote names the width only when the job has partitions", () => {
    const opts = { discountPercent: 0, method: "unit" as const, estimated: false, vatPercent: 15, catalogue: c2.catalogue };
    const metal = (qq: typeof q) => buildSnapshot(pick(75), qq, priceSelection(pick(75), qq, c2), opts).clientView.included.find((i) => i.step === "metal")?.spec;
    expect(metal(withPart)).toEqual({ gaugeMm: 0.5, widthMm: 75 });
    expect(metal({ ...q, partitions: 0 })).toEqual({ gaugeMm: 0.5 });
  });
  it("a labour-only quote keeps its board and steel specs", () => {
    const sel = defaultSelection("gypsum", ctx.catalogue);
    const s = { ...sel, options: { ...sel.options, projectType: "labour" as const }, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5 } } };
    const snap = buildSnapshot(s, q, priceSelection(s, q, ctx), { discountPercent: 0, method: "unit", estimated: false, vatPercent: 15, catalogue: ctx.catalogue });
    const inc = (k: string) => snap.clientView.included.find((i) => i.step === k);
    expect(inc("board_normal")?.spec).toEqual({ thicknessMm: 12.5, boardType: "normal" });
    expect(inc("metal")?.spec).toEqual({ gaugeMm: 0.5 });
  });
  it("the purchase list names the stud width and steel gauge bought", () => {
    const opts = { discountPercent: 0, method: "unit" as const, estimated: false, vatPercent: 15, catalogue: c2.catalogue };
    const snap = buildSnapshot(pick(75), withPart, priceSelection(pick(75), withPart, c2), opts);
    expect(snap.purchaseList.find((i) => i.key === "studs")?.label).toContain("عرض 75 مم");
    expect(snap.purchaseList.find((i) => i.key === "c_channel")?.label).toContain("حديد 0.5 مم");
  });
  it("the template keeps the chosen width", () => {
    const sel = defaultSelection("gypsum", c2.catalogue, { steps: { metal: { lineId: null, brand: null, coats: {}, on: true, widthMm: 75 } } });
    expect(sel.steps.metal.widthMm).toBe(75);
  });
});

/**
 * Owner, Dec 2026: «one material, its thicknesses underneath» — a board material holds 12.5 and
 * 15 mm rows; pricing asks which one the client wants, never picks one silently.
 */
describe("board thickness: an option under the same material", () => {
  const b15 = { ...board, id: "board-15", specs: { thicknessMm: 15, boardType: "normal" as const }, packs: board.packs.map((k) => ({ ...k, price: (k.price ?? 0) + 8 })) };
  const cat = { products: [...products, b15], rates: seededRates() };
  const ctx2: PricingContext = { ...ctx, catalogue: cat };
  const step = STEPS.gypsum.find((s) => s.key === "board_normal")!;
  const pick = (t: number | null) => {
    const sel = defaultSelection("gypsum", cat);
    const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5 }, board_normal: { ...sel.steps.board_normal, thicknessMm: t } } };
    return priceSelection(s, q, ctx2);
  };
  it("lists the thicknesses of the chosen material", () => {
    expect(stepThicknesses(cat, step, board.lineId ?? null)).toEqual([12.5, 15]);
    expect(stepThicknesses(ctx.catalogue, step, board.lineId ?? null)).toEqual([12.5]);
  });
  it("«any thickness» with two is a problem; choosing one prices that row", () => {
    expect(pick(null).problems).toContainEqual(expect.objectContaining({ step: "board_normal", reason: "thickness" }));
    const at15 = pick(15);
    expect(at15.problems.some((p) => p.reason === "thickness")).toBe(false);
    expect(at15.steps.find((x) => x.key === "board_normal")!.used[0].product?.id).toBe("board-15");
    expect(pick(12.5).steps.find((x) => x.key === "board_normal")!.used[0].product?.id).toBe(board.id);
  });
  it("a thickness nobody sells leaves the board without a product (never another thickness)", () => {
    expect(pick(9.5).steps.find((x) => x.key === "board_normal")!.used[0].product).toBeNull();
  });
  it("one thickness only: nothing to ask", () => {
    const sel = defaultSelection("gypsum", ctx.catalogue);
    const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5 } } };
    expect(priceSelection(s, q, ctx).problems.some((p) => p.reason === "thickness")).toBe(false);
  });
  it("the template keeps the chosen thickness, and the quote names it", () => {
    const sel = defaultSelection("gypsum", cat, { steps: { board_normal: { lineId: board.lineId ?? null, brand: board.brand, coats: {}, on: true, thicknessMm: 15 } } });
    expect(sel.steps.board_normal.thicknessMm).toBe(15);
    const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5 } } };
    const snap = buildSnapshot(s, q, priceSelection(s, q, ctx2), { discountPercent: 0, method: "unit", estimated: false, vatPercent: 15, catalogue: cat });
    expect(snap.clientView.included.find((i) => i.step === "board_normal")?.spec).toEqual({ thicknessMm: 15, boardType: "normal" });
  });
});

describe("the purchase list names the board thickness bought", () => {
  it("the row's own thickness, never the one in the material's name", () => {
    const b15 = { ...board, id: "board-15", name: "لوح جبس عادي 12.5 مم", specs: { thicknessMm: 15, boardType: "normal" as const } };
    const cat = { products: [...products.filter((p) => p.id !== board.id), b15], rates: seededRates() };
    const c2: PricingContext = { ...ctx, catalogue: cat };
    const sel = defaultSelection("gypsum", cat);
    const s = { ...sel, steps: { ...sel.steps, metal: { ...sel.steps.metal, gaugeMm: 0.5 } } };
    const snap = buildSnapshot(s, q, priceSelection(s, q, c2), { discountPercent: 0, method: "unit", estimated: false, vatPercent: 15, catalogue: cat });
    const item = snap.purchaseList.find((i) => i.productId === "board-15")!;
    expect(item.label).toContain("سماكة 15 مم");
    expect(item.label).not.toContain("12.5");
  });
});

describe("the material list names the material, not one of its thicknesses", () => {
  it("«لوح جبس عادي» holding 12.5 and 15 mm", () => {
    const b15 = { ...board, id: "board-15", name: "لوح جبس عادي 15 مم", specs: { thicknessMm: 15, boardType: "normal" as const } };
    const b125 = { ...board, name: "لوح جبس عادي 12.5 مم", specs: { thicknessMm: 12.5, boardType: "normal" as const } };
    const cat = { products: [b125, b15], rates: seededRates() };
    expect(stepLines(cat, STEPS.gypsum.find((s) => s.key === "board_normal")!)).toEqual([{ lineId: board.lineId, name: "لوح جبس عادي" }]);
  });
});
