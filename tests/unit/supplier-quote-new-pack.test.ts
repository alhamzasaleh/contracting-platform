import { describe, expect, it } from "vitest";
import { linePrice, matchQuoteLines, type PackRef } from "@/lib/catalogue/supplier-quote";

/**
 * Owner report (Dec 2026): a paint dealer's quote (one brand on the header — «دهانات الجزيرة» — none
 * on the lines) linked to nothing, and the review asked for new materials. Root causes: the brand on
 * the document's header was never read, so no line named one of our brands; every line said
 * «Piece» (one pail), and a piece price only fitted packs of one / bars / sheets, never a 30 kg pail;
 * and a size we don't stock yet (16.2 L) had no way in but «new material». Also the price kept was
 * the printed one before the discount, while the owner pays the line total after the discount with
 * VAT ÷ its quantity. The lines below are that quote's own figures.
 */
const NEWTEX = { description: "NEWTEX -LN-S.WHITE- 30.0KG 30.0KG LN-S.WHITE نيوتكس", unit: "Piece", price: 113, quantity: 40, discount: 624.4, net_total: 3895.6, vat_amount: 584.34, total: 4479.94 };
const MAX_PRIMER = { description: "MAX PRIMER -WHITE BASE- 16.20L 16.20L WHITE BASE ماكس برايمر", unit: "Piece", price: 126, quantity: 2, discount: 25.2, net_total: 226.8, vat_amount: 34.02, total: 260.82 };
const TAPE = { description: "BLUE BIRD 20 YARDS 2 IN TAPE شطرطون 2بوصة 20 ياردة BLUE BIRD", unit: "Piece", price: 2.5, quantity: 24, discount: 0, net_total: 60, vat_amount: 9, total: 69 };

/** the owner's catalogue as it is: brands under the exterior lines, brandless interior lines */
const PACKS: PackRef[] = [
  { id: "profile_jotun", line: "بروفايل / تكسير خارجي", brand: "جوتن Jotun", size: 30, label: null, unit: "L", groupId: "g_profile", productId: "p_profile_jotun", brandId: "b_jotun", freeSize: true },
  { id: "profile_jaz", line: "بروفايل / تكسير خارجي", brand: "الجزيرة Al-Jazeera", size: 30, label: null, unit: "L", groupId: "g_profile", productId: "p_profile_jaz", brandId: "b_jaz", freeSize: true },
  { id: "ext_primer_jotun", line: "أساس خارجي", brand: "جوتن Jotun", size: 18, label: null, unit: "L", groupId: "g_ext_primer", productId: "p_ext_primer_jotun", brandId: "b_jotun", freeSize: true },
  { id: "ext_primer_jaz", line: "أساس خارجي", brand: "الجزيرة Al-Jazeera", size: 18, label: null, unit: "L", groupId: "g_ext_primer", productId: "p_ext_primer_jaz", brandId: "b_jaz", freeSize: true },
  { id: "ext_putty", line: "معجون خارجي", brand: null, size: 20, label: "20 كجم", unit: "kg", groupId: "g_ext_putty", productId: "p_ext_putty", brandId: null, freeSize: true },
  // masking tape is counted by length (owner, Dec 2026): a roll of 18.3 m
  { id: "tape", line: "شريط لاصق", brand: null, size: 18.3, label: "لفة 18.3 م", unit: "roll", groupId: "g_tape", productId: "p_tape", brandId: null, freeSize: false, sizeMeasure: "m" },
];
const BRANDS = [
  { id: "b_jotun", name: "جوتن Jotun" },
  { id: "b_jaz", name: "الجزيرة Al-Jazeera" },
  { id: "b_national", name: "الوطنية National" },
];
const at = (id: string) => PACKS.findIndex((k) => k.id === id);
const opts = (documentBrand: string | null = "دهانات الجزيرة") => ({ aliases: [], packs: PACKS, brands: BRANDS, documentBrand });

