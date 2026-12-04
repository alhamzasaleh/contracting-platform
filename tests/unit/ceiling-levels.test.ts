import { describe, expect, it } from "vitest";
import { computeGypsum, GYPSUM_CATALOGUE, GYPSUM_PARAMS, type CatalogueProduct, type GypsumCatalogue } from "@/lib/engine";
import { defaultSelection, EMPTY_QUANTITIES, priceSelection, type PricingContext, type Quantities } from "@/lib/pricing";
import { surveyQuantities, type SurveyRoom } from "@/lib/survey";
import { roomSchemaLevels, surveyTotalsSchema } from "@/lib/survey/schema";
import { seededProducts, seededRates } from "./helpers/seed";

/**
 * Ceiling levels, cornices, frames and curtain pockets (owner, Dec 2026). «طبقتين» in the trade means a
 * ceiling on two levels — a recessed coffer whose edge drops (e.g. 20 cm) — never two boards on top of
 * each other. The drop's vertical strip is board on C channel (top + bottom) and omega; a cornice may
 * run along the drop and along the walls (bought by the piece, 0.90–1 m; fitted per metre); frames
 * (براويز) and curtain pockets are per metre. All of it is loaded into the ceiling price per m².
 */
const cat: GypsumCatalogue = {
  ...GYPSUM_CATALOGUE,
  cornice: { length: 1, price: 30 },
  frame: { length: 2.4, price: 12 },
  labour: { ...GYPSUM_CATALOGUE.labour, levelPerM: 20, cornicePerM: 10, framePerM: 6, curtainPerM: 25 },
};
const p = GYPSUM_PARAMS;
const room = { id: "r", name: "مجلس", L: 7, W: 4.4, boardType: "normal" as const };
const line = (r: ReturnType<typeof computeGypsum>, k: string) => r.lines.find((l) => l.key === k);

describe("the engine", () => {
  it("a coffer's drop adds its board strip, C top and bottom, vertical omegas and labour per metre", () => {
    const base = computeGypsum({ rooms: [room] }, cat, p);
    // majlis coffer 2.91 × 5.43, drop 20 cm → edge 16.68 m, strip 3.336 m²
    const r = computeGypsum({ rooms: [room], levels: { edgeM: 16.68, drop: 0.2 } }, cat, p);
    expect(line(r, "board_normal")!.need).toBeCloseTo(line(base, "board_normal")!.need + 3.34, 2);
    expect(line(r, "c_channel")!.need).toBeCloseTo(line(base, "c_channel")!.need + 16.68 * 2, 2);
    // omegas every grid spacing along the edge, each the drop's height
    expect(line(r, "omega")!.need).toBeCloseTo(line(base, "omega")!.need + (16.68 / 0.4) * 0.2, 2);
    expect(line(r, "labour_level")).toMatchObject({ qty: 16.68, unitPrice: 20, workType: "ceilings" });
    // the ceiling area itself doesn't change
    expect(r.areas.ceilings).toBe(base.areas.ceilings);
  });

  it("cornice: pieces per run (1 m → 17, 0.90 m → 19 for the majlis coffer), fitted per metre", () => {
    const runs = [5.43, 5.43, 2.91, 2.91];
    const r = computeGypsum({ rooms: [room], corniceRuns: runs }, cat, p);
    expect(line(r, "cornice")).toMatchObject({ qty: 17, unitPrice: 30 });
    expect(line(r, "labour_cornice")!.qty).toBeCloseTo(16.68, 2);
    const short = computeGypsum({ rooms: [room], corniceRuns: runs }, { ...cat, cornice: { length: 0.9, price: 27 } }, p);
    expect(line(short, "cornice")!.qty).toBe(19);
  });

  it("frames and curtain pockets per metre", () => {
    const r = computeGypsum({ rooms: [room], frameM: 12, curtainM: 6 }, cat, p);
    expect(line(r, "frame")).toMatchObject({ qty: 5, unitPrice: 12 });
    expect(line(r, "labour_frame")!.qty).toBe(12);
    expect(line(r, "labour_curtain")!.qty).toBe(6);
    const base = computeGypsum({ rooms: [room] }, cat, p);
    expect(line(r, "board_normal")!.need).toBeCloseTo(line(base, "board_normal")!.need + 6 * p.curtain.boardPerM, 2);
  });

  it("labour only: no materials, the labour stays", () => {
    const r = computeGypsum({ rooms: [room], levels: { edgeM: 10, drop: 0.2 }, corniceRuns: [10], frameM: 4, curtainM: 3, executeOnly: true }, cat, p);
    expect(r.lines.filter((l) => l.group === "material")).toEqual([]);
    expect(r.lines.map((l) => l.key)).toEqual(expect.arrayContaining(["labour_level", "labour_cornice", "labour_frame", "labour_curtain"]));
  });
});

