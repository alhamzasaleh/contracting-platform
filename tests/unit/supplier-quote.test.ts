import { describe, expect, it } from "vitest";
import { aliasKey, cleanQuoteDraft, matchQuoteLines, type PackRef } from "@/lib/catalogue/supplier-quote";

/** A supplier's quote: each line matched to our pack (saved name, else brand / name + size). */
const PACKS: PackRef[] = [
  { id: "j18", line: "دهان جدران داخلي", brand: "جوتن", size: 18, label: null },
  { id: "j4", line: "دهان جدران داخلي", brand: "جوتن", size: 4, label: null },
  { id: "z18", line: "دهان جدران داخلي", brand: "الجزيرة", size: 18, label: null },
  { id: "putty", line: "معجون", brand: "الجزيرة", size: 20, label: null },
];

describe("matching a quote's lines to our packs", () => {
  it("a name this supplier used before wins, whatever it says", () => {
    const [m] = matchQuoteLines([{ description: "فينو مات أبيض سطل كبير" }], { aliases: [{ alias_key: aliasKey("فينو  مات أبيض سطل كبير"), pack_id: "j18" }], packs: PACKS });
    expect(m).toMatchObject({ packId: "j18", how: "saved", choices: ["j18"] });
  });
  it("a guess needs our line's name AND its brand (+ the size); brand + size alone are only choices", () => {
    const [a, b, c, d] = matchQuoteLines(
      [{ description: "جوتن دهان جدران داخلي 18 لتر" }, { description: "جوتن برايمر مائي 18 لتر" }, { description: "دهان جدران داخلي جوتن" }, { description: "معجون الجزيرة" }],
      { aliases: [], packs: PACKS },
    );
    expect(a).toMatchObject({ packId: "j18", how: "guess" });
    // another Jotun product of the same size is never taken for our wall paint
    expect(b).toMatchObject({ packId: null, how: null, choices: ["j18"] });
    // no size on a two-size product → the owner picks
    expect(c).toMatchObject({ packId: null, how: null });
    expect(c.choices.sort()).toEqual(["j18", "j4"]);
    // a product with a single pack needs no size
    expect(d).toMatchObject({ packId: "putty", how: "guess" });
  });
  it("a moisture board is not our normal board", () => {
    const boards: PackRef[] = [{ id: "b", line: "لوح جبس عادي", brand: "كناوف", size: 1, label: null }];
    const [m] = matchQuoteLines([{ description: "كناوف لوح مقاوم للرطوبة 12.5 مم" }], { aliases: [], packs: boards });
    expect(m.packId).toBeNull();
  });
  it("a price per litre / kg / m² is never a pack price — even under a saved name", () => {
    const [a, b] = matchQuoteLines([{ description: "جوتن دهان جدران داخلي 18", unit: "لتر" }, { description: "فينو", unit: "كجم" }], { aliases: [{ alias_key: aliasKey("فينو"), pack_id: "j18" }], packs: PACKS });
    expect(a).toMatchObject({ packId: null, how: null, perMeasure: true });
    expect(b).toMatchObject({ packId: null, how: null, perMeasure: true });
  });
  it("Arabic letter forms and digits don't matter; nothing matching → nothing guessed", () => {
    const [a, b] = matchQuoteLines([{ description: "جوتن دهان جدران داخلى ١٨ لتر" }, { description: "مسامير 25 مم" }], { aliases: [], packs: PACKS });
    expect(a.packId).toBe("j18");
    expect(b).toMatchObject({ packId: null, how: null, choices: [] });
  });
  it("a long name is remembered and found again by the same key", () => {
    const long = "دهان ".repeat(100);
    expect(aliasKey(long)).toBe(aliasKey(long + ""));
    expect(aliasKey(long).length).toBeLessThanOrEqual(300);
  });
  it("a saved name pointing at a pack that's gone is ignored", () => {
    const [m] = matchQuoteLines([{ description: "x" }], { aliases: [{ alias_key: "x", pack_id: "deleted" }], packs: PACKS });
    expect(m.packId).toBeNull();
  });
});

describe("cleaning the AI's draft", () => {
  it("drops zero / absurd prices and empty lines, bad dates, and a validity before the quote date", () => {
    const d = cleanQuoteDraft({
      supplier_name: "مورد", supplier_vat: null, quote_date: "2026-11-20", valid_until: "2026-11-01", prices_include_vat: null,
      lines: [{ description: "جوتن 18", unit: "سطل", price: 175 }, { description: " ", unit: null, price: 10 }, { description: "x", unit: null, price: 0 }],
      unclear_fields: [],
    });
    expect(d.valid_until).toBeNull();
    expect(d.lines).toEqual([{ description: "جوتن 18", unit: "سطل", price: 175 }]);
  });
  it("«unclear» marks follow their line when lines before them are dropped", () => {
    const d = cleanQuoteDraft({
      supplier_name: null, supplier_vat: null, quote_date: null, valid_until: null, prices_include_vat: null,
      lines: [{ description: "عنوان", unit: null, price: 0 }, { description: "جوتن 18", unit: null, price: 180 }, { description: "جوتن 4", unit: null, price: 9 }],
      unclear_fields: ["lines[2].price", "valid_until", "lines[0].price"],
    });
    expect(d.unclear_fields).toEqual(["lines[1].price", "valid_until"]);
    expect(cleanQuoteDraft({ ...d, quote_date: "20/11/2026" }).quote_date).toBeNull();
  });
});