describe("the price kept = the line total after the discount, with VAT ÷ its quantity (owner)", () => {
  it("reads the quote's own figures", () => {
    expect(linePrice(NEWTEX)).toEqual({ price: 112, vatIncluded: true, from: "total" });
    expect(linePrice(MAX_PRIMER)).toEqual({ price: 130.41, vatIncluded: true, from: "total" });
    expect(linePrice(TAPE)).toEqual({ price: 2.88, vatIncluded: true, from: "total" });
  });
  it("a total without a VAT column is after the discount, VAT as the document says", () => {
    expect(linePrice({ price: 12, quantity: 10, discount: 20, net_total: 100, vat_amount: null, total: 100 })).toEqual({ price: 10, vatIncluded: null, from: "net" });
    // a 0 % line: its total is not «with VAT»
    expect(linePrice({ price: 12, quantity: 10, discount: 0, net_total: 120, vat_amount: 0, total: 120 })).toEqual({ price: 12, vatIncluded: null, from: "net" });
  });
  it("no quantity or totals → the printed price, as before", () => {
    expect(linePrice({ price: 45 })).toEqual({ price: 45, vatIncluded: null, from: "printed" });
    expect(linePrice({ price: 45, quantity: 0, total: 90 })).toEqual({ price: 45, vatIncluded: null, from: "printed" });
  });
});

describe("the brand on the document's header counts for lines that name none", () => {
  it("NEWTEX (one 30 kg pail, «Piece») is the Al-Jazeera profile the AI pointed at", () => {
    const [m] = matchQuoteLines([{ ...NEWTEX, ai: { ref: at("profile_jaz"), confidence: "high" } }], opts());
    expect(m).toMatchObject({ packId: "profile_jaz", how: "ai" });
    expect(m.newPack).toBeUndefined();
  });
  it("…never the Jotun profile, even when the AI says so: the header names another brand", () => {
    const [m] = matchQuoteLines([{ ...NEWTEX, ai: { ref: at("profile_jotun"), confidence: "high" } }], opts());
    expect(m.packId).toBeNull();
    expect(m.choices).toContain("profile_jotun");
  });
  it("a «Piece» line naming its pail size fits that pack (not only packs of one)", () => {
    const [m] = matchQuoteLines([{ ...NEWTEX, ai: { ref: at("profile_jaz"), confidence: "medium" } }], opts(null));
    expect(m.packId).toBe("profile_jaz");
  });
});

describe("a size we don't stock yet is offered as a new pack of the same material, not a new material", () => {
  it("MAX PRIMER 16.2 L → «add a 16.2 L pack to أساس خارجي — الجزيرة»", () => {
    const [m] = matchQuoteLines([{ ...MAX_PRIMER, ai: { ref: null, confidence: null, lineRef: at("ext_primer_jotun"), size: 16.2, sizeUnit: "L" } }], opts());
    expect(m.packId).toBeNull();
    expect(m.newPack).toEqual({ groupId: "g_ext_primer", line: "أساس خارجي", productId: "p_ext_primer_jaz", brandId: "b_jaz", brand: "الجزيرة Al-Jazeera", size: 16.2, unit: "L", option: { gauge_mm: null, width_mm: null, thickness_mm: null } });
  });
  it("a size we already have is that pack, not a new one", () => {
    const [m] = matchQuoteLines([{ ...MAX_PRIMER, description: "MAX PRIMER 18L", ai: { ref: null, confidence: null, lineRef: at("ext_primer_jotun"), size: 18, sizeUnit: "L" } }], opts());
    expect(m.newPack).toBeUndefined();
    expect(m.packId).toBe("ext_primer_jaz");
  });
  it("our brand not yet under that material → a new brand row on it (product null)", () => {
    const [m] = matchQuoteLines([{ description: "NATIONAL EXT PUTTY 25KG", unit: "Piece", ai: { ref: null, confidence: null, lineRef: at("ext_putty"), size: 25, sizeUnit: "kg" } }], opts(null));
    expect(m.newPack).toEqual({ groupId: "g_ext_putty", line: "معجون خارجي", productId: null, brandId: "b_national", brand: "الوطنية National", size: 25, unit: "kg", option: { gauge_mm: null, width_mm: null, thickness_mm: null } });
  });
  it("never: another measure (kg for a litre material), no size, no material", () => {
    const one = (l: Parameters<typeof matchQuoteLines>[0][number], d: string | null = "دهانات الجزيرة") => matchQuoteLines([l], opts(d))[0].newPack;
    expect(one({ ...MAX_PRIMER, ai: { ref: null, confidence: null, lineRef: at("ext_primer_jotun"), size: 16.2, sizeUnit: "kg" } })).toBeUndefined();
    // a header naming a brand we don't carry, the line naming none: nothing (a header names the dealer as often as the maker — review)
    expect(one({ ...MAX_PRIMER, ai: { ref: null, confidence: null, lineRef: at("ext_primer_jotun"), size: 16.2, sizeUnit: "L" } }, "دهانات هيمبل")).toBeUndefined();
    expect(one({ ...MAX_PRIMER, ai: { ref: null, confidence: null, lineRef: at("ext_primer_jotun"), size: null, sizeUnit: null } })).toBeUndefined();
    expect(one({ ...MAX_PRIMER, ai: { ref: null, confidence: null, lineRef: 99, size: 16.2, sizeUnit: "L" } })).toBeUndefined();
  });
  it("a brandless line with a brandless material → a new pack of that material", () => {
    const [m] = matchQuoteLines([{ description: "معجون خارجي 25 كجم", unit: "كيس", ai: { ref: null, confidence: null, lineRef: at("ext_putty"), size: 25, sizeUnit: "كجم" } }], opts(null));
    expect(m.newPack).toMatchObject({ productId: "p_ext_putty", brandId: null, size: 25 });
  });
});

