import type { LinePack, ProductLine } from "@/lib/catalogue/product-lines";
import { pickPrice } from "@/lib/catalogue/supplier-price";
import type { MaterialPageData, PriceHistoryRow, SupplierPageData } from "@/lib/data/supplier-prices";

/** Supplier prices for the design preview: one paint line, two brands, three suppliers. */

const SUP = [
  { id: "sp1", number: "SU-2026-001", name: "مؤسسة الدهانات الحديثة" },
  { id: "sp2", number: "SU-2026-002", name: "مستودع مواد البناء" },
  { id: "sp3", number: "SU-2026-003", name: "شركة الألوان المتحدة" },
];
const name = (id: string | null) => SUP.find((s) => s.id === id)?.name ?? null;

const price = (supplier_id: string | null, gross: number, since: string, source_kind: "manual" | "invoice" | "supplier_quote" = "manual", valid_until: string | null = null) => ({
  valid_until,
  supplier_id,
  supplier_name: name(supplier_id),
  unit_price: gross,
  price_net: Math.round((gross / 1.15) * 100) / 100,
  vat_included: true,
  source_kind,
  since,
});

function pack(id: string, size: number, label: string, prices: ReturnType<typeof price>[], preferred: string | null): LinePack {
  const pick = pickPrice(
    prices.map((p) => ({ supplierId: p.supplier_id, supplierName: p.supplier_name, gross: p.unit_price, net: p.price_net, since: p.since })),
    preferred,
    false,
  );
  return { id, size, label, prices: [...prices].sort((a, b) => a.unit_price - b.unit_price), best: pick.price, pick, preferred_supplier_id: preferred };
}

const LINE: ProductLine = {
  id: "g-wall",
  role: "wall_finish",
  name: "دهان جدران داخلي مطفي",
  category: "finish_paint",
  unit: "L",
  coverage_per_unit: 8,
  length_m: null,
  contents_per_pack: null,
  area_m2: null,
  colour_specific: true,
  waste_percent: 5,
  brands: [
    {
      id: "p-jotun",
      brand_id: "b-jotun",
      brand: "جوتن Jotun",
      name: "فينوماستيك مطفي",
      coverage_per_unit: null,
      trade_name: "Fenomastic",
      is_active: true,
      packs: [
        pack("k-j18", 18, "18 لتر", [price("sp1", 185, "2026-11-20", "invoice"), price("sp2", 176, "2026-11-12", "supplier_quote", "2026-11-26"), price("sp3", 181, "2026-10-30")], "sp1"),
        pack("k-j4", 4, "4 لتر", [price("sp1", 48, "2026-11-20")], null),
      ],
    },
    {
      id: "p-jazeera",
      brand_id: "b-jazeera",
      brand: "الجزيرة Al-Jazeera",
      name: "دهان جدران مطفي",
      coverage_per_unit: 7,
      is_active: true,
      packs: [pack("k-z18", 18, "18 لتر", [price("sp2", 165, "2026-11-12"), price(null, 170, "2026-09-01")], null)],
    },
    // a brand hidden by mistake: «إظهار» brings it back (owner, Dec 2026)
    {
      id: "p-national",
      brand_id: "b-national",
      brand: "الوطنية National",
      name: "دهان جدران مطفي",
      coverage_per_unit: null,
      is_active: false,
      packs: [pack("k-n18", 18, "18 لتر", [], null)],
    },
  ],
};

const hist = (id: string, pack_id: string, supplier_id: string | null, gross: number, since: string, source: PriceHistoryRow["source"] = "manual", purchase: string | null = null): PriceHistoryRow => ({
  id,
  pack_id,
  supplier_id,
  supplier: name(supplier_id),
  gross,
  net: Math.round((gross / 1.15) * 100) / 100,
  vat_included: true,
  since,
  source,
  purchase,
  note: null,
  created_at: `${since}T10:00:00Z`,
});

const NO_OPTION = { gauge_mm: null, width_mm: null, thickness_mm: null };

