import { describe, expect, it } from "vitest";
import { itemsVatRates, priceItems, type ItemsSelection } from "@/lib/items";
import { readFileSync } from "node:fs";
import { cleanItemsQuote, itemKey, matchItems, type ItemsQuoteWire } from "@/lib/items/read";
import { newCatalogueItems } from "@/lib/items/catalogue-read";

/** As the AI reads the Lens Vision quote the owner sent (Dec 2026): VAT added below the total. */
const READ: ItemsQuoteWire = {
  is_quote: true,
  supplier_name: "مؤسسة عدسة رؤيا الأمنية",
  supplier_vat: "",
  supplier_cr: "",
  payment_terms: [],
  quote_date: "2026-12-09",
  prices_include_vat: "no",
  subtotal: 5550,
  vat_amount: 832.5,
  total: 6382.5,
  lines: [
    { name: "جهاز تسجيل شبكي 8 قنوات", model: "DS-7608NXI-K1", brand: "Hikvision", unit: "pcs", qty: 1, unit_price: 650, amount: 650, unclear: false, material: false },
    { name: "كاميرا شبكية 8 ميجا ملونة", model: "DS-2CD2087G2", brand: "Hikvision", unit: "pcs", qty: 6, unit_price: 575, amount: 3450, unclear: false, material: false },
    { name: "هارد ديسك 2 تيرا للمراقبة", model: "WD20PURX", brand: "WD", unit: "pcs", qty: 1, unit_price: 450, amount: 450, unclear: false, material: false },
    { name: "كابينة جدارية 9U", model: "", brand: "", unit: "pcs", qty: 1, unit_price: 550, amount: 550, unclear: false, material: false },
    { name: "أعمال التركيب والبرمجة", model: "", brand: "", unit: "lump", qty: 1, unit_price: 450, amount: 450, unclear: false, material: false },
  ],
};