describe("review fixes (Dec 2026)", () => {
  it("a piece price is never the price of a box of many, even when the line names the box's count", () => {
    const box: PackRef[] = [{ id: "screws", line: "براغي جبس", brand: null, size: 1000, label: "علبة 1000", unit: "box", groupId: "g_s", productId: "p_s", brandId: null, freeSize: false }];
    const [m] = matchQuoteLines([{ description: "براغي جبس 25mm (1000 pcs)", unit: "حبة", ai: { ref: 0, confidence: "high" } }], { aliases: [], packs: box });
    expect(m.packId).toBeNull();
  });
  it("a brand on the line we don't carry: never filed under the brandless row, no new pack", () => {
    const one = (desc: string, size: number) =>
      matchQuoteLines([{ description: desc, unit: "Piece", ai: { ref: null, confidence: null, lineRef: at("ext_putty"), size, sizeUnit: "kg", brand: "Sipes" } }], opts(null))[0];
    expect(one("SIPES EXT PUTTY 20KG", 20)).toMatchObject({ packId: null });
    // owner (Dec 2026): a brand we don't carry is offered as a NEW brand on that material — never the brandless row
    expect(one("SIPES EXT PUTTY 25KG", 25).newPack).toMatchObject({ groupId: "g_ext_putty", brandId: null, newBrand: "Sipes", productId: null, size: 25 });
  });
  it("a header naming a brand we don't carry: the AI's pick of a branded pack is only a choice", () => {
    const [m] = matchQuoteLines([{ ...NEWTEX, ai: { ref: at("profile_jotun"), confidence: "high" } }], opts("دهانات هيمبل"));
    expect(m.packId).toBeNull();
  });
  it("a kg pail on a material kept in litres is linked but flagged for review (never confirmed by «confirm all»)", () => {
    const [m] = matchQuoteLines([{ ...NEWTEX, ai: { ref: at("profile_jaz"), confidence: "high", size: 30, sizeUnit: "KG" } }], opts());
    expect(m).toMatchObject({ packId: "profile_jaz", unitMismatch: true });
    const [ok] = matchQuoteLines([{ ...NEWTEX, ai: { ref: at("profile_jaz"), confidence: "high", size: 30, sizeUnit: "L" } }], opts());
    expect(ok.unitMismatch).toBeUndefined();
  });
});

describe("the quote's supplier on file (retry after a failed approval never makes a second one)", () => {
  const all = [
    { id: "s1", name: "مؤسسة أسطورة الألوان التجارية", vat_number: null, is_active: true },
    { id: "s2", name: "نقطة الاستواء", vat_number: "310415281800003", is_active: false },
  ];
  it("by VAT number first, else the same name (Arabic folded)", async () => {
    const { existingSupplier } = await import("@/lib/catalogue/supplier-quote");
    expect(existingSupplier(all, { vat: "310415281800003", name: "x" })?.id).toBe("s2");
    expect(existingSupplier(all, { vat: null, name: "مؤسسة اسطورة الالوان التجارية" })?.id).toBe("s1");
    expect(existingSupplier(all, { vat: "300000000000003", name: "مورد ثاني" })).toBeNull();
  });
  it("reads the VAT number in Arabic digits", async () => {
    const { vatDigits } = await import("@/lib/catalogue/supplier-quote");
    expect(vatDigits("٣١٠٤١٥٢٨١٨٠٠٠٠٣")).toBe("310415281800003");
    expect(vatDigits("3104-1528 1800003")).toBe("310415281800003");
  });
});