export const SAMPLE_PRICE_HISTORY: PriceHistoryRow[] = [
  hist("h1", "k-j18", "sp1", 185, "2026-11-20", "invoice", "PO-2026-014"),
  { ...hist("h2", "k-j18", "sp2", 176, "2026-11-12", "supplier_quote"), valid_until: "2026-11-26" },
  hist("h3", "k-j18", "sp3", 181, "2026-10-30"),
  hist("h4", "k-j18", "sp1", 180, "2026-09-15"),
  hist("h5", "k-j18", "sp2", 172, "2026-08-01"),
  hist("h6", "k-j18", "sp1", 175, "2026-06-10"),
  hist("h7", "k-j4", "sp1", 48, "2026-11-20"),
  hist("h8", "k-z18", "sp2", 165, "2026-11-12"),
  hist("h9", "k-z18", null, 170, "2026-09-01"),
];

export const SAMPLE_MATERIAL_PAGE: MaterialPageData = {
  line: { ...LINE, number: "MT-2026-004", board_type: null, sheet_size: null },
  history: SAMPLE_PRICE_HISTORY,
  suppliers: SUP,
  canManage: true,
  canDelete: true,
  canSeeCosts: true,
};

/** a board line: its specs show as chips */
export const SAMPLE_BOARD_PAGE: MaterialPageData = {
  line: {
    id: "g-board-m",
    role: "board_moisture",
    name: "لوح جبس مقاوم للرطوبة",
    category: "gypsum_board",
    unit: "sheet",
    coverage_per_unit: null,
    length_m: null,
    contents_per_pack: null,
    area_m2: 2.88,
    colour_specific: false,
    waste_percent: 5,
    brands: [
      {
        id: "p-knauf-m",
        brand_id: "b-knauf",
        brand: "كناوف Knauf",
        name: "لوح مقاوم للرطوبة",
        coverage_per_unit: null,
        thickness_mm: 12.5,
        is_active: true,
        packs: [pack("k-km", 1, "لوح", [price("sp2", 30, "2026-11-10"), price("sp3", 31.5, "2026-11-01")], null)],
      },
    ],
    number: "MT-2026-011",
    board_type: "moisture",
    sheet_size: "120x240",
  },
  history: [],
  suppliers: SUP,
  canManage: true,
  canDelete: false,
  canSeeCosts: true,
};

export const SAMPLE_SUPPLIER_PAGE: SupplierPageData = {
  supplier: { id: "sp1", number: "SU-2026-001", name: "مؤسسة الدهانات الحديثة", contact_name: "أبو خالد", phone: "966551112233", vat_number: "310000000000003", cr_number: "1010123456", address: "الرياض، حي العليا، شارع التخصصي", city: "الرياض", notes: null, is_active: true },
  items: [
    { pack_id: "k-j18", product_id: "p-jotun", line_number: "MT-2026-004", line: LINE.name, brand: "جوتن Jotun", size: 18, unit: "L", label: "18 لتر", gross: 185, net: 160.87, since: "2026-11-20", source: "invoice", preferred: true, cheapest: 176 },
    { pack_id: "k-j4", product_id: "p-jotun", line_number: "MT-2026-004", line: LINE.name, brand: "جوتن Jotun", size: 4, unit: "L", label: "4 لتر", gross: 48, net: 41.74, since: "2026-11-01", source: "supplier_quote", valid_until: "2026-11-15", preferred: false, cheapest: 48 },
  ],
  history: SAMPLE_PRICE_HISTORY.filter((h) => h.supplier_id === "sp1"),
  packs: [
    { pack_id: "k-j18", product_id: "p-jotun", line: LINE.name, brand: "جوتن Jotun", size: 18, unit: "L", label: "18 لتر" },
    { pack_id: "k-j4", product_id: "p-jotun", line: LINE.name, brand: "جوتن Jotun", size: 4, unit: "L", label: "4 لتر" },
    { pack_id: "k-z18", product_id: "p-jazeera", line: LINE.name, brand: "الجزيرة Al-Jazeera", size: 18, unit: "L", label: "18 لتر" },
  ],
  canManage: true,
  aliases: [{ id: "al1", alias: "فينوماستيك مطفي سطل كبير", pack_id: "k-j18" }],
  aiEnabled: false,
  purchases: { count: 4, unpaidCount: 1, unpaidTotal: 2070 },
};