const rm = (o: Partial<SurveyRoom>): SurveyRoom => ({
  id: "a", name: "مجلس", unit_label: null, length_m: 7, width_m: 4.4, height_m: 3, openings_m2: 0, gypsum_ceiling: true, ceiling_board: "normal",
  paint_walls: false, paint_ceiling: false, wall_zone: "normal", levels: [], wall_cornice: false, frames_m: 0, curtain_m: 0, ...o,
});

describe("survey → quantities", () => {
  it("rooms: coffers give the drop's edge and its average height; cornices along drops and walls; frames and curtains", () => {
    const q = surveyQuantities("gypsum", "rooms", [
      rm({ levels: [{ l: 5.43, w: 2.91, drop: 0.2, cornice: true }, { l: 2, w: 1, drop: 0.4, cornice: false }], wall_cornice: true, frames_m: 8, curtain_m: 6 }),
      rm({ id: "b", gypsum_ceiling: false, levels: [{ l: 2, w: 2, drop: 0.2, cornice: true }], frames_m: 5 }),
    ], {});
    expect(q.levelEdgeM).toBeCloseTo(16.68 + 6, 2);
    // weighted: (16.68 × 0.2 + 6 × 0.4) ÷ 22.68
    expect(q.levelDrop).toBeCloseTo((16.68 * 0.2 + 6 * 0.4) / 22.68, 4);
    expect(q.corniceRuns).toEqual([5.43, 5.43, 2.91, 2.91, 7, 7, 4.4, 4.4]);
    expect(q.corniceM).toBeCloseTo(16.68 + 22.8, 2);
    expect(q.frameM).toBe(8);
    expect(q.curtainM).toBe(6);
  });

  it("totals: typed lengths, the drop height in metres", () => {
    const q = surveyQuantities("gypsum", "total", [], { levelEdgeM: 40, levelDrop: 0.2, corniceM: 60, frameM: 10, curtainM: 12 });
    expect(q).toMatchObject({ levelEdgeM: 40, levelDrop: 0.2, corniceM: 60, frameM: 10, curtainM: 12 });
    expect(surveyTotalsSchema.safeParse({ levelEdgeM: 40, levelDrop: 0.2, corniceM: 60, frameM: 10, curtainM: 12 }).success).toBe(true);
    expect(surveyTotalsSchema.safeParse({ levelDrop: 3 }).success).toBe(false);
  });

  it("a coffer must fit its room and drop between 5 cm and 1.5 m; at most 6 per room", () => {
    const ok = { l: 5.43, w: 2.91, drop: 0.2, cornice: true };
    expect(roomSchemaLevels(7, 4.4).safeParse([ok]).success).toBe(true);
    // a coffer turned the other way still fits
    expect(roomSchemaLevels(4.4, 7).safeParse([ok]).success).toBe(true);
    expect(roomSchemaLevels(5, 2).safeParse([ok]).success).toBe(false);
    expect(roomSchemaLevels(7, 4.4).safeParse([{ ...ok, drop: 0.02 }]).success).toBe(false);
    expect(roomSchemaLevels(7, 4.4).safeParse([{ ...ok, drop: 2 }]).success).toBe(false);
    expect(roomSchemaLevels(70, 70).safeParse(Array.from({ length: 7 }, () => ok)).success).toBe(false);
  });
});