/**
 * Owner (Dec 2026): «there's no product called profile — every maker names it its own way» (Jotun,
 * Al-Jazeera, Asib…). Each brand row under a material keeps its maker's own name (NEWTEX); the AI
 * sees it, and a line naming it is that brand's row of that material.
 */
describe("each maker's own name for the material", () => {
  const named: PackRef[] = PACKS.map((k) => (k.id === "profile_jaz" ? { ...k, tradeName: "NEWTEX" } : k.id === "ext_primer_jaz" ? { ...k, tradeName: "MAX PRIMER" } : k));
  it("is shown to the AI with the material and brand", async () => {
    const { catalogueForAi } = await import("@/lib/catalogue/supplier-quote");
    const text = catalogueForAi(named);
    expect(text).toContain("[1] بروفايل / تكسير خارجي — الجزيرة Al-Jazeera «NEWTEX»");
  });
  it("a line naming it is that brand's pack of that material — without the AI, without the header", () => {
    const [m] = matchQuoteLines([{ description: NEWTEX.description, unit: "Piece" }], { aliases: [], packs: named });
    // known (owner, Dec 2026): the maker's name + a size we stock is ticked by itself
    expect(m).toMatchObject({ packId: "profile_jaz", how: "trade" });
  });
  it("…and its size we don't stock is a new pack of that brand row", () => {
    const [m] = matchQuoteLines([{ description: MAX_PRIMER.description, unit: "Piece", ai: { ref: null, confidence: null, size: 16.2, sizeUnit: "L" } }], { aliases: [], packs: named });
    expect(m.newPack).toMatchObject({ groupId: "g_ext_primer", productId: "p_ext_primer_jaz", brandId: "b_jaz", size: 16.2 });
  });
  it("a name of a few letters never matches inside other words", () => {
    const short: PackRef[] = [{ ...PACKS[1], tradeName: "MAX" }];
    const [m] = matchQuoteLines([{ description: "MAXIMUM GLOSS 30KG", unit: "Piece" }], { aliases: [], packs: short });
    expect(m.packId).toBeNull();
  });
});

describe("review fixes: the maker's name never overrides what the line or its header says", () => {
  const named: PackRef[] = [
    ...PACKS.map((k) => (k.id === "profile_jaz" ? { ...k, tradeName: "NEWTEX" } : k)),
    { id: "int_jotun", line: "دهان جدران داخلي", brand: "جوتن Jotun", size: 18, label: null, unit: "L", groupId: "g_int", productId: "p_int_jotun", brandId: "b_jotun", freeSize: true, tradeName: "Jotashield" },
  ];
  const o = (doc: string | null = null) => ({ aliases: [], packs: named, brands: BRANDS, documentBrand: doc });
  it("header Al-Jazeera, line NEWTEX, the AI says Jotun's profile → only a choice (never confirmed by «all»)", () => {
    const [m] = matchQuoteLines([{ description: "NEWTEX 30KG", unit: "Piece", ai: { ref: named.findIndex((k) => k.id === "profile_jotun"), confidence: "high" } }], o("دهانات الجزيرة"));
    expect(m.how).not.toBe("ai");
    expect(m.packId).not.toBe("profile_jotun");
  });
  it("a line naming another brand of ours is never taken for a maker's name of another brand", () => {
    const [m] = matchQuoteLines([{ description: "National Jotashield 18L", unit: "Piece" }], o());
    expect(m.packId).toBeNull();
  });
  it("a header naming a brand we don't carry: a maker's name of ours doesn't make the line ours", () => {
    const [m] = matchQuoteLines([{ description: "Jotashield 18L", unit: "Piece", ai: { ref: null, confidence: null, brand: "Sipes" } }], o("Sipes Paints"));
    expect(m.packId).toBeNull();
  });
  it("the AI saying it's another material (a primer) wins over the maker's name", () => {
    const [m] = matchQuoteLines([{ description: "JOTASHIELD PRIMER 18L", unit: "Piece", ai: { ref: null, confidence: null, lineRef: named.findIndex((k) => k.id === "ext_primer_jotun") } }], o());
    expect(m.packId).not.toBe("int_jotun");
  });
  it("a name is learnt only where the line's own brand put it", () => {
    const [ok] = matchQuoteLines([{ description: "MAX PRIMER 18L", unit: "Piece", ai: { ref: at("ext_primer_jaz"), confidence: "high" } }], o("دهانات الجزيرة"));
    expect(ok.learnName).toBe(true);
    const [no] = matchQuoteLines([{ description: "MAX PRIMER 18L", unit: "Piece", ai: { ref: at("ext_primer_jotun"), confidence: "medium" } }], o());
    expect(no.learnName).toBeFalsy();
  });
});

