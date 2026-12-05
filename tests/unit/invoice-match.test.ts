import { describe, expect, it, vi } from "vitest";
import { applyInvoiceToRows, type PurchaseRow } from "@/lib/purchases";
import { checkInvoiceSuggestions, invoiceCatalogueForAi, type InvoiceProductRef, type InvoiceStockRef } from "@/lib/purchases/invoice-match";

/**
 * Reading a purchase invoice suggests our stock item / catalogue product per line (owner, Nov 2026):
 * the AI says which one, the code checks it (index, unit, brand) and the form shows it marked for
 * the owner to confirm — never linked silently. Lines like those of the supplier's quote ARTAL1498.
 */
const ITEMS: InvoiceStockRef[] = [
  { id: "s-c", name: "قطاع C 0.6 مم", unit: "bar", product_id: "p-c" },
  { id: "s-scr", name: "مسامير لوح", unit: "box", product_id: null },
  { id: "s-board", name: "لوح جبس عادي", unit: "sheet", product_id: "p-board" },
];
const PRODUCTS: InvoiceProductRef[] = [
  { id: "p-c", line: "قطاع C", brand: "مدى Mada", unit: "bar", packs: [3], specs: { gauge_mm: 0.6 } },
  { id: "p-board", line: "لوح جبس عادي 12.5", brand: "كناوف Knauf", unit: "sheet", packs: [2.88], specs: { thickness_mm: 12.5, board_type: "normal" } },
  { id: "p-moist", line: "لوح جبس مقاوم للرطوبة", brand: "كناوف Knauf", unit: "sheet", packs: [2.88], specs: { board_type: "moisture" } },
  { id: "p-paint", line: "دهان داخلي", brand: "جوتن Jotun", unit: "L", packs: [18] },
  { id: "p-paint2", line: "دهان داخلي", brand: "الجزيرة Jazeera", unit: "L", packs: [18] },
];
const line = (description: string, unit: string | null, ai: { stock_ref?: number | null; catalogue_ref?: number | null; match_confidence?: "high" | "medium" | "low" | null }) => ({ description, unit, ...ai });
const check = (l: ReturnType<typeof line>) => checkInvoiceSuggestions([l], { items: ITEMS, products: PRODUCTS })[0];

describe("checkInvoiceSuggestions", () => {
  it("«جسر 06» in «وحدة» → our C channel stock item (one piece = one bar)", () => {
    expect(check(line("جسر 06 - c channel 06", "وحدة", { stock_ref: 0, match_confidence: "high" }))).toEqual({ item_id: "s-c", product_id: "p-c", confidence: "high" });
  });
  it("an index out of range, negative or not whole is ignored; low confidence is no suggestion", () => {
    for (const r of [99, -1, 1.5]) expect(check(line("جسر 06", "وحدة", { stock_ref: r, match_confidence: "high" }))).toBeNull();
    expect(check(line("جسر 06", "وحدة", { stock_ref: 0, match_confidence: "low" }))).toBeNull();
    expect(check(line("جسر 06", "وحدة", { stock_ref: 0, match_confidence: null }))).toBeNull();
  });
  it("another unit never links (stock counted in boxes isn't bought by the kilo)", () => {
    expect(check(line("مسامير", "كيلو", { stock_ref: 1, match_confidence: "high" }))).toBeNull();
    expect(check(line("مسامير", "كرتون", { stock_ref: 1, match_confidence: "high" }))).toBeNull();
    expect(check(line("مسامير", "صندوق", { stock_ref: 1, match_confidence: "high" }))).toMatchObject({ item_id: "s-scr" });
  });
  it("a catalogue product: its stock item when one is linked with the same unit, else a new item linked to it", () => {
    expect(check(line("لوح كناوف 12.5", "لوح", { catalogue_ref: 1, match_confidence: "medium" }))).toEqual({ item_id: "s-board", product_id: "p-board", confidence: "medium" });
    expect(check(line("لوح مقاوم رطوبة كناوف", "لوح", { catalogue_ref: 2, match_confidence: "high" }))).toEqual({ item_id: null, product_id: "p-moist", confidence: "high" });
  });
  it("a line naming another of our brands than the suggestion is refused", () => {
    expect(check(line("دهان جوتن فينوماستيك 18 لتر", "سطل", { catalogue_ref: 4, match_confidence: "high" }))).toBeNull();
    expect(check(line("دهان جوتن فينوماستيك 18 لتر", "سطل", { catalogue_ref: 3, match_confidence: "high" }))).toMatchObject({ product_id: "p-paint" });
  });
  it("a measure fits only a product sold by that measure", () => {
    expect(check(line("دهان داخلي جوتن", "لتر", { catalogue_ref: 3, match_confidence: "high" }))).toMatchObject({ product_id: "p-paint" });
    expect(check(line("لوح كناوف", "كيلو", { catalogue_ref: 1, match_confidence: "high" }))).toBeNull();
  });
  it("a line without a unit never takes a stock item's unit (1000 screws ≠ 1000 boxes)", () => {
    expect(check(line("مسامير", null, { stock_ref: 1, match_confidence: "high" }))).toBeNull();
  });
  it("a product with several stock items (two colours) picks none of them — a new item linked to the product", () => {
    const items = [...ITEMS, { id: "white", name: "فينوماستيك أبيض", unit: "سطل", product_id: "p-paint" }, { id: "beige", name: "فينوماستيك بيج", unit: "سطل", product_id: "p-paint" }];
    expect(checkInvoiceSuggestions([line("فينوماستيك جوتن", "سطل", { catalogue_ref: 3, match_confidence: "high" })], { items, products: PRODUCTS })[0]).toEqual({ item_id: null, product_id: "p-paint", confidence: "high" });
  });
  it("a stock ref that fails falls back to a valid catalogue ref", () => {
    expect(check(line("لوح كناوف 12.5", "لوح", { stock_ref: 1, catalogue_ref: 1, match_confidence: "high" }))).toMatchObject({ item_id: "s-board", product_id: "p-board" });
  });
});

