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

/**
 * Owner (Dec 2026): «اصلحها» — the reader was only TOLD that another gauge / width / thickness is
 * another item; the code never checked it, so a 0.6 mm line could be linked to our 0.5 mm option.
 * Now the AI reads each line's specs and the code compares them with the row it picked.
 */
describe("specs are checked in code", () => {
  const OM: InvoiceProductRef[] = [
    { id: "om5", groupId: "g-om", line: "قطاع أوميغا", brand: "كناوف Knauf", unit: "bar", packs: [3], specs: { gauge_mm: 0.5 } },
    { id: "om6", groupId: "g-om", line: "قطاع أوميغا", brand: "كناوف Knauf", unit: "bar", packs: [3], specs: { gauge_mm: 0.6 } },
    { id: "om-plain", groupId: "g-om2", line: "أوميغا عادي", brand: null, unit: "bar", packs: [3], specs: {} },
    { id: "st75", groupId: "g-st", line: "قائم (ستد)", brand: "كناوف Knauf", unit: "bar", packs: [3], specs: { width_mm: 75, gauge_mm: 0.5 } },
    { id: "b125", groupId: "g-b", line: "لوح جبس عادي", brand: "كناوف Knauf", unit: "sheet", packs: [2.88], specs: { thickness_mm: 12.5, board_type: "normal" } },
  ];
  const IT: InvoiceStockRef[] = [{ id: "s-om5", name: "أوميغا 0.5", unit: "bar", product_id: "om5" }];
  const run = (l: Parameters<typeof checkInvoiceSuggestions>[0][number]) => checkInvoiceSuggestions([l], { items: IT, products: OM })[0];
  it("a 0.6 line the AI pointed at our 0.5 row → the 0.6 row of the same material and brand", () => {
    expect(run({ description: "Knauf omega 0.6", unit: "pcs", catalogue_ref: 0, match_confidence: "high", specs: { gauge_mm: 0.6 } })).toMatchObject({ product_id: "om6" });
  });
  it("…and through our 0.5 stock item: never that item", () => {
    expect(run({ description: "Knauf omega 0.6", unit: "bar", stock_ref: 0, match_confidence: "high", specs: { gauge_mm: 0.6 } })).toMatchObject({ product_id: "om6", item_id: null });
  });
  it("a gauge none of the rows has → no pick, marked another option (the owner picks)", () => {
    expect(run({ description: "Knauf omega 0.4", unit: "pcs", catalogue_ref: 0, match_confidence: "high", specs: { gauge_mm: 0.4 } })).toEqual({ item_id: null, product_id: null, confidence: "high", otherOption: true });
  });
  it("review: a line refused for its gauge never fills a ready line by name — its own flagged line", () => {
    let k = 100;
    const ready: PurchaseRow = { key: 1, kind: "material", item: "s-om5", newName: "", newUnit: "bar", general: true, description: "Knauf omega", colour: "", quantity: "20", unit: "bar", unit_price: "9", include: true, suggested: { item: "s-om5", product: "om5" } };
    const out = applyInvoiceToRows([ready], [{ description: "Knauf omega", quantity: 30, unit: "bar", unit_price: 12 }], [], [], () => ++k, [{ item_id: null, product_id: null, confidence: "high", otherOption: true }]);
    expect(out.find((r) => r.key === 1)).toMatchObject({ quantity: "20", include: false });
    expect(out.find((r) => r.fromInvoice)).toMatchObject({ quantity: "30", unclear: true, item: "new" });
  });
  it("the same gauge read → kept; nothing read → kept as before", () => {
    expect(run({ description: "Knauf omega 0.5", unit: "pcs", catalogue_ref: 0, match_confidence: "high", specs: { gauge_mm: 0.5 } })).toMatchObject({ product_id: "om5" });
    expect(run({ description: "Knauf omega", unit: "pcs", catalogue_ref: 0, match_confidence: "high" })).toMatchObject({ product_id: "om5" });
  });
  it("a material with no options takes any gauge (nothing to tell apart)", () => {
    expect(run({ description: "omega 0.6", unit: "pcs", catalogue_ref: 2, match_confidence: "high", specs: { gauge_mm: 0.6 } })).toMatchObject({ product_id: "om-plain" });
  });
  it("width and board thickness too", () => {
    expect(run({ description: "stud 50", unit: "pcs", catalogue_ref: 3, match_confidence: "high", specs: { width_mm: 50 } })).toMatchObject({ otherOption: true, product_id: null });
    expect(run({ description: "stud 75 0.5", unit: "pcs", catalogue_ref: 3, match_confidence: "high", specs: { width_mm: 75, gauge_mm: 0.5 } })).toMatchObject({ product_id: "st75" });
    expect(run({ description: "board 15mm", unit: "sheet", catalogue_ref: 4, match_confidence: "high", specs: { thickness_mm: 15 } })).toMatchObject({ otherOption: true, product_id: null });
  });
  it("review: a stock item whose product can't be checked (no catalogue.view, or none linked) → kept, but medium for the owner to confirm", () => {
    const line = { description: "Knauf omega 0.6", unit: "bar", stock_ref: 0, match_confidence: "high" as const, specs: { gauge_mm: 0.6 } };
    expect(checkInvoiceSuggestions([line], { items: IT, products: [] })[0]).toMatchObject({ item_id: "s-om5", confidence: "medium" });
    const free: InvoiceStockRef[] = [{ id: "s-free", name: "أوميغا", unit: "bar", product_id: null }];
    expect(checkInvoiceSuggestions([line], { items: free, products: OM })[0]).toMatchObject({ item_id: "s-free", confidence: "medium" });
    // nothing read → as before
    expect(checkInvoiceSuggestions([{ ...line, specs: null }], { items: IT, products: [] })[0]).toMatchObject({ confidence: "high" });
  });
  it("review: another brand's options say nothing about a brand with one row", () => {
    const withGyproc = [...OM, { id: "om-gy", groupId: "g-om", line: "قطاع أوميغا", brand: "جيبروك Gyproc", unit: "bar", packs: [3], specs: {} }];
    const r = checkInvoiceSuggestions([{ description: "Gyproc omega 0.6", unit: "pcs", catalogue_ref: 5, match_confidence: "high", specs: { gauge_mm: 0.6 } }], { items: IT, products: withGyproc })[0];
    expect(r).toMatchObject({ product_id: "om-gy" });
  });
  it("the wire answer carries the specs (0 = not named)", async () => {
    const { invoiceFromWire } = await import("@/lib/purchases");
    const d = invoiceFromWire({
      supplier_name: "", supplier_vat: "", supplier_cr: "", supplier_address: "", supplier_city: "", invoice_number: "", invoice_date: "",
      lines: [
        { description: "omega 0.6", quantity: 1, unit: "", unit_price: 1, amount: 1, discount: null, stock_ref: -1, catalogue_ref: -1, match_confidence: "none", gauge_mm: 0.6, width_mm: 0, thickness_mm: 0 },
        { description: "tape", quantity: 1, unit: "", unit_price: 1, amount: 1, discount: null, stock_ref: -1, catalogue_ref: -1, match_confidence: "none", gauge_mm: 0, width_mm: 0, thickness_mm: 0 },
      ],
      subtotal: null, vat: null, total: null, invoice_discount: null, document_brand: "", prices_include_vat: "unknown", payment_status: "unknown", payment_method: "none", unclear_fields: [],
    });
    expect(d.lines[0].specs).toEqual({ gauge_mm: 0.6 });
    expect(d.lines[1].specs).toBeNull();
  });
});

