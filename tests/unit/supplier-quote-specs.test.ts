import { describe, expect, it } from "vitest";
import { matchQuoteLines, specDefaults, specLineName, type AiSuggestion, type PackRef } from "@/lib/catalogue/supplier-quote";

/**
 * Owner report (Dec 2026): two gypsum suppliers' quotes (Q20261129-8684 «نقطة الاستواء», ARTAL1498)
 * list every profile in 0.40 / 0.50 / 0.60 mm and studs / runners in two widths — all of them were
 * linked to our one C channel / stud, or offered as new materials. Owner: «each client picks the
 * thickness — it is added (agreed before)». The lines below are the quotes' own item names; the AI
 * answers are what the reader returns for them (catalogue index + the specs it read).
 */
const P = (id: string, line: string, category: string, size: number, unit: string, specs: PackRef["specs"] = {}, brand: string | null = null): PackRef => ({
  id, line, category, size, unit, label: null, brand, brandId: brand ? `b-${brand}` : null, groupId: `g-${line}`, productId: `p-${line}-${brand}`, specs, sizeMeasure: unit === "bar" ? "m" : unit === "sheet" ? "m2" : unit === "box" ? "pcs" : null,
});
// the owner's catalogue as it is: metal without a gauge, the moisture board without a thickness
const CAT: PackRef[] = [
  P("normal", "لوح جبس عادي 12.5 مم", "gypsum_board", 2.88, "sheet", { thickness_mm: 12.5, board_type: "normal" }),
  P("moist", "لوح جبس مقاوم للرطوبة", "gypsum_board", 2.88, "sheet", { board_type: "moisture" }),
  P("moist-mada", "لوح جبس مقاوم للرطوبة", "gypsum_board", 2.88, "sheet", { board_type: "moisture" }, "مدى Mada"),
  P("c", "قطاع C رئيسي", "c_channel", 3, "bar"),
  P("omega", "قطاع أوميغا", "omega", 3, "bar"),
  P("angle", "زاوية محيط", "angle", 3, "bar"),
  P("shadow", "بروفايل شادو", "shadow_profile", 3, "bar"),
  P("stud", "قائم (ستد)", "stud", 3, "bar"),
  P("track", "مجرى (تراك)", "track", 3, "bar"),
  P("rod", "سيخ تعليق مسنن", "hanger_rod", 3, "bar"),
  P("clips", "كلبسات", "clips", 100, "box"),
  P("anchors", "فيشر", "anchors", 100, "box"),
  P("hatch40", "فتحة صيانة 40×40", "hatch", 1, "piece"),
];
const i = (id: string) => CAT.findIndex((k) => k.id === id);
const ai = (ref: string | null, specs: AiSuggestion["specs"] = null, extra: Partial<AiSuggestion> = {}): AiSuggestion => ({ ref: ref ? i(ref) : null, confidence: ref ? "high" : null, specs, ...extra });
const run = (lines: { description: string; unit: string | null; ai: AiSuggestion }[]) => matchQuoteLines(lines, { aliases: [], packs: CAT, brands: [{ id: "b-مدى Mada", name: "مدى Mada" }] });