describe("loadInvoiceRefs", () => {
  it("without catalogue.view no product, brand or pack is even asked for", async () => {
    vi.resetModules();
    vi.doMock("server-only", () => ({}));
    vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
    const asked: string[] = [];
    const b = (t: string) => {
      asked.push(t);
      const q: Record<string, unknown> = {};
      for (const op of ["select", "eq", "order", "limit"]) q[op] = () => q;
      q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: t === "inventory_items" ? [{ id: "s", name: "x", unit: "pcs", is_general: true, product_id: null }] : [], error: null }).then(res);
      return q;
    };
    const { loadInvoiceRefs } = await import("@/lib/data/purchases");
    const r = await loadInvoiceRefs({ from: b } as never, "org", false);
    expect(r.products).toEqual([]);
    expect(r.items).toHaveLength(1);
    expect(asked).toEqual(["inventory_items"]);
  });
});

describe("invoiceCatalogueForAi", () => {
  it("lists stock items and products by index, with units and specs — never a price", () => {
    const text = invoiceCatalogueForAi(ITEMS, PRODUCTS);
    expect(text).toContain("[S0] قطاع C 0.6 مم");
    expect(text).toContain("[P1] لوح جبس عادي 12.5 — كناوف Knauf");
    expect(text).toContain("steel gauge 0.6 mm");
    expect(text).not.toMatch(/SAR|ريال|price/i);
  });
});