describe("reading a subcontractor's items quote", () => {
  it("keeps every line with its cost before VAT; the totals agree", () => {
    const d = cleanItemsQuote(READ)!;
    expect(d.lines.map((l) => [l.qty, l.cost])).toEqual([[1, 650], [6, 575], [1, 450], [1, 550], [1, 450]]);
    expect(d.lines[3]).toMatchObject({ model: null, brand: null });
    expect(d).toMatchObject({ supplierName: "مؤسسة عدسة رؤيا الأمنية", date: "2026-12-09", vatIncluded: false, totalsDiffer: false });
  });

  it("prices that include VAT become costs before VAT", () => {
    const d = cleanItemsQuote({ ...READ, prices_include_vat: "yes", subtotal: -1, vat_amount: -1 })!;
    expect(d.lines[0].cost).toBe(565.2174);
    expect(d.vatIncluded).toBe(true);
  });

  it("VAT added below the prices: costs stay before VAT, the quote is marked as charging VAT (owner, Dec 2026)", () => {
    const d = cleanItemsQuote(READ)!;
    expect(d.lines.map((l) => l.cost)).toEqual([650, 575, 450, 550, 450]);
    expect(d).toMatchObject({ vatIncluded: false, chargesVat: true, totalsDiffer: false });
  });

  it("prices including VAT: taken out, and he charges VAT", () => {
    expect(cleanItemsQuote({ ...READ, prices_include_vat: "yes", subtotal: -1, vat_amount: -1 })!).toMatchObject({ vatIncluded: true, chargesVat: true });
  });

  it("«unknown» lines adding up to the total are prices WITH VAT — never VAT added on top (review)", () => {
    const d = cleanItemsQuote({ ...READ, prices_include_vat: "unknown", lines: [{ ...READ.lines[4], unit_price: 6382.5, amount: 6382.5 }] })!;
    expect(d.lines[0].cost).toBe(5550);
    expect(d).toMatchObject({ vatIncluded: true, chargesVat: true, totalsDiffer: false });
  });

  it("«unknown» lines adding up to the subtotal: before VAT, he charges VAT", () => {
    const d = cleanItemsQuote({ ...READ, prices_include_vat: "unknown" })!;
    expect(d.lines[0].cost).toBe(650);
    expect(d).toMatchObject({ vatIncluded: false, chargesVat: true });
  });

  it("VAT shown but the lines match neither total → no VAT assumed, the totals are flagged", () => {
    const d = cleanItemsQuote({ ...READ, prices_include_vat: "unknown", subtotal: 9000, total: 10350, vat_amount: 1350 })!;
    expect(d).toMatchObject({ vatIncluded: false, chargesVat: false, totalsDiffer: true });
  });

  it("prices with VAT come back to the halala once his VAT is added back (review)", () => {
    for (const price of [0.04, 0.11, 6382.5, 1234.56]) {
      const d = cleanItemsQuote({ ...READ, prices_include_vat: "yes", lines: [{ ...READ.lines[4], unit_price: price, amount: price }] })!;
      const o = priceItems(
        { kind: "items", serviceId: "s", lines: d.lines, marginPercent: 25, contingencyPercent: 0, roundingStep: 0, showModels: true, order: { days: 7, warrantyMonths: 6, payments: [{ label: "x", percent: 100, event: "signing" }] } },
        { discountPercent: 0, vatPercent: 0, costVatPercent: 15 },
      );
      expect(o.lines[0].costTotal).toBe(price);
    }
  });

  it("no VAT on the document → nothing charged", () => {
    const d = cleanItemsQuote({ ...READ, vat_amount: 0, total: 5550 })!;
    expect(d.lines[0].cost).toBe(650);
    expect(d.chargesVat).toBe(false);
  });

  it("fills a missing price / quantity from the amount; flags what disagrees or is missing", () => {
    const d = cleanItemsQuote({ ...READ, lines: [
      { ...READ.lines[1], unit_price: -1 },
      { ...READ.lines[0], qty: -1 },
      { ...READ.lines[2], amount: 999 },
      { ...READ.lines[3], unit_price: -1, amount: -1 },
    ] })!;
    expect(d.lines[0]).toMatchObject({ qty: 6, cost: 575, unclear: false });
    expect(d.lines[1]).toMatchObject({ qty: 1, cost: 650 });
    expect(d.lines[2].unclear).toBe(true);
    expect(d.lines[3]).toMatchObject({ cost: 0, unclear: true });
    expect(d.totalsDiffer).toBe(true);
  });

  it("not a quote → nothing", () => {
    expect(cleanItemsQuote({ ...READ, is_quote: false })).toBeNull();
  });
});

describe("matching to the service's saved items", () => {
  const items = [
    { id: "a", name: "كاميرا 8 ميجا", model: "DS-2CD2087G2", brand: "Hikvision", unit: "pcs" as const, cost: 560 },
    { id: "b", name: "أعمال التركيب والبرمجة", model: null, brand: null, unit: "lump" as const, cost: 400 },
    { id: "c", name: "هارد 2 تيرا", model: "WD20PURX", brand: null, unit: "pcs" as const, cost: 1, active: false },
  ];
  it("by model first, else by name; a stopped item never", () => {
    const d = cleanItemsQuote(READ)!;
    expect(matchItems(d.lines, items)).toEqual([null, "a", null, null, "b"]);
  });
  it("two saved items with the same model → none", () => {
    expect(matchItems([{ name: "x", model: "ds-2cd2087g2" }], [...items, { ...items[0], id: "d" }])).toEqual([null]);
  });
  it("keys fold Arabic letters and punctuation", () => {
    expect(itemKey("كابينة جدارية 9U")).toBe(itemKey("كابينه  جداريه-9u"));
  });
});

