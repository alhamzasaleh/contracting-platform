import { describe, expect, it } from "vitest";
import { lineUnitKind, packsForUnit } from "@/lib/catalogue/price-analysis";
import { aliasKey, catalogueForAi, matchQuoteLines, type PackRef } from "@/lib/catalogue/supplier-quote";

/**
 * Owner report (Nov 2026): a new supplier's quote (ARTAL1498, gypsum and metal) linked to none of
 * his materials. Root cause: every line's unit was «وحدة», unknown → read as a price per metre →
 * never matched; and a piece price only matched packs of size 1, while bars are stored per bar
 * length (3) and boards per sheet area (2.88). The lines below are the quote's own item names.
 */
const ARTAL = [
  "مدي رطوبة - mada mr",
  "ستاد صغير 06 - STUD 42 / 06",
  "ستاد كبير 7.5 / 06 سم - STUD 06-7.5",
  "رنر كبير 7.5 - 06 - RUNNER 06 -7.5",
  "رنر 06 - runner 06",
  "اوميجا 06 - OMEGA 06",
  "جسر 06 - c channel 06",
  "زاوية دبليو 06 - W ANGLE 06",
  "برغي + فيشر - FISHER + SCREW",
  "برغي انش وربع - screw 1.25 10",
  "فيشر ذهبي - FISHER SEKH 11",
  "زاوية دبل شادو - shadow angle 12",
].map((description) => ({ description, unit: "وحدة" }));

/** the default catalogue's gypsum lines (as seeded): bars per 3 m, boards per sheet, boxes of 100 */
const CATALOGUE: PackRef[] = [
  { id: "board_moisture", line: "لوح جبس مقاوم للرطوبة", brand: "مدى Mada", size: 2.88, label: "لوح", unit: "sheet", specs: { thickness_mm: 12.5, board_type: "moisture" } },
  { id: "board_normal", line: "لوح جبس عادي 12.5 مم", brand: "كناوف Knauf", size: 2.88, label: "لوح", unit: "sheet", specs: { thickness_mm: 12.5, board_type: "normal" } },
  { id: "c_channel", line: "قطاع C رئيسي", brand: null, size: 3, label: "عود 3م", unit: "bar", specs: { gauge_mm: 0.6 } },
  { id: "omega", line: "قطاع أوميغا", brand: null, size: 3, label: "عود 3م", unit: "bar", specs: { gauge_mm: 0.6 } },
  { id: "stud", line: "قائم (ستد)", brand: null, size: 3, label: "عود 3م", unit: "bar" },
  { id: "track", line: "مجرى (تراك)", brand: null, size: 3, label: "عود 3م", unit: "bar" },
  { id: "edge_angle", line: "زاوية محيط", brand: null, size: 3, label: "عود 3م", unit: "bar" },
  { id: "shadow", line: "بروفايل شادو", brand: null, size: 3, label: "عود 3م", unit: "bar" },
  { id: "anchors", line: "فيشر", brand: null, size: 100, label: "علبة 100", unit: "box" },
  { id: "putty", line: "معجون", brand: "الجزيرة", size: 20, label: "كيس", unit: "kg" },
];

describe("units on suppliers' documents", () => {
  it("«وحدة» / unit = one selling unit of the supplier (his pack, bar, sheet or box) — never a price per metre", () => {
    for (const u of ["وحدة", "وحده", "unit", "Units", "EA"]) expect(lineUnitKind(u), u).toBe("pack");
    for (const u of ["متر", "م2", "لتر", "كجم"]) expect(lineUnitKind(u), u).toBeNull();
  });
  it("a piece price (حبة / لوح / قطعة) is the price of one bar or one sheet, not only of a pack of one", () => {
    const ids = (u: string) => packsForUnit(u, CATALOGUE).map((k) => k.id);
    expect(ids("حبة")).toEqual(expect.arrayContaining(["c_channel", "board_moisture", "stud"]));
    expect(ids("لوح")).toContain("board_normal");
    // a box of 100 or a 20 kg bag is never «one piece»
    expect(ids("حبة")).not.toContain("anchors");
    expect(ids("حبة")).not.toContain("putty");
  });
});

describe("the ARTAL quote", () => {
  it("no line is treated as a price per metre any more; the AI's suggestions are offered for the owner to confirm", () => {
    // the AI's answer for this file (indexes into the catalogue sent to it)
    const ai = ARTAL.map((_, i) => ({ ref: [0, 4, 4, 5, 5, 3, 2, 6, 8, null, 8, 7][i], confidence: "high" as const }));
    const m = matchQuoteLines(ARTAL.map((l, i) => ({ ...l, ai: ai[i] })), { aliases: [], packs: CATALOGUE });
    expect(m.every((x) => !x.perMeasure)).toBe(true);
    expect(m.map((x) => x.packId)).toEqual(["board_moisture", "stud", "stud", "track", "track", "omega", "c_channel", "edge_angle", "anchors", null, "anchors", "shadow"]);
    expect(m.filter((x) => x.packId).every((x) => x.how === "ai")).toBe(true);
  });
  it("a brand is read in Arabic or English alone («مدى Mada» ↔ «mada»)", () => {
    const [m] = matchQuoteLines([{ description: "مدي رطوبة - mada mr", unit: "وحدة" }], { aliases: [], packs: CATALOGUE });
    expect(m.choices).toContain("board_moisture");
  });
});

describe("the AI's suggestion is checked before it is offered", () => {
  const line = { description: "جسر 06", unit: "وحدة" };
  it("an index outside the catalogue, a low-confidence answer or a unit that can't be that pack is dropped", () => {
    const [a, b, c] = matchQuoteLines(
      [{ ...line, ai: { ref: 99, confidence: "high" } }, { ...line, ai: { ref: 2, confidence: "low" } }, { description: "قطاع C", unit: "متر", ai: { ref: 2, confidence: "high" } }],
      { aliases: [], packs: CATALOGUE },
    );
    expect(a.packId).toBeNull();
    expect(b.packId).toBeNull();
    expect(b.choices).toContain("c_channel");
    expect(c).toMatchObject({ packId: null, perMeasure: true });
  });
  it("his saved name still wins over the AI", () => {
    const [m] = matchQuoteLines([{ ...line, ai: { ref: 3, confidence: "high" } }], { aliases: [{ alias_key: aliasKey("جسر 06"), pack_id: "c_channel" }], packs: CATALOGUE });
    expect(m).toMatchObject({ packId: "c_channel", how: "saved" });
  });
  it("the list sent to the AI names each material with its brand, size and specs — never a price", () => {
    const text = catalogueForAi(CATALOGUE);
    expect(text).toContain("[2] قطاع C رئيسي");
    expect(text).toContain("0.6");
    expect(text).toContain("مدى Mada");
    expect(text).not.toMatch(/ر\.س|SAR|price/i);
  });
});