/** His price quote "read" (the preview's review dialog): a saved name, a guess, one to pick, one the AI suggested. */
export const SAMPLE_SUPPLIER_QUOTE: import("@/components/catalogue/supplier-quote-import").QuoteRead = {
  path: "00000000-0000-4000-8000-000000000000/00000000-0000-4000-8000-000000000001.pdf",
  draft: {
    supplier_name: "مؤسسة الدهانات الحديثة",
    supplier_vat: "310000000000003",
    supplier_cr: "1010123456",
    supplier_address: "الرياض، حي العليا، شارع التخصصي",
    quote_date: "2026-11-25",
    valid_until: "2026-12-10",
    prices_include_vat: false,
    lines: [
      { description: "فينوماستيك مطفي سطل كبير", unit: "سطل", price: 158 },
      { description: "الجزيرة دهان جدران 18 لتر", unit: "سطل", price: 150 },
      { description: "فينوماستيك جالون", unit: "جالون", price: 42 },
      // a name of his own the AI recognised (offered, not ticked)
      { description: "جوتن فينو 4 - وحدة", unit: "وحدة", price: 41, catalogue_ref: 1, catalogue_confidence: "high" },
      // the same profile in two steel gauges: our C channel has none on file (owner, Dec 2026)
      { description: "MAIN CHANNEL 0.50MM 3.0M", unit: "PCS", price: 10.5, gauge_mm: 0.5 },
      { description: "MAIN CHANNEL 0.40MM 3.0M", unit: "PCS", price: 8.75, gauge_mm: 0.4 },
    ],
    unclear_fields: ["lines[2].price"],
  },
  matches: [
    { packId: "k-j18", how: "saved", choices: ["k-j18"] },
    { packId: "k-z18", how: "guess", choices: ["k-z18"] },
    { packId: null, how: null, choices: ["k-j18", "k-j4"] },
    { packId: "k-j4", how: "ai", choices: ["k-j4"], confidence: "high" },
    {
      packId: null,
      how: null,
      choices: [],
      specOffers: [
        { mode: "set", baseGroupId: "g-c", line: "قطاع C رئيسي", baseOption: NO_OPTION, specs: { gauge_mm: 0.5 }, brandId: null, brand: null },
        { mode: "new", baseGroupId: "g-c", line: "قطاع C رئيسي", baseOption: NO_OPTION, specs: { gauge_mm: 0.5 }, brandId: null, brand: null },
      ],
    },
    {
      packId: null,
      how: null,
      choices: [],
      specOffers: [
        { mode: "set", baseGroupId: "g-c", line: "قطاع C رئيسي", baseOption: NO_OPTION, specs: { gauge_mm: 0.4 }, brandId: null, brand: null },
        { mode: "new", baseGroupId: "g-c", line: "قطاع C رئيسي", baseOption: NO_OPTION, specs: { gauge_mm: 0.4 }, brandId: null, brand: null },
      ],
    },
  ],
};