describe("pricing", () => {
  const CORNICE: CatalogueProduct = {
    id: "cn", lineId: "line-cornice", role: "cornice", brand: null, name: "كرنيش 10 سم", unit: "bar", refPackSize: null, coveragePerPack: null,
    surfaceFactor: 1, lengthM: 0.9, contentsPerPack: null, areaM2: null, colourSpecific: false, wastePercent: null, packs: [{ size: 0.9, price: 27 }],
  };
  const ctx = (extra: CatalogueProduct[], rates: Record<string, number> = {}): PricingContext => ({
    catalogue: { products: [...seededProducts(), ...extra], rates: { ...seededRates(), ...rates } },
    external: [], crew: [], vatPercent: 0,
  });
  const Q = (q: Partial<Quantities>): Quantities => ({ ...EMPTY_QUANTITIES, ceilNormal: 40, ...q });
  const why = (o: ReturnType<typeof priceSelection>) => o.problems.map((x) => `${x.step}:${x.reason}`);

  it("a cornice without a product, or a feature whose labour rate isn't set, can't be issued", () => {
    const c = ctx([]);
    const o = priceSelection(defaultSelection("gypsum", c.catalogue), Q({ corniceM: 12, levelEdgeM: 10, levelDrop: 0.2 }), c);
    expect(why(o)).toEqual(expect.arrayContaining(["cornice:no_product", "labour_rates:no_rate"]));
    expect(o.problems.filter((x) => x.reason === "no_rate").map((x) => x.role).sort()).toEqual(["labour.gypsum.cornice", "labour.gypsum.level"]);
  });

  it("with the product and the rates: priced, in the ceilings price, nothing to fix", () => {
    const c = ctx([CORNICE], { "labour.gypsum.cornice": 10, "labour.gypsum.level": 20 });
    const plain = priceSelection(defaultSelection("gypsum", c.catalogue), Q({}), c);
    const o = priceSelection(defaultSelection("gypsum", c.catalogue), Q({ corniceM: 12, levelEdgeM: 10, levelDrop: 0.2 }), c);
    expect(o.problems).toEqual([]);
    expect(o.result.lines.find((l) => l.key === "cornice")).toMatchObject({ qty: 14, unitPrice: 27 });
    // loaded into the ceilings' price per m² (owner: «نرفع سعر السقف كله»)
    const per = (x: typeof o) => x.price.byWorkType.find((w) => w.workType === "ceilings")!.pricePerM2;
    expect(per(o)).toBeGreaterThan(per(plain));
  });

  it("labour only: no cornice product needed, the rate still is", () => {
    const c = ctx([]);
    const sel = defaultSelection("gypsum", c.catalogue);
    const o = priceSelection({ ...sel, options: { ...sel.options, projectType: "labour" } }, Q({ corniceM: 12 }), c);
    expect(why(o)).toEqual(["labour_rates:no_rate"]);
  });
});

describe("the migration's rates", () => {
  it("equal the engine's defaults (labour at 0 until the owner sets it)", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync("supabase/migrations/20270221000001_ceiling_levels.sql", "utf8");
    const rows = Object.fromEntries([...sql.matchAll(/\(p_org, '[a-z]+', \d+, '([a-zA-Z.]+)', ([0-9.]+),/g)].map(([, k, v]) => [k, Number(v)]));
    expect(rows).toEqual({
      "gypsum.level.cPerM": GYPSUM_PARAMS.level.cPerM,
      "gypsum.curtain.boardPerM": GYPSUM_PARAMS.curtain.boardPerM,
      "gypsum.curtain.cPerM": GYPSUM_PARAMS.curtain.cPerM,
      "labour.gypsum.level": GYPSUM_CATALOGUE.labour.levelPerM,
      "labour.gypsum.cornice": GYPSUM_CATALOGUE.labour.cornicePerM,
      "labour.gypsum.frame": GYPSUM_CATALOGUE.labour.framePerM,
      "labour.gypsum.curtain": GYPSUM_CATALOGUE.labour.curtainPerM,
    });
  });
});