describe("a maker's name read by the AI is worth keeping", () => {
  it("never a brand, a bare kind of paint or too long", async () => {
    const { cleanTradeName } = await import("@/lib/catalogue/supplier-quote");
    expect(cleanTradeName("  MAX PRIMER ", BRANDS)).toBe("MAX PRIMER");
    expect(cleanTradeName("NEWTEX", BRANDS)).toBe("NEWTEX");
    expect(cleanTradeName("Jotun", BRANDS)).toBeNull();
    expect(cleanTradeName("Primer", BRANDS)).toBeNull();
    expect(cleanTradeName("Silk White", BRANDS)).toBeNull();
    expect(cleanTradeName("SP", BRANDS)).toBeNull();
    expect(cleanTradeName("x".repeat(130), BRANDS)).toBeNull();
  });
});

/**
 * Owner (Dec 2026): «what matters is profile, Al-Jazeera, 30 kg — the colour has no price». A line
 * naming the maker's name and a size we stock is that pack, ticked by itself, whatever its colour /
 * base code; nothing new is ever made for a colour.
 */
describe("material + brand + size is enough: the colour never matters", () => {
  const named: PackRef[] = PACKS.map((k) => (k.id === "profile_jaz" ? { ...k, tradeName: "NEWTEX" } : k));
  it("any colour / code of NEWTEX 30 kg is the Al-Jazeera profile pack, known (ticked by itself)", () => {
    for (const d of ["NEWTEX -LN-S.WHITE- 30.0KG", "NEWTEX -LN-OFF WHITE 30KG", "NEWTEX GREY 7032 30.0KG", "نيوتكس NEWTEX بيج 30 كجم"]) {
      const [m] = matchQuoteLines([{ description: d, unit: "Piece" }], { aliases: [], packs: named });
      expect(m, d).toMatchObject({ packId: "profile_jaz", how: "trade" });
      expect(m.newPack, d).toBeUndefined();
    }
  });
  it("a size we don't stock is never «known»: it waits for the owner", () => {
    const [m] = matchQuoteLines([{ description: "NEWTEX WHITE 15KG", unit: "Piece", ai: { ref: null, confidence: null, size: 15, sizeUnit: "kg" } }], { aliases: [], packs: named });
    expect(m.how).not.toBe("trade");
  });
});

describe("known lines in the real path (review)", () => {
  const named: PackRef[] = PACKS.map((k) => (k.id === "profile_jaz" ? { ...k, tradeName: "NEWTEX" } : k));
  const o = { aliases: [], packs: named };
  const idx = named.findIndex((k) => k.id === "profile_jaz");
  it("the AI pointing at the same pack (any confidence) keeps it known", () => {
    for (const confidence of ["high", "medium", "low"] as const) {
      const [m] = matchQuoteLines([{ description: "NEWTEX -LN-S.WHITE- 30.0KG", unit: "Piece", ai: { ref: idx, confidence } }], o);
      expect(m, confidence).toMatchObject({ packId: "profile_jaz", how: "trade" });
    }
  });
  it("the AI pointing elsewhere doesn't override the maker's name + size", () => {
    const [m] = matchQuoteLines([{ description: "NEWTEX 30KG", unit: "Piece", ai: { ref: named.findIndex((k) => k.id === "profile_jotun"), confidence: "high" } }], o);
    expect(m).toMatchObject({ packId: "profile_jaz", how: "trade" });
  });
});

describe("which known lines are ticked by themselves (review)", () => {
  it("one per pack (colours share its price), never one flagged or unclear", async () => {
    const { autoTicked } = await import("@/lib/catalogue/supplier-quote");
    const rows = [
      { packId: "p", how: "trade" as const },
      { packId: "p", how: "trade" as const },
      { packId: "q", how: "trade" as const, unitMismatch: true },
      { packId: "r", how: "saved" as const, unclear: true },
      { packId: "s", how: "saved" as const },
      { packId: "t", how: "ai" as const },
    ];
    expect(autoTicked(rows)).toEqual([true, false, false, false, true, false]);
  });
});