const order: ItemsSelection["order"] = { days: 7, warrantyMonths: 6, payments: [{ label: "x", percent: 100, event: "signing" }] };
const priced = (lines: ItemsSelection["lines"], rates: ReturnType<typeof itemsVatRates>) =>
  priceItems({ kind: "items", serviceId: "s", lines, marginPercent: 25, contingencyPercent: 0, roundingStep: 1, showModels: true, order }, { discountPercent: 0, vatPercent: 0, ...rates });

describe("his VAT as our cost, per line (owner, Dec 2026; munira's review)", () => {
  it("company without a VAT number: on every line when his number is on file, else on the lines his quote charged", () => {
    expect(itemsVatRates(null, true, 15)).toMatchObject({ costVatPercent: 15, subVatPercent: 0, askLines: false });
    expect(itemsVatRates(null, false, 15)).toMatchObject({ costVatPercent: 0, subVatPercent: 15, askLines: true });
    // a registered company claims it back: never our cost, still asked per line (his agreement)
    expect(itemsVatRates("300000000000003", false, 15)).toMatchObject({ costVatPercent: 0, subVatPercent: 0, askLines: true });
  });
  it("the read 5,550 quote with his VAT costs 6,382.50", () => {
    expect(priced(cleanItemsQuote(READ)!.lines, itemsVatRates(null, false, 15)).cost).toBe(6382.5);
  });
  it("a second quote without VAT keeps the first quote's VAT on its own lines", () => {
    const a = cleanItemsQuote(READ)!.lines;
    const b = cleanItemsQuote({ ...READ, vat_amount: 0, total: 5550 })!.lines;
    expect(priced([...a, ...b], itemsVatRates(null, false, 15)).cost).toBe(6382.5 + 5550);
  });
  it("his VAT on the line's total, as his invoice: 1,000 m × 1.11 + 15 % = 1,276.50", () => {
    const o = priced([{ itemId: null, name: "كيبل", model: null, brand: null, unit: "m", qty: 1000, cost: 1.11, subVat: true }], itemsVatRates(null, false, 15));
    expect(o.cost).toBe(1276.5);
  });
  it("the editor and the server take the configured rate, never the company's effective 0 % (the old bug)", () => {
    const action = readFileSync("src/app/(app)/quotations/items-actions.ts", "utf8");
    const loader = readFileSync("src/lib/data/items.ts", "utf8");
    // the quote's own subcontractor decides (owner, Dec 2026), at the configured rate
    expect(action).toMatch(/itemsVatRates\(session\.organization\.vat_number, fresh \? !!fresh\.vat : !!sub\?\.vat, n\(settings\?\.vat_percent \?\? 15\)\)/);
    expect(loader).toMatch(/vatRates: serviceVatRates\(session, service, settings\)/);
    expect(loader).toMatch(/itemsVatRates\(session\.organization\.vat_number, !!service\.subcontractor\?\.vat, n\(settings\?\.vat_percent/);
  });
});

describe("the catalogue keeps whether he adds VAT (munira, Dec 2026)", () => {
  it("«احفظ البنود» saves the line's mark", () => {
    const lines = cleanItemsQuote(READ)!.lines;
    const rows = newCatalogueItems(lines, [{ id: "i1", name: lines[0].name, model: lines[0].model, brand: null, unit: lines[0].unit, cost: 1 }]);
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.sub_vat)).toBe(true);
    expect(newCatalogueItems([{ ...lines[1], subVat: undefined }], [])[0].sub_vat).toBe(false);
    // a line of a saved item's name without a model is that item (found by name), never added again
    const saved = [{ id: "i9", name: "جهاز تسجيل 8 قنوات", model: "DS-7608", brand: null, unit: "pcs" as const, cost: 650 }];
    expect(newCatalogueItems([{ ...lines[1], name: "جهاز تسجيل 8 قنوات", model: null, unit: "pcs" }], saved)).toEqual([]);
    // lines from the catalogue aren't saved again
    expect(newCatalogueItems([{ ...lines[1], itemId: "i2" }], [])).toEqual([]);
  });
});