describe("a piece line naming its pail size (owner, Dec 2026: Al-Jazeera invoice SN26_0361_02588, «MAX PRIMER 16.20L», quantity 3, no unit)", () => {
  const items: InvoiceStockRef[] = [{ id: "s-max", name: "اساس ماكس برايمر", unit: "pack", product_id: "aj" }];
  const products: InvoiceProductRef[] = [
    { id: "jo", groupId: "g", line: "أساس خارجي", brand: "جوتن Jotun", unit: "L", packs: [18], specs: {} },
    { id: "aj", groupId: "g", line: "أساس خارجي", brand: "الجزيرة Al-Jazeera", tradeName: "MAX PRIMER", unit: "L", packs: [16.2], specs: {} },
    { id: "scr", groupId: "g2", line: "مسامير لوح", brand: null, unit: "pcs", packs: [1000], specs: {} },
  ];
  const doc = { documentBrand: "Al Jazeera Factory for Paints Company", supplierName: "مؤسسة أسطورة الألوان التجارية" };
  const desc = "ماكس برايمر 16.20L WHITE BASE MAX PRIMER -WHITE BASE- 16.20L (11007148)";
  for (const unit of ["pcs", "حبة", null]) {
    it(`unit ${JSON.stringify(unit)} → our pail stock item and its product`, () => {
      expect(checkInvoiceSuggestions([{ description: desc, unit, stock_ref: 0, catalogue_ref: 1, match_confidence: "high" }], { items, products }, doc)[0]).toEqual({ item_id: "s-max", product_id: "aj", confidence: "high", unit: "pack" });
      // the catalogue pick alone finds the product's pail item too
      expect(checkInvoiceSuggestions([{ description: desc, unit, catalogue_ref: 1, match_confidence: "high" }], { items, products }, doc)[0]).toEqual({ item_id: "s-max", product_id: "aj", confidence: "high", unit: "pack" });
    });
  }
  it("another pail size, or no size named → still refused (the owner picks)", () => {
    expect(checkInvoiceSuggestions([{ description: "MAX PRIMER 18L", unit: "pcs", stock_ref: 0, catalogue_ref: 1, match_confidence: "high" }], { items, products }, doc)[0]).toBeNull();
    expect(checkInvoiceSuggestions([{ description: "MAX PRIMER", unit: "pcs", stock_ref: 0, catalogue_ref: 1, match_confidence: "high" }], { items, products }, doc)[0]).toBeNull();
  });
  it("only paint / putty sold by measure: a carton or a box of pieces never becomes a pack", () => {
    expect(checkInvoiceSuggestions([{ description: "MAX PRIMER 16.20L 4 PCS/CTN", unit: "pcs", catalogue_ref: 1, match_confidence: "high" }], { items, products }, doc)[0]).toBeNull();
    expect(checkInvoiceSuggestions([{ description: "screws 1000", unit: "pcs", catalogue_ref: 2, match_confidence: "high" }], { items, products }, doc)[0]).toMatchObject({ product_id: "scr" });
  });
  it("the form takes the item's unit (3 pails, not 3 pieces)", () => {
    const s = checkInvoiceSuggestions([{ description: desc, unit: "pcs", stock_ref: 0, catalogue_ref: 1, match_confidence: "high" }], { items, products }, doc);
    const out = applyInvoiceToRows([], [{ description: desc, quantity: 3, unit: "pcs", unit_price: 113.4 }], [], items, () => 1, s);
    expect(out[0]).toMatchObject({ item: "s-max", unit: "pack", quantity: "3" });
  });
});