describe("known means that very pack, nothing more (review)", () => {
  const named: PackRef[] = PACKS.map((k) => (k.id === "profile_jaz" ? { ...k, tradeName: "NEWTEX" } : k));
  const one = (description: string, unit: string) => matchQuoteLines([{ description, unit }], { aliases: [], packs: named })[0];
  it("a carton of several pails is never known as one pail's price", () => {
    expect(one("NEWTEX 30KG (4 PCS/CTN)", "كرتون").how).not.toBe("trade");
  });
  it("the maker's other products (NEWTEX SUPER, … FLEX, … PRIMER) are never known as this one", () => {
    for (const d of ["NEWTEX SUPER 30KG", "NEWTEX FLEX 30KG", "NEWTEX PRIMER 30KG", "NEWTEX PLUS 30KG"]) expect(one(d, "Piece").how, d).not.toBe("trade");
  });
  it("colours, base and codes are still known", () => {
    for (const d of ["NEWTEX -LN-S.WHITE- 30.0KG 30.0KG LN-S.WHITE نيوتكس", "NEWTEX OFF WHITE 30KG", "NEWTEX GREY RAL 7032 30KG", "NEWTEX BASE A 30KG"]) expect(one(d, "Piece").how, d).toBe("trade");
  });
});


/**
 * Owner (Dec 2026): «BLUE BIRD 20 YARDS 2 IN TAPE» — the brand, its length in metres and its width in cm
 * were all ignored. A brand we don't carry is offered as a new brand on that material; the AI gives
 * the pack in metric units (20 yd = 18.29 m, 2 in = 5.08 cm) with a label, and a material of a fixed
 * pack (a roll, a bar, a board) keeps its own pack size.
 */
describe("a brand we don't carry, and its pack in metric units", () => {
  const TAPE_LINE = "BLUE BIRD 20 YARDS 2 IN TAPE شطرطون 2بوصة 20 ياردة BLUE BIRD";
  it("BLUE BIRD tape → «＋ new brand BLUE BIRD» on شريط لاصق, with its metric label", () => {
    const [m] = matchQuoteLines(
      [{ description: TAPE_LINE, unit: "Piece", ai: { ref: null, confidence: null, lineRef: at("tape"), size: 18.29, sizeUnit: "m", brand: "BLUE BIRD", label: "لفة 18.3 م × 5 سم" } }],
      opts(null),
    );
    expect(m.packId).toBeNull();
    expect(m.newPack).toMatchObject({ groupId: "g_tape", line: "شريط لاصق", brandId: null, newBrand: "BLUE BIRD", productId: null, size: 18.3, label: "لفة 18.3 م × 5 سم" });
    // the tape is kept in metres now: 20 yards = our 18.3 m roll, nothing to review
    expect(m.newPack?.sizeDiffers).toBeUndefined();
  });
  it("our own brand on a fixed-size material: a new brand row with the material's size", () => {
    const one = (size: number) =>
      matchQuoteLines(
        [{ description: "JOTUN MASKING TAPE 2 IN", unit: "Piece", ai: { ref: null, confidence: null, lineRef: at("tape"), size, sizeUnit: "m", label: `لفة ${size} م × 5 سم` } }],
        opts(null),
      )[0].newPack;
    expect(one(18.29)).toMatchObject({ groupId: "g_tape", brandId: "b_jotun", size: 18.3 });
    expect(one(18.29)?.newBrand).toBeUndefined();
    // a 45.7 m roll is another length than our 18.3 m one: not offered as that roll
    expect(one(45.72)).toBeUndefined();
  });
  it("no material from the AI → nothing is offered", () => {
    const [m] = matchQuoteLines([{ description: TAPE_LINE, unit: "Piece", ai: { ref: null, confidence: null, brand: "BLUE BIRD" } }], opts(null));
    expect(m.newPack).toBeUndefined();
  });
  it("a brand name read by the AI is kept short and clean", async () => {
    const { cleanBrandName } = await import("@/lib/catalogue/supplier-quote");
    expect(cleanBrandName("  BLUE   BIRD ")).toBe("BLUE BIRD");
    expect(cleanBrandName("x")).toBeNull();
    expect(cleanBrandName("y".repeat(90))).toBeNull();
  });
});

