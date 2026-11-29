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
    expect(m).toEqual({ packId: "j18", how: "saved", choices: ["j18"] });
  });
  it("brand + size → a guess; brand without a size on a two-size product → the owner picks", () => {
    const [a, b, c] = matchQuoteLines([{ description: "جوتن فينوماستيك 18 لتر" }, { description: "دهان جوتن" }, { description: "معجون الجزيرة" }], { aliases: [], packs: PACKS });
    expect(a).toMatchObject({ packId: "j18", how: "guess" });
    expect(b).toMatchObject({ packId: null, how: null });
    expect(b.choices.sort()).toEqual(["j18", "j4"]);
    // a product with a single pack needs no size
    expect(c).toMatchObject({ packId: "putty", how: "guess" });
  });
  it("Arabic letter forms and digits don't matter; nothing matching → nothing guessed", () => {
    const [a, b] = matchQuoteLines([{ description: "جوتن ١٨ لتر" }, { description: "مسامير 25 مم" }], { aliases: [], packs: PACKS });
    expect(a.packId).toBe("j18");
    expect(b).toEqual({ packId: null, how: null, choices: [] });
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
    expect(cleanQuoteDraft({ ...d, quote_date: "20/11/2026" }).quote_date).toBeNull();
  });
});
