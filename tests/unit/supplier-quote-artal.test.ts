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
  it("«وحدة» / unit / each = one item (a bar, a sheet, a pack of one) — never a box, never a price per metre", () => {
    for (const u of ["وحدة", "وحده", "unit", "Units", "EA", "each"]) expect(lineUnitKind(u), u).toBe("piece");
    for (const u of ["متر", "م2", "لتر", "كجم"]) expect(lineUnitKind(u), u).toBeNull();
    // review: a price «each» is never saved as the price of a box of 100
    const ids = packsForUnit("each", CATALOGUE).map((k) => k.id);
    expect(ids).not.toContain("anchors");
    expect(ids).toEqual(expect.arrayContaining(["c_channel", "board_moisture"]));
  });
  it("a piece price (حبة / لوح / قطعة) is the price of one bar or one sheet, not only of a pack of one", () => {
    const ids = (u: string) => packsForUnit(u, CATALOGUE).map((k) => k.id);
    expect(ids("حبة")).toEqual(expect.arrayContaining(["c_channel", "board_moisture", "stud"]));
    expect(ids("لوح")).toContain("board_normal");
    // a box of 100 or a 20 kg bag is never «one piece»
    expect(ids("حبة")).not.toContain("anchors");
    expect(ids("حبة")).not.toContain("putty");
    // review: a line sold by the piece keeps its pack's count — a carton of 12 is not one piece
    const carton: PackRef[] = [{ id: "c12", line: "أخرى", brand: null, size: 12, label: "كرتون 12", unit: "piece" }, { id: "p1", line: "أخرى", brand: null, size: 1, label: "حبة", unit: "piece" }];
    expect(packsForUnit("حبة", carton).map((k) => k.id)).toEqual(["p1"]);
  });
});

describe("the ARTAL quote", () => {
  it("no line is treated as a price per metre any more; the AI's suggestions are offered for the owner to confirm", () => {
    // the AI's answer for this file (indexes into the catalogue sent to it)
    const ai = ARTAL.map((_, i) => ({ ref: [0, 4, 4, 5, 5, 3, 2, 6, 8, null, 8, 7][i], confidence: "high" as const }));
    const m = matchQuoteLines(ARTAL.map((l, i) => ({ ...l, ai: ai[i] })), { aliases: [], packs: CATALOGUE });
    expect(m.every((x) => !x.perMeasure)).toBe(true);
    // the anchors are a box of 100 here: a price per «وحدة» is never taken for the box
    expect(m.map((x) => x.packId)).toEqual(["board_moisture", "stud", "stud", "track", "track", "omega", "c_channel", "edge_angle", null, null, null, "shadow"]);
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

describe("review: the AI's suggestion and brand words are checked in code", () => {
  const paints: PackRef[] = [
    { id: "jaz", line: "معجون جدران", brand: "دهانات الجزيرة", size: 20, label: "كيس", unit: "bag" },
    { id: "jot", line: "معجون جدران", brand: "جوتن Jotun", size: 20, label: "كيس", unit: "bag" },
  ];
  it("a generic word of a brand name («دهانات») never names the brand", () => {
    const [m] = matchQuoteLines([{ description: "معجون جدران دهانات جوتن 20 كجم", unit: "كيس" }], { aliases: [], packs: paints });
    expect(m.packId).toBe("jot");
  });
  it("the AI's pick of another brand than the line names is only offered as a choice", () => {
    const [m] = matchQuoteLines([{ description: "معجون جدران جوتن", unit: "كيس", ai: { ref: 0, confidence: "high" } }], { aliases: [], packs: paints });
    expect(m.packId).not.toBe("jaz");
    expect(m.choices).toContain("jaz");
  });
  it("the AI's confidence travels with its suggestion", () => {
    const [h, md] = matchQuoteLines(
      [{ description: "جسر 06", unit: "وحدة", ai: { ref: 2, confidence: "high" } }, { description: "جسر 06", unit: "وحدة", ai: { ref: 2, confidence: "medium" } }],
      { aliases: [], packs: CATALOGUE },
    );
    expect(h).toMatchObject({ packId: "c_channel", how: "ai", confidence: "high" });
    expect(md).toMatchObject({ packId: "c_channel", how: "ai", confidence: "medium" });
  });
});

describe("review: one unit rule for purchase invoices too", () => {
  it("an invoice line «وحدة» / «حبة» fills a ready bar or sheet line; never a box", async () => {
    const { applyInvoiceToRows, listRows } = await import("@/lib/purchases");
    let n = 0;
    const next = () => ++n;
    const ready = listRows(
      [
        { description: "قطاع C رئيسي", colour: "", quantity: 20, unit: "bar", unit_price: 11, item: "new", product_id: "p-c", general: true, remaining: 20 },
        { description: "لوح جبس مقاوم للرطوبة", colour: "", quantity: 10, unit: "sheet", unit_price: 30, item: "new", product_id: "p-b", general: true, remaining: 10 },
        { description: "فيشر", colour: "", quantity: 2, unit: "pack", unit_price: 30, item: "new", product_id: "p-f", general: true, remaining: 2 },
      ],
      next,
    );
    const out = applyInvoiceToRows(ready, [
      { description: "قطاع C رئيسي", quantity: 18, unit: "وحدة", unit_price: 3.3 },
      { description: "لوح جبس مقاوم للرطوبة", quantity: 9, unit: "حبة", unit_price: 24.1 },
      { description: "فيشر", quantity: 5, unit: "وحدة", unit_price: 10 },
    ], [], [], next);
    expect(out.find((r) => r.description === "قطاع C رئيسي" && r.suggested)!.quantity).toBe("18");
    expect(out.find((r) => r.description === "لوح جبس مقاوم للرطوبة" && r.suggested)!.quantity).toBe("9");
    // the box line stays as it was: a price per «وحدة» isn't a box
    expect(out.find((r) => r.description === "فيشر" && r.suggested)!.include).toBe(false);
  });
  it("an invoice price «حبة» on a bar / board is offered for that bar / board; «each» never for a box", async () => {
    const { invoicePriceOffers } = await import("@/lib/catalogue/price-analysis");
    const packs = { "p-c": [{ id: "bar3", size: 3, unit: "bar" }], "p-f": [{ id: "box100", size: 100, unit: "box" }] };
    const offers = invoicePriceOffers(
      [{ id: "l1", productId: "p-c", description: "قطاع C", unitPrice: 3.3, unit: "حبة" }, { id: "l2", productId: "p-f", description: "وردات", unitPrice: 0.25, unit: "each" }],
      { supplierId: "s", vatOnInvoice: true, packs, current: [] },
    );
    expect(offers.find((o) => o.lineId === "l1")?.packId).toBe("bar3");
    expect(offers.find((o) => o.lineId === "l2")?.packId ?? null).toBeNull();
  });
});

describe("review: «confirm all suggestions»", () => {
  it("takes only sure, readable AI suggestions the owner didn't change, and never remembers names by itself", async () => {
    const { bulkConfirmable } = await import("@/components/catalogue/supplier-quote-import");
    const row = { key: 1, include: false, description: "جسر 06", unit: "وحدة", price: "3.3", pack: "c", how: "ai" as const, confidence: "high" as const, remember: false, unclear: false, perMeasure: false };
    expect(bulkConfirmable(row)).toBe(true);
    expect(bulkConfirmable({ ...row, confidence: "medium" })).toBe(false);
    expect(bulkConfirmable({ ...row, unclear: true })).toBe(false);
    expect(bulkConfirmable({ ...row, touched: true })).toBe(false);
    expect(bulkConfirmable({ ...row, how: "guess" })).toBe(false);
  });
});