describe("review: a named pail is that pail only", () => {
  const products: InvoiceProductRef[] = [
    { id: "fen", groupId: "g", line: "دهان داخلي", brand: "جوتن Jotun", tradeName: "FENOMASTIC", unit: "L", packs: [18, 4], specs: {} },
    { id: "max", groupId: "g2", line: "أساس خارجي", brand: "الجزيرة Al-Jazeera", tradeName: "MAX PRIMER", unit: "L", packs: [3.6], specs: {} },
    { id: "put", groupId: "g3", line: "معجون", brand: null, unit: "kg", packs: [20], specs: {} },
  ];
  const run = (description: string, items: InvoiceStockRef[], refs: { stock_ref?: number; catalogue_ref?: number }) =>
    checkInvoiceSuggestions([{ description, unit: "pcs", match_confidence: "high", ...refs }], { items, products })[0];
  it("another size of the same product: never its 18 L item", () => {
    const items: InvoiceStockRef[] = [{ id: "s18", name: "فينوماستك (18)", unit: "pack", product_id: "fen" }];
    expect(run("FENOMASTIC 4L", items, { stock_ref: 0 })).toBeNull();
    expect(run("FENOMASTIC 4L", items, { catalogue_ref: 0 })).toEqual({ item_id: null, product_id: "fen", confidence: "high", unit: "pack" });
    expect(run("FENOMASTIC 18L", items, { stock_ref: 0 })).toEqual({ item_id: "s18", product_id: "fen", confidence: "high", unit: "pack" });
    // an item whose name doesn't say its size, of a product with several: not taken
    expect(run("FENOMASTIC 18L", [{ id: "sx", name: "فينوماستك", unit: "pack", product_id: "fen" }], { stock_ref: 0 })).toBeNull();
  });
  it("a carton of several pails is never one pail", () => {
    const items: InvoiceStockRef[] = [{ id: "sm", name: "ماكس", unit: "pack", product_id: "max" }];
    for (const d of ["MAX PRIMER 4X3.6L", "CTN 4*3.6L", "MAX PRIMER 3.6L x4", "MAX PRIMER 3.6L (CTN/4)", "MAX PRIMER 3.6L 4PCS", "كرتون ماكس 3.6 لتر"]) expect(run(d, items, { stock_ref: 0 }), d).toBeNull();
    expect(run("MAX PRIMER 3.6 لتر", items, { stock_ref: 0 })).toMatchObject({ item_id: "sm" });
  });
  it("only sizes written with their measure count — a code never does", () => {
    const items: InvoiceStockRef[] = [{ id: "sp", name: "معجون", unit: "pack", product_id: "put" }];
    expect(run("معجون 25 كجم كود 20", items, { stock_ref: 0 })).toBeNull();
    expect(run("PUTTY 25KG ITEM 0020", items, { stock_ref: 0 })).toBeNull();
    expect(run("PUTTY ITEM 20", items, { stock_ref: 0 })).toBeNull();
    expect(run("PUTTY 20KG", items, { stock_ref: 0 })).toMatchObject({ item_id: "sp" });
  });
  it("with a bill of quantities: the pail fills its ready line (no «outside the list»)", () => {
    const items: InvoiceStockRef[] = [{ id: "sm", name: "ماكس", unit: "pack", product_id: "max" }];
    const s = checkInvoiceSuggestions([{ description: "MAX PRIMER 3.6L", unit: "pcs", stock_ref: 0, match_confidence: "high" }], { items, products });
    const ready: PurchaseRow = { key: 1, kind: "material", item: "sm", newName: "", newUnit: "pack", general: true, description: "أساس خارجي (3.6)", colour: "", quantity: "3", unit: "pack", unit_price: "100", include: true, suggested: { item: "sm", product: "max" } };
    let k = 10;
    const out = applyInvoiceToRows([ready], [{ description: "MAX PRIMER 3.6L", quantity: 3, unit: "pcs", unit_price: 113 }], [], items, () => ++k, s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: 1, include: true, filled: true, quantity: "3" });
  });
});