/** A recorded purchase's invoice offering the supplier's new prices (the purchase preview). */
export const SAMPLE_INVOICE_PRICES: import("@/lib/data/supplier-prices").InvoicePricesData = {
  purchaseId: "pu-1",
  supplier: "مؤسسة الدهانات الحديثة",
  supplierNumber: "SU-2026-001",
  vatOnInvoice: true,
  date: "2026-11-20",
  rows: [
    { lineId: "l1", productId: "b-jotun", packId: "k-j18", choices: ["k-j18", "k-j4"], price: 165.22, vatIncluded: false, old: 156.52, diff: 8.7, changed: true, renew: null, description: "جوتن فينوماستيك 18 لتر", unit: "pack", packs: [{ id: "k-j18", size: 18, label: null, unit: "L", sizeUnit: "L" }, { id: "k-j4", size: 4, label: null, unit: "L", sizeUnit: "L" }], applied: false, lineNumber: "MT-2026-004" },
    { lineId: "l2", productId: "b-jotun", packId: null, choices: ["k-j18", "k-j4"], price: 40, vatIncluded: false, old: null, diff: null, changed: true, renew: null, description: "جوتن فينوماستيك", unit: "pack", packs: [{ id: "k-j18", size: 18, label: null, unit: "L", sizeUnit: "L" }, { id: "k-j4", size: 4, label: null, unit: "L", sizeUnit: "L" }], applied: false, lineNumber: "MT-2026-004" },
    { lineId: "l3", productId: "b-zz", packId: "k-z18", choices: ["k-z18"], price: 143.48, vatIncluded: false, old: 143.48, diff: 0, changed: false, renew: null, description: "دهان الجزيرة 18 لتر", unit: "pack", packs: [{ id: "k-z18", size: 18, label: null, unit: "L", sizeUnit: "L" }], applied: false, lineNumber: "MT-2026-004" },
  ],
};

/** A project's purchase list against today's supplier prices (quote page + new purchase). */
export const SAMPLE_SUPPLIER_COMPARISON: import("@/lib/catalogue/price-analysis").SupplierComparison = {
  items: [
    { key: "wall", label: "دهان جدران — Jotun (بيج)", preferred: { supplier: "مؤسسة الدهانات الحديثة", number: "SU-2026-001", price: 185 }, cheapest: { supplier: "مستودع مواد البناء", price: 176 }, saving: 36 },
    { key: "board", label: "لوح جبس عادي — Knauf", preferred: null, cheapest: { supplier: "مستودع مواد البناء", price: 22 }, saving: 0 },
    { key: "putty", label: "معجون · الجزيرة", preferred: { supplier: "شركة الألوان المتحدة", price: 45 }, cheapest: { supplier: "شركة الألوان المتحدة", price: 45 }, saving: 0 },
  ],
  splitSaving: 36,
  suppliers: ["مستودع مواد البناء", "شركة الألوان المتحدة"],
  uncompared: 1,
};

