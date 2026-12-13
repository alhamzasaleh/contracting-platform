import { describe, expect, it } from "vitest";
import { cleanItemsQuote, itemKey, matchItems, type ItemsQuoteWire } from "@/lib/items/read";

/** As the AI reads the Lens Vision quote the owner sent (Dec 2026): VAT added below the total. */
const READ: ItemsQuoteWire = {
  is_quote: true,
  supplier_name: "مؤسسة عدسة رؤيا الأمنية",
  quote_date: "2026-12-09",
  prices_include_vat: "no",
  subtotal: 5550,
  vat_amount: 832.5,
  total: 6382.5,
  lines: [
    { name: "جهاز تسجيل شبكي 8 قنوات", model: "DS-7608NXI-K1", brand: "Hikvision", unit: "pcs", qty: 1, unit_price: 650, amount: 650, unclear: false },
    { name: "كاميرا شبكية 8 ميجا ملونة", model: "DS-2CD2087G2", brand: "Hikvision", unit: "pcs", qty: 6, unit_price: 575, amount: 3450, unclear: false },
    { name: "هارد ديسك 2 تيرا للمراقبة", model: "WD20PURX", brand: "WD", unit: "pcs", qty: 1, unit_price: 450, amount: 450, unclear: false },
    { name: "كابينة جدارية 9U", model: "", brand: "", unit: "pcs", qty: 1, unit_price: 550, amount: 550, unclear: false },
    { name: "أعمال التركيب والبرمجة", model: "", brand: "", unit: "lump", qty: 1, unit_price: 450, amount: 450, unclear: false },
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
    expect(d.lines[0].cost).toBe(565.22);
    expect(d.vatIncluded).toBe(true);
  });

  it("keeps VAT in the cost when nobody will add it back (company not registered, subcontractor without a VAT number)", () => {
    const d = cleanItemsQuote({ ...READ, prices_include_vat: "yes", subtotal: -1, vat_amount: -1 }, 15, false)!;
    expect(d.lines[0].cost).toBe(650);
    expect(d.vatIncluded).toBe(true);
    expect(d.vatInCost).toBe(true);
  });

  it("VAT added below the total is our cost when nobody adds it back (owner, Dec 2026: 5,550 + 832.50 read as 5,550)", () => {
    const d = cleanItemsQuote(READ, 15, false)!;
    expect(d.lines.map((l) => l.cost)).toEqual([747.5, 661.25, 517.5, 632.5, 517.5]);
    expect(d.lines.reduce((s, l) => s + l.qty * l.cost, 0)).toBeCloseTo(6382.5, 2);
    expect(d).toMatchObject({ vatIncluded: false, vatInCost: true, totalsDiffer: false });
  });

  it("a registered company (or pricing adding his VAT) keeps the cost before VAT", () => {
    expect(cleanItemsQuote(READ, 15, true)!).toMatchObject({ vatInCost: false });
    expect(cleanItemsQuote(READ, 15, true)!.lines[0].cost).toBe(650);
  });

  it("no VAT on the document → nothing added", () => {
    const d = cleanItemsQuote({ ...READ, vat_amount: 0, total: 5550 }, 15, false)!;
    expect(d.lines[0].cost).toBe(650);
    expect(d.vatInCost).toBe(false);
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