describe("a spec the supplier names is its own material", () => {
  const nuqta = [
    { description: "سي شنل (جسر) C.channel 12mm* 0.40", unit: null, ai: ai("c", { gauge_mm: 0.4 }) },
    { description: "سي شنل (جسر) C.channel 12mm* 0.50", unit: null, ai: ai("c", { gauge_mm: 0.5 }) },
    { description: "C-Channel 0.6x3MTR", unit: null, ai: ai("c", { gauge_mm: 0.6 }) },
    { description: "SHADOW CAP ANGLE 0.50", unit: null, ai: ai("shadow", { gauge_mm: 0.5 }) },
    { description: "جبس بورد مدى رطوبة Gypsum board Mada MR 240X120 - 12.50mm", unit: null, ai: ai("moist-mada", { thickness_mm: 12.5, board_type: "moisture" }) },
    { description: "Thread Rod 6mm", unit: null, ai: ai("rod") },
  ];
  it("three gauges of our one C channel never land on it: each is offered as its own material, or as ours", () => {
    const m = run(nuqta);
    for (const x of m.slice(0, 3)) {
      expect(x.packId).toBeNull();
      expect(x.specOffers?.map((o) => o.mode).sort()).toEqual(["new", "set"]);
    }
    expect(m.slice(0, 3).map((x) => x.specOffers!.find((o) => o.mode === "new")!.specs.gauge_mm)).toEqual([0.4, 0.5, 0.6]);
    // several gauges of one material in the quote: each its own material by default, the owner says which one ours is
    expect(specDefaults(m).slice(0, 3)).toEqual(["new", "new", "new"]);
  });
  it("one spec of a material without it: ours takes it by default (no second material)", () => {
    const m = run(nuqta);
    expect(specDefaults(m)[3]).toBe("set");
    expect(m[4].specOffers?.find((o) => o.mode === "set")).toMatchObject({ baseGroupId: "g-لوح جبس مقاوم للرطوبة", brandId: "b-مدى Mada", specs: { thickness_mm: 12.5, board_type: "moisture" } });
    expect(specDefaults(m)[4]).toBe("set");
    // nothing to compare: as before
    expect(m[5].packId).toBe("rod");
  });
  it("once a gauge is on file, that line is that material — never the other gauges'", () => {
    const withGauges = [...CAT, P("c5", "قطاع C رئيسي 0.5 مم", "c_channel", 3, "bar", { gauge_mm: 0.5 }), P("c6", "قطاع C رئيسي 0.6 مم", "c_channel", 3, "bar", { gauge_mm: 0.6 })];
    const m = matchQuoteLines(
      [
        { description: "C.channel 12mm* 0.50", unit: null, ai: { ref: withGauges.findIndex((k) => k.id === "c6"), confidence: "high", specs: { gauge_mm: 0.5 } } },
        { description: "C-Channel 0.6x3MTR", unit: null, ai: { ref: withGauges.findIndex((k) => k.id === "c6"), confidence: "high", specs: { gauge_mm: 0.6 } } },
      ],
      { aliases: [], packs: withGauges },
    );
    expect(m[0].packId).toBe("c5");
    expect(m[1].packId).toBe("c6");
    expect(m[1].how).toBe("ai");
  });
  it("ARTAL: two widths of stud and runner are two materials; one gauge of C / omega takes ours", () => {
    const m = run([
      { description: "ستاد صغير 06 - STUD 42 / 06", unit: "وحدة", ai: ai("stud", { gauge_mm: 0.6, width_mm: 42 }) },
      { description: "ستاد كبير 7.5 / 06 سم - STUD 06-7.5", unit: "وحدة", ai: ai("stud", { gauge_mm: 0.6, width_mm: 75 }) },
      { description: "جسر 06 - c channel 06", unit: "وحدة", ai: ai("c", { gauge_mm: 0.6 }) },
      { description: "اوميجا 06 - OMEGA 06", unit: "وحدة", ai: ai("omega", { gauge_mm: 0.6 }) },
    ]);
    expect(specDefaults(m)).toEqual(["new", "new", "set", "set"]);
    expect(m[1].specOffers!.find((o) => o.mode === "new")!.specs).toEqual({ gauge_mm: 0.6, width_mm: 75 });
  });
  it("a board type we have under another material is never copied into it", () => {
    const [m] = run([{ description: "Gypsum board FR 12.5", unit: null, ai: ai("normal", { thickness_mm: 12.5, board_type: "fire" }) }]);
    expect(m.packId).toBeNull();
    expect(m.specOffers ?? []).toEqual([]);
  });
  it("a hatch is flagged: the supplier sells the panel, our item is supply + install", () => {
    const [m] = run([{ description: "فتحة صيانة ACCESS PANEL 40X40", unit: null, ai: ai("hatch40") }]);
    expect(m.packId).toBe("hatch40");
    expect(m.supplyOnly).toBe(true);
  });
});

describe("a box of another count, a single piece", () => {
  it("a box of 500 clips is never our box of 100", () => {
    const [m] = run([{ description: "Omega Clips (500 Pcs Box)", unit: "box", ai: ai("clips", null, { size: 500, sizeUnit: "pcs" }) }]);
    expect(m.packId).toBeNull();
  });
  it("one anchor at 2.50 is never the price of our box of 100", () => {
    const [m] = run([{ description: "بلاستك فيشر Fisher 6MM", unit: "حبة", ai: ai("anchors") }]);
    expect(m.packId).toBeNull();
  });
});

describe("a new material's name", () => {
  const text = { gauge: (n: string) => `${n} مم`, width: (n: string) => `عرض ${n} مم`, thickness: (n: string) => `${n} مم` };
  it("adds the spec, or replaces ours in the name", () => {
    expect(specLineName({ name: "قطاع C رئيسي", specs: {} }, { gauge_mm: 0.5 }, text)).toBe("قطاع C رئيسي — 0.5 مم");
    expect(specLineName({ name: "قائم (ستد)", specs: {} }, { gauge_mm: 0.6, width_mm: 75 }, text)).toBe("قائم (ستد) — عرض 75 مم — 0.6 مم");
    expect(specLineName({ name: "لوح جبس عادي 12.5 مم", specs: { thickness_mm: 12.5 } }, { thickness_mm: 15 }, text)).toBe("لوح جبس عادي 15 مم");
  });
});

/** Review (Dec 2026): a brand we don't carry never takes the brand of our material through a spec offer. */
describe("spec offers keep the line's own brand", () => {
  const GY: PackRef[] = [P("c-gy", "قطاع C رئيسي", "c_channel", 3, "bar", {}, "Gyproc")];
  const brands = [{ id: "b-Gyproc", name: "Gyproc" }, { id: "b-Knauf", name: "Knauf" }];
  it("a header naming a brand we don't carry: no offer under ours", () => {
    const [m] = matchQuoteLines([{ description: "C channel 0.40", unit: null, ai: { ref: 0, confidence: "high", specs: { gauge_mm: 0.4 } } }], { aliases: [], packs: GY, brands: [{ id: "b-Gyproc", name: "Gyproc" }], documentBrand: "Siniat" });
    expect(m.specOffers ?? []).toEqual([]);
  });
  it("a line naming our other brand (none of its C channel): the offer is under that brand, never Gyproc", () => {
    const [m] = matchQuoteLines([{ description: "Knauf C channel 0.40", unit: null, ai: { ref: 0, confidence: "high", specs: { gauge_mm: 0.4 } } }], { aliases: [], packs: GY, brands });
    for (const o of m.specOffers ?? []) expect(o.brandId).toBe("b-Knauf");
  });
});