/** The suppliers list's quote reading (owner, Dec 2026): a dealer of one brand not on file yet — prices from each line's total, a new pack size. */
export const SAMPLE_QUOTE_PACKS: import("@/components/catalogue/supplier-quote-import").QuotePack[] = [
  { pack_id: "k-prof-j", line: "بروفايل / تكسير خارجي", brand: "جوتن Jotun", size: 30, unit: "L", label: null },
  { pack_id: "k-prof-z", line: "بروفايل / تكسير خارجي", brand: "الجزيرة Al-Jazeera", size: 30, unit: "kg", label: null, trade_name: "NEWTEX" },
  { pack_id: "k-xp-z", line: "أساس خارجي", brand: "الجزيرة Al-Jazeera", size: 18, unit: "L", label: null, trade_name: null },
  { pack_id: "k-tape", line: "شريط لاصق", brand: null, size: 18.3, unit: "roll", label: "لفة 18.3 م" },
];
export const SAMPLE_NEW_SUPPLIER_QUOTE: import("@/components/catalogue/supplier-quote-import").QuoteRead = {
  path: "00000000-0000-4000-8000-000000000000/00000000-0000-4000-8000-000000000002.pdf",
  supplier: null,
  draft: {
    supplier_name: "مؤسسة ألوان الخليج التجارية",
    supplier_vat: "310000000000013",
    supplier_cr: "7001234567",
    supplier_address: "الرياض، حي السلي، طريق الخرج",
    supplier_city: "الرياض",
    document_brand: "دهانات الجزيرة",
    quote_date: "2026-11-30",
    valid_until: null,
    prices_include_vat: false,
    lines: [
      { description: "NEWTEX -LN-S.WHITE- 30.0KG نيوتكس", unit: "Piece", price: 113, quantity: 40, discount: 624.4, net_total: 3895.6, vat_amount: 584.34, total: 4479.94, pack_size: 30, pack_unit: "KG", catalogue_ref: 1, catalogue_confidence: "high" },
      { description: "MAX PRIMER -WHITE BASE- 16.20L ماكس برايمر", product_name: "MAX PRIMER", unit: "Piece", price: 126, quantity: 2, discount: 25.2, net_total: 226.8, vat_amount: 34.02, total: 260.82, pack_size: 16.2, pack_unit: "L", catalogue_ref: null, line_ref: 2 },
      { description: "BLUE BIRD 20 YARDS 2 IN TAPE شطرطون", unit: "Piece", price: 2.5, quantity: 24, discount: 0, net_total: 60, vat_amount: 9, total: 69 },
      // another colour of the same pail: known too, not ticked twice (the colour has no price)
      { description: "NEWTEX -LN-OFF WHITE- 30.0KG نيوتكس", unit: "Piece", price: 113, quantity: 10, discount: 156.1, net_total: 973.9, vat_amount: 146.09, total: 1119.99, pack_size: 30, pack_unit: "KG" },
      // kg on the quote, litres on file: linked by the AI, flagged, never ticked by itself
      { description: "EXT PRIMER 18KG", unit: "Piece", price: 120, quantity: 1, total: 138, vat_amount: 18, net_total: 120, pack_size: 18, pack_unit: "KG", catalogue_ref: 2, catalogue_confidence: "high" },
    ],
    unclear_fields: [],
  },
  matches: [
    // a 30 kg pail on a profile kept in litres: linked, flagged for the owner to check
    // the maker's name + a size we stock: known, ticked by itself, whatever the colour (owner, Dec 2026)
    { packId: "k-prof-z", how: "trade", choices: ["k-prof-z", "k-prof-j"] },
    { packId: null, how: null, choices: ["k-xp-z"], newPack: { groupId: "g-xp", line: "أساس خارجي", productId: "p-xp-z", brandId: "b-z", brand: "الجزيرة Al-Jazeera", size: 16.2, unit: "L" } },
    // BLUE BIRD isn't on file: offered as a new brand on «شريط لاصق», the roll in metric units (owner, Dec 2026)
    { packId: null, how: null, choices: ["k-tape"], newPack: { groupId: "g-tape", line: "شريط لاصق", productId: null, brandId: null, brand: "BLUE BIRD", newBrand: "BLUE BIRD", size: 18.3, unit: "roll", label: "لفة 18.3 م × 5.1 سم" } },
    { packId: "k-prof-z", how: "trade", choices: ["k-prof-z", "k-prof-j"] },
    { packId: "k-xp-z", how: "ai", choices: ["k-xp-z"], confidence: "high", unitMismatch: true },
  ],
};

/** A camera subcontractor's quote uploaded in the suppliers' reader (owner, Dec 2026): service items, not materials. */
export const SAMPLE_ITEMS_SUPPLIER_QUOTE: import("@/components/catalogue/supplier-quote-import").QuoteRead = {
  path: "",
  supplier: null,
  draft: {
    supplier_name: "مؤسسة عدسة رؤيا الأمنية", supplier_vat: "312663544700003", quote_date: "2026-12-10", valid_until: null, prices_include_vat: true,
    lines: [],
    unclear_fields: [],
  },
  matches: [],
  serviceItems: {
    verdict: "items",
    services: [
      { code: "cctv-k3x1", name: "كاميرات وأنظمة أمنية", active: true, subcontractor: "عدسة رؤيا الأمنية" },
      { code: "net-a7q2", name: "شبكات وإنترنت", active: false, subcontractor: null },
    ],
  },
};