describe("rooms read from the database", () => {
  it("keep their valid coffers, the wall cornice, frames and curtain (numbers from strings)", async () => {
    const { roomFromRow } = await import("@/lib/survey/shape");
    const r = roomFromRow({
      id: "a", name: "مجلس", length_m: "7", width_m: "4.4", height_m: "3", openings_m2: "0",
      levels: [{ l: 5.43, w: 2.91, drop: 0.2, cornice: true }, { l: "x" }, null], wall_cornice: true, frames_m: "8.00", curtain_m: "6.00",
    });
    expect(r).toMatchObject({ levels: [{ l: 5.43, w: 2.91, drop: 0.2, cornice: true }], wall_cornice: true, frames_m: 8, curtain_m: 6 });
    expect(roomFromRow({ id: "b", name: "x" })).toMatchObject({ levels: [], wall_cornice: false, frames_m: 0, curtain_m: 0 });
  });
});

describe("review fixes", () => {
  it("rooms mode: lengths typed among the extras are added to the rooms', never lost", () => {
    const q = surveyQuantities("gypsum", "rooms", [rm({ levels: [{ l: 5.43, w: 2.91, drop: 0.2, cornice: true }], curtain_m: 6 })], { corniceM: 40, frameM: 10, curtainM: 5, levelEdgeM: 20, levelDrop: 0.4 });
    expect(q.corniceM).toBeCloseTo(16.68 + 40, 2);
    expect(q.corniceRuns).toEqual([5.43, 5.43, 2.91, 2.91, 40]);
    expect(q.frameM).toBe(10);
    expect(q.curtainM).toBe(11);
    expect(q.levelEdgeM).toBeCloseTo(36.68, 2);
    expect(q.levelDrop).toBeCloseTo((16.68 * 0.2 + 20 * 0.4) / 36.68, 4);
  });

  it("the drops' and curtain pockets' boards get tape, compound and screws", () => {
    const base = computeGypsum({ rooms: [room] }, cat, p);
    const r = computeGypsum({ rooms: [room], levels: { edgeM: 16.68, drop: 0.2 }, curtainM: 6 }, cat, p);
    const extra = 16.68 * 0.2 + 6 * p.curtain.boardPerM;
    expect(line(r, "joint_compound")!.need).toBeCloseTo(line(base, "joint_compound")!.need + extra * p.compoundPerM2 * 1.05, 2);
    expect(line(r, "board_screws")!.need).toBeCloseTo(line(base, "board_screws")!.need + extra * p.screwsPerM2PerLayer * 1.05, 1);
  });

  it("the framing plan carries the drops' and curtain pockets' metal (bars equal the bill of quantities)", async () => {
    const { framingRuns } = await import("@/lib/engine/framing");
    const r = computeGypsum({ rooms: [room], levels: { edgeM: 16.68, drop: 0.2 }, curtainM: 6 }, cat, p) as ReturnType<typeof computeGypsum> & { framing: NonNullable<ReturnType<typeof computeGypsum>["framing"]> };
    const runs = framingRuns(r.framing, "trough");
    const { cutToBars } = await import("@/lib/engine/cutting");
    expect(cutToBars(runs.c.map((x) => x.length), 3).bars).toBe(line(r, "c_channel")!.qty);
    expect(cutToBars(runs.omega.map((x) => x.length), 3).bars).toBe(line(r, "omega")!.qty);
  });

  it("totals: a drop edge needs its height", () => {
    expect(surveyTotalsSchema.safeParse({ levelEdgeM: 30 }).success).toBe(false);
    expect(surveyTotalsSchema.safeParse({ levelEdgeM: 30, levelDrop: 0.2 }).success).toBe(true);
  });
});

describe("an older saved selection", () => {
  it("gets the steps added since (cornice, frames) from the defaults, keeping its own choices", async () => {
    const { withDefaultSteps } = await import("@/lib/pricing");
    const c = { products: seededProducts(), rates: seededRates() };
    const defaults = defaultSelection("gypsum", c);
    const oldSteps = Object.fromEntries(Object.entries(defaults.steps).filter(([k]) => k !== "cornice" && k !== "frame")) as typeof defaults.steps;
    const old = { ...defaults, steps: { ...oldSteps, metal: { ...oldSteps.metal, brand: "Knauf" } } };
    const merged = withDefaultSteps(old, defaults);
    expect(merged.steps.cornice).toEqual(defaults.steps.cornice);
    expect(merged.steps.frame).toEqual(defaults.steps.frame);
    expect(merged.steps.metal.brand).toBe("Knauf");
  });
});