describe("new brands: review fixes", () => {
  const JOINT: PackRef = { id: "joint", line: "شريط فواصل", brand: null, size: 90, label: "لفة 90م", unit: "roll", groupId: "g_joint", productId: "p_joint", brandId: null, freeSize: false, sizeMeasure: "m" };
  const CHAN: PackRef = { id: "c3", line: "قطاع C", brand: "كناوف Knauf", size: 3, label: "عود 3م", unit: "bar", groupId: "g_c", productId: "p_c", brandId: "b_knauf", freeSize: false, sizeMeasure: "m" };
  // a roll counted by its area (floor plastic): a length read can't be compared with it
  const NYLON: PackRef = { id: "nylon", line: "نايلون حماية أرضيات", brand: null, size: 50, label: "لفة", unit: "roll", groupId: "g_nylon", productId: "p_nylon", brandId: null, freeSize: false, sizeMeasure: null };
  const packs = [...PACKS, JOINT, CHAN, NYLON];
  const o = (doc: string | null = null, supplierName: string | null = null) => ({ aliases: [], packs, brands: [...BRANDS, { id: "b_knauf", name: "كناوف Knauf" }], documentBrand: doc, supplierName });
  const ref = (id: string) => packs.findIndex((k) => k.id === id);
  it("a fixed-size material in the same measure: offered only at its own size", () => {
    const one = (size: number) => matchQuoteLines([{ description: "BLUE BIRD JOINT TAPE", unit: "Piece", ai: { ref: null, confidence: null, lineRef: ref("joint"), size, sizeUnit: "m", brand: "BLUE BIRD" } }], o())[0].newPack;
    expect(one(18.3)).toBeUndefined();
    expect(one(90)).toMatchObject({ newBrand: "BLUE BIRD", size: 90 });
    const c = matchQuoteLines([{ description: "KNAUF C CHANNEL 4M", unit: "Piece", ai: { ref: null, confidence: null, lineRef: ref("c3"), size: 4, sizeUnit: "m" } }], o())[0];
    expect(c.newPack).toBeUndefined();
    expect(c.packId).not.toBe("c3");
  });
  it("a material counted otherwise (floor plastic by m² per roll): offered with its own size, flagged", () => {
    const [m] = matchQuoteLines([{ description: "BLUE BIRD FLOOR PLASTIC 4 X 50 M", unit: "Piece", ai: { ref: null, confidence: null, lineRef: ref("nylon"), size: 50, sizeUnit: "m", brand: "BLUE BIRD", label: "لفة 4 × 50 م" } }], o());
    expect(m.newPack).toMatchObject({ newBrand: "BLUE BIRD", size: 50, sizeDiffers: true });
  });
  it("a carton of several rolls never becomes one roll's new pack", () => {
    const [m] = matchQuoteLines([{ description: "BLUE BIRD TAPE 36 PCS/CTN", unit: "كرتون", ai: { ref: null, confidence: null, lineRef: at("tape"), brand: "BLUE BIRD" } }], o());
    expect(m.newPack).toBeUndefined();
  });
  it("never the supplier's / store's name, nor a generic word, as a new brand", () => {
    const line = { description: "C CHANNEL 0.5MM 3M", unit: "Piece", ai: { ref: null, confidence: null, lineRef: ref("c3"), size: 3, sizeUnit: "m" } };
    expect(matchQuoteLines([line], o("مؤسسة النخبة لمواد البناء"))[0].newPack?.newBrand).toBeUndefined();
    expect(matchQuoteLines([{ ...line, ai: { ...line.ai, brand: "مؤسسة النخبة" } }], o(null, "مؤسسة النخبة"))[0].newPack?.newBrand).toBeUndefined();
    expect(matchQuoteLines([{ ...line, ai: { ...line.ai, brand: "Generic" } }], o())[0].newPack?.newBrand).toBeUndefined();
  });
  it("the AI pointing at the brandless row doesn't hide the new brand", () => {
    const [m] = matchQuoteLines([{ description: "BLUE BIRD 20 YARDS 2 IN TAPE", unit: "Piece", ai: { ref: at("tape"), confidence: "high", size: 18.29, sizeUnit: "m", brand: "BLUE BIRD" } }], o());
    expect(m.how).not.toBe("ai");
    expect(m.newPack).toMatchObject({ newBrand: "BLUE BIRD" });
  });
});