describe("applyInvoiceToRows with suggestions", () => {
  let k = 0;
  const next = () => ++k;
  const blank: PurchaseRow = { key: 0, kind: "material", item: "new", newName: "", newUnit: "pcs", general: true, description: "", colour: "", quantity: "1", unit: "pcs", unit_price: "" };
  const lines = [
    { description: "جسر 06 - c channel 06", quantity: 40, unit: "وحدة", unit_price: 11 },
    { description: "لوح مقاوم رطوبة", quantity: 10, unit: "لوح", unit_price: 30 },
    { description: "شي ثاني", quantity: 1, unit: "pcs", unit_price: 5 },
  ];
  it("a suggested stock item is picked and marked; a product makes a new item linked to it; medium is flagged", () => {
    const rows = applyInvoiceToRows([blank], lines, [], ITEMS, next, [
      { item_id: "s-c", product_id: "p-c", confidence: "high" },
      { item_id: null, product_id: "p-moist", confidence: "medium" },
      null,
    ]);
    expect(rows[0]).toMatchObject({ item: "s-c", unit: "bar", ai: "high", unclear: false });
    // medium is its own mark (the ring), apart from fields the AI couldn't read
    expect(rows[1]).toMatchObject({ item: "new", product: "p-moist", ai: "medium", unclear: false });
    expect(rows[2]).toMatchObject({ item: "new", unclear: false });
    expect(rows[2].ai).toBeUndefined();
  });
  it("an exact name match wins over the AI (no mark)", () => {
    const rows = applyInvoiceToRows([blank], [{ description: "مسامير لوح", quantity: 2, unit: "box", unit_price: 35 }], [], ITEMS, next, [{ item_id: "s-c", product_id: "p-c", confidence: "high" }]);
    expect(rows[0]).toMatchObject({ item: "s-scr" });
    expect(rows[0].ai).toBeUndefined();
  });
  it("a suggestion for an item that isn't in the form is ignored", () => {
    const rows = applyInvoiceToRows([blank], [lines[0]], [], ITEMS, next, [{ item_id: "s-gone", product_id: null, confidence: "high" }]);
    expect(rows[0]).toMatchObject({ item: "new" });
    expect(rows[0].ai).toBeUndefined();
  });
  it("fills the bill-of-quantities line of the suggested stock item", () => {
    const ready: PurchaseRow = { ...blank, key: 50, item: "s-c", description: "قطاع C — مدى", quantity: "60", unit: "bar", unit_price: "11", suggested: { item: "s-c", product: "p-c" }, include: true, planned: 60, plannedPrice: "11" };
    const rows = applyInvoiceToRows([ready], [lines[0]], [], ITEMS, next, [{ item_id: "s-c", product_id: "p-c", confidence: "high" }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 50, quantity: "40", filled: true, include: true, ai: "high" });
  });
  it("a ready line filled because of the AI's pick carries its mark (0.5 vs 0.6 mm: the owner must see it)", () => {
    const r5: PurchaseRow = { ...blank, key: 60, item: "s-c", description: "قطاع C 0.5", quantity: "60", unit: "bar", unit_price: "10", suggested: { item: "s-c", product: "p-c" }, include: true, planned: 60, plannedPrice: "10" };
    const r6: PurchaseRow = { ...r5, key: 61, item: "s-c6", description: "قطاع C 0.6", suggested: { item: "s-c6", product: "p-c6" } };
    const items = [...ITEMS, { id: "s-c6", name: "قطاع C 0.6", unit: "bar", product_id: "p-c6" }];
    const rows = applyInvoiceToRows([r5, r6], [lines[0]], ["lines[0].quantity"], items, next, [{ item_id: "s-c", product_id: "p-c", confidence: "medium" }]);
    expect(rows.find((r) => r.key === 60)).toMatchObject({ quantity: "40", ai: "medium", unclear: true });
  });
  it("a ready line of the suggested product (new stock item) is filled and marked", () => {
    const ready: PurchaseRow = { ...blank, key: 80, item: "new", description: "لوح رطوبة — كناوف", quantity: "20", unit: "sheet", unit_price: "30", suggested: { item: "new", product: "p-moist" }, include: true, planned: 20, plannedPrice: "30" };
    const rows = applyInvoiceToRows([ready], [lines[1]], [], ITEMS, next, [{ item_id: null, product_id: "p-moist", confidence: "high" }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 80, quantity: "10", ai: "high" });
  });
  it("the AI named an item no ready line has → no ready line is filled by name instead", () => {
    const ready: PurchaseRow = { ...blank, key: 90, item: "s-c6", description: "جسر 06 - c channel 06", quantity: "60", unit: "bar", unit_price: "11", suggested: { item: "s-c6", product: "p-c6" }, include: true, planned: 60, plannedPrice: "11" };
    const rows = applyInvoiceToRows([ready], [lines[0]], [], ITEMS, next, [{ item_id: "s-c", product_id: "p-c", confidence: "high" }]);
    expect(rows.find((r) => r.key === 90)).toMatchObject({ quantity: "60", include: false });
    expect(rows.find((r) => r.fromInvoice)).toMatchObject({ item: "s-c", ai: "high" });
  });
  it("a ready line filled by its exact name has no AI mark", () => {
    const ready: PurchaseRow = { ...blank, key: 70, item: "s-scr", description: "مسامير لوح", quantity: "5", unit: "box", unit_price: "35", suggested: { item: "s-scr", product: "" }, include: true, planned: 5, plannedPrice: "35" };
    const rows = applyInvoiceToRows([ready], [{ description: "مسامير لوح", quantity: 2, unit: "box", unit_price: 35 }], [], ITEMS, next, [null]);
    expect(rows[0].ai).toBeUndefined();
  });
});