describe("review: a first pail bought makes a pack item, never pieces", () => {
  it("no stock item yet: the new line is counted in packs", () => {
    const products: InvoiceProductRef[] = [{ id: "max", groupId: "g2", line: "أساس خارجي", brand: "الجزيرة Al-Jazeera", tradeName: "MAX PRIMER", unit: "L", packs: [16.2], specs: {} }];
    const s = checkInvoiceSuggestions([{ description: "MAX PRIMER 16.20L", unit: "pcs", catalogue_ref: 0, match_confidence: "high" }], { items: [], products });
    expect(s[0]).toEqual({ item_id: null, product_id: "max", confidence: "high", unit: "pack" });
    let k = 0;
    const out = applyInvoiceToRows([], [{ description: "MAX PRIMER 16.20L", quantity: 3, unit: "pcs", unit_price: 113 }], [], [], () => ++k, s);
    expect(out[0]).toMatchObject({ item: "new", unit: "pack", newUnit: "pack", product: "max", quantity: "3" });
  });
});

describe("owner, Dec 2026: invoice SN26_0361_02588 on C-2026-004 (3 × MAX PRIMER 16.2 L in the bill of quantities)", () => {
  it("the «حبة» line fills the project's ready primer line", () => {
    const products: InvoiceProductRef[] = [{ id: "aj", groupId: "g", line: "أساس خارجي", brand: "الجزيرة Al-Jazeera", tradeName: "MAX PRIMER", unit: "L", packs: [16.2], specs: {} }];
    const items: InvoiceStockRef[] = [{ id: "s-max", name: "اساس ماكس برايمر", unit: "pack", product_id: "aj" }];
    const line = { description: "ماكس برايمر 16.20L WHITE BASE MAX PRIMER -WHITE BASE- 16.20L (11007148)", quantity: 3, unit: "حبة", unit_price: 130.41 };
    const s = checkInvoiceSuggestions([{ description: line.description, unit: line.unit, stock_ref: 0, catalogue_ref: 0, match_confidence: "high" }], { items, products });
    const ready: PurchaseRow = { key: 1, kind: "material", item: "s-max", newName: "", newUnit: "pack", general: true, description: "أساس خارجي — الجزيرة Al-Jazeera (16.2)", colour: "", quantity: "3", unit: "pack", unit_price: "130.41", include: true, suggested: { item: "s-max", product: "aj" } };
    let k = 10;
    const out = applyInvoiceToRows([ready], [line], [], items, () => ++k, s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: 1, include: true, filled: true, quantity: "3", unit: "pack" });
  });
});