describe("each maker's own name (owner, Dec 2026)", () => {
  it("is shown to the AI, and a line naming another maker's product is never this one", async () => {
    const { invoiceCatalogueForAi, checkInvoiceSuggestions } = await import("@/lib/purchases/invoice-match");
    const products = [
      { id: "jaz", line: "بروفايل / تكسير خارجي", brand: "الجزيرة Al-Jazeera", tradeName: "NEWTEX", unit: "kg", packs: [30], specs: null },
      { id: "jot", line: "بروفايل / تكسير خارجي", brand: "جوتن Jotun", tradeName: "JOTASHIELD TEX", unit: "kg", packs: [30], specs: null },
    ];
    expect(invoiceCatalogueForAi([], products)).toContain("[P0] بروفايل / تكسير خارجي — الجزيرة Al-Jazeera «NEWTEX»");
    const line = { description: "NEWTEX LN WHITE 30KG", unit: "سطل" };
    const pick = (ref: number) => checkInvoiceSuggestions([{ ...line, stock_ref: null, catalogue_ref: ref, match_confidence: "high" as const }], { items: [], products });
    expect(pick(0)[0]).not.toBeNull();
    expect(pick(1)[0]).toBeNull();
  });
});

describe("each maker's own name — same brand, other product (review)", () => {
  it("a line naming one product's maker name never takes the AI's pick of another product of the same brand", async () => {
    const { checkInvoiceSuggestions } = await import("@/lib/purchases/invoice-match");
    const products = [
      { id: "shield", line: "دهان خارجي", brand: "جوتن Jotun", tradeName: "Jotashield", unit: "L", packs: [18], specs: null },
      { id: "feno", line: "دهان داخلي", brand: "جوتن Jotun", tradeName: "Fenomastic", unit: "L", packs: [18], specs: null },
    ];
    const r = checkInvoiceSuggestions([{ description: "JOTASHIELD 18L", unit: "سطل", stock_ref: null, catalogue_ref: 1, match_confidence: "high" as const }], { items: [], products });
    expect(r[0]).toBeNull();
  });
});

describe("the invoice's maker (owner, Dec 2026: «MAX PRIMER» on an Al-Jazeera invoice was linked to Jotun's primer)", () => {
  const BRANDLESS: InvoiceProductRef = { id: "p-tape", line: "شريط لاصق", brand: null, unit: "roll", packs: [18.3] };
  const run = (l: ReturnType<typeof line>, documentBrand: string | null, supplierName: string | null = null) =>
    checkInvoiceSuggestions([l], { items: ITEMS, products: [...PRODUCTS, BRANDLESS] }, { documentBrand, supplierName })[0];
  it("a line naming no brand of ours, on a maker's invoice, never takes another maker's product", () => {
    expect(run(line("MAX PRIMER -WHITE BASE- 16.20L", null, { catalogue_ref: 3, match_confidence: "high" }), "دهانات الجزيرة")).toBeNull();
    expect(run(line("MAX PRIMER -WHITE BASE- 16.20L", null, { catalogue_ref: 4, match_confidence: "high" }), "دهانات الجزيرة")).toMatchObject({ product_id: "p-paint2" });
  });
  it("a maker we don't carry on the header: none of our branded products, a brandless one still; none on the header changes nothing; a line naming its own brand wins", () => {
    expect(run(line("MAX PRIMER", null, { catalogue_ref: 3, match_confidence: "high" }), "دهانات سايبس")).toBeNull();
    expect(run(line("MAX PRIMER", null, { catalogue_ref: 3, match_confidence: "high" }), null)).toMatchObject({ product_id: "p-paint" });
    expect(run(line("جوتن دهان داخلي", null, { catalogue_ref: 3, match_confidence: "high" }), "دهانات الجزيرة")).toMatchObject({ product_id: "p-paint" });
  });
  it("a brandless product of ours stays offered under any maker's header", () => {
    expect(run(line("BLUE BIRD TAPE", null, { catalogue_ref: 5, match_confidence: "high" }), "دهانات الجزيرة")).toMatchObject({ product_id: "p-tape" });
    expect(run(line("BLUE BIRD TAPE", null, { catalogue_ref: 5, match_confidence: "high" }), "دهانات سايبس")).toMatchObject({ product_id: "p-tape" });
  });
  it("the store's own name read as the maker counts for nothing (a store called «الجزيرة» sells Jotun too)", () => {
    expect(run(line("دهان داخلي مطفي", null, { catalogue_ref: 3, match_confidence: "high" }), "مؤسسة الجزيرة للتجارة", "مؤسسة الجزيرة للتجارة")).toMatchObject({ product_id: "p-paint" });
  });
});
