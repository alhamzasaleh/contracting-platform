import { describe, expect, it } from "vitest";
import {
  cheapestOverPeriod,
  invoicePriceDate,
  invoicePriceOffers,
  priceChanges,
  priceSeries,
  priceStats,
  seasonality,
  packIsStale,
  staleLineIds,
  supplierComparison,
  type HistoryPoint,
} from "@/lib/catalogue/price-analysis";

/** Price analysis (owner, Nov 2026): one pack's prices over time, per supplier. */
const h = (supplier: string | null, gross: number, since: string, net = gross): HistoryPoint => ({ supplierId: supplier, supplier: supplier ? `مورد ${supplier}` : null, gross, net, since });

const HIST: HistoryPoint[] = [
  h("a", 170, "2026-03-01"),
  h("a", 175, "2026-06-10"),
  h("b", 172, "2026-08-01"),
  h("a", 180, "2026-09-15"),
  h("b", 176, "2026-11-12"),
  h("a", 185, "2026-11-20"),
];

describe("series and changes", () => {
  it("one line per supplier, oldest first", () => {
    const s = priceSeries(HIST, false);
    expect(s.map((x) => x.supplierId)).toEqual(["a", "b"]);
    expect(s[0].points.map((p) => [p.date, p.price])).toEqual([["2026-03-01", 170], ["2026-06-10", 175], ["2026-09-15", 180], ["2026-11-20", 185]]);
  });
  it("every rise and drop with its amount and percent, newest first", () => {
    const c = priceChanges([...HIST, h("b", 168, "2026-11-25")], false);
    expect(c[0]).toMatchObject({ supplierId: "b", date: "2026-11-25", from: 176, to: 168, diff: -8, percent: -4.55 });
    expect(c.find((x) => x.date === "2026-11-20")).toMatchObject({ supplierId: "a", from: 180, to: 185, diff: 5, percent: 2.78 });
    expect(c).toHaveLength(5);
  });
});

describe("stats over a period", () => {
  it("lowest, highest, average and whether today's price is high / fair / low", () => {
    const s = priceStats(HIST, { from: "2026-06-01", today: "2026-11-29", current: 185, vatRegistered: false });
    // a's 170 was still in force on Jun 1 → it counts (the band for «high / low» is ±3 % of the average)
    expect(s).toMatchObject({ min: 170, max: 185, count: 6 });
    expect(s.avg).toBeCloseTo(176.33, 2);
    expect(s.verdict).toBe("high");
    expect(priceStats(HIST, { from: "2026-06-01", today: "2026-11-29", current: 177, vatRegistered: false }).verdict).toBe("fair");
    expect(priceStats(HIST, { from: "2026-06-01", today: "2026-11-29", current: 160, vatRegistered: false }).verdict).toBe("low");
  });
  it("the price in force at the period's start counts (a price set before it and never changed)", () => {
    const s = priceStats([h("a", 150, "2025-01-01")], { from: "2026-06-01", today: "2026-11-29", current: 150, vatRegistered: false });
    expect(s).toMatchObject({ min: 150, max: 150, count: 1 });
  });
  it("no prices → nothing to say", () => {
    expect(priceStats([], { from: "2026-01-01", today: "2026-11-29", current: null, vatRegistered: false }).verdict).toBeNull();
  });
});

describe("who was cheapest", () => {
  it("the supplier cheapest for the most days in the period, with how many days", () => {
    const r = cheapestOverPeriod(HIST, { from: "2026-08-01", to: "2026-11-29", vatRegistered: false });
    // from Aug 1 b (172) < a (175) all the way
    expect(r[0]).toMatchObject({ supplierId: "b", days: 121 });
  });
});

describe("seasonality (only with a year of prices, and said as a reading of the past)", () => {
  it("needs at least a year", () => {
    expect(seasonality(HIST, false)).toBeNull();
  });
  it("months clearly below the yearly average", () => {
    const pts: HistoryPoint[] = [];
    for (const y of [2024, 2025]) for (let m = 1; m <= 12; m++) pts.push(h("a", m === 7 || m === 8 ? 150 : 180, `${y}-${String(m).padStart(2, "0")}-05`));
    const s = seasonality(pts, false)!;
    expect(s.cheaper).toEqual([7, 8]);
    expect(s.dearer).toEqual([]);
  });
});

describe("a purchase invoice offers the supplier's new prices (nothing changes without the owner)", () => {
  const packs = { p1: [{ id: "k18", size: 18 }, { id: "k4", size: 4 }], p2: [{ id: "only", size: 20 }] };
  const current = [{ packId: "k18", supplierId: "s1", gross: 180, net: 156.52 }, { packId: "only", supplierId: "s1", gross: 45, net: 39.13 }];
  it("one offer per line with a product: old vs new, the pack chosen when the product has one, else the size named on the line", () => {
    const offers = invoicePriceOffers(
      [
        { id: "l1", productId: "p1", description: "جوتن فينوماستيك 18 لتر", unitPrice: 160.87 },
        { id: "l2", productId: "p2", description: "معجون", unitPrice: 39.13 },
        { id: "l3", productId: null, description: "نقل", unitPrice: 50 },
        { id: "l4", productId: "p1", description: "جوتن", unitPrice: 50 },
      ],
      { supplierId: "s1", vatOnInvoice: true, packs, current },
    );
    expect(offers).toEqual([
      { lineId: "l1", productId: "p1", packId: "k18", choices: ["k18", "k4"], price: 160.87, vatIncluded: false, old: 156.52, diff: 4.35, changed: true, renew: null },
      { lineId: "l2", productId: "p2", packId: "only", choices: ["only"], price: 39.13, vatIncluded: false, old: 39.13, diff: 0, changed: false, renew: null },
      { lineId: "l4", productId: "p1", packId: null, choices: ["k18", "k4"], price: 50, vatIncluded: false, old: null, diff: null, changed: true, renew: null },
    ]);
  });
  it("a line priced per litre / kg / m² (not per pack) or at zero is not a pack price", () => {
    const o = invoicePriceOffers(
      [
        { id: "a", productId: "p2", description: "معجون", unitPrice: 2.2, unit: "kg" },
        { id: "b", productId: "p2", description: "معجون", unitPrice: 0, unit: "bag" },
        { id: "c", productId: "p2", description: "معجون", unitPrice: 44, unit: "bag" },
      ],
      { supplierId: "s1", vatOnInvoice: false, packs, current },
    );
    expect(o.map((x) => x.lineId)).toEqual(["c"]);
  });
  it("units are read through their synonyms: سطل / كيس / كرتون = a pack; حبة / pcs only for a pack of one piece", () => {
    const one = { p3: [{ id: "sheet", size: 1 }], p4: [{ id: "box1000", size: 1000 }] };
    const o = invoicePriceOffers(
      [
        { id: "a", productId: "p2", description: "معجون", unitPrice: 44, unit: "كيس" },
        { id: "b", productId: "p3", description: "لوح جبس", unitPrice: 22, unit: "pcs" },
        { id: "c", productId: "p4", description: "براغي", unitPrice: 0.04, unit: "حبه" },
        { id: "d", productId: "p2", description: "معجون", unitPrice: 2, unit: "كجم" },
      ],
      { supplierId: "s1", vatOnInvoice: false, packs: { ...packs, ...one }, current },
    );
    expect(o.map((x) => [x.lineId, x.packId])).toEqual([["a", "only"], ["b", "sheet"]]);
  });
  it("an invoice without VAT gives the price as paid", () => {
    const [o] = invoicePriceOffers([{ id: "l2", productId: "p2", description: "معجون", unitPrice: 45 }], { supplierId: "s1", vatOnInvoice: false, packs, current });
    expect(o).toMatchObject({ vatIncluded: true, old: 45, diff: 0, changed: false });
  });
});

describe("comparing suppliers for what a project has to buy", () => {
  it("cheapest vs preferred per pack, and what splitting the purchase saves", () => {
    const r = supplierComparison(
      [
        { key: "paint", packs: [{ size: 18, count: 3 }], productId: "p1" },
        { key: "putty", packs: [{ size: 20, count: 10 }], productId: "p2" },
      ],
      {
        p1: [{ size: 18, preferredId: "a", prices: [{ supplierId: "a", supplier: "أ", gross: 185, net: 185 }, { supplierId: "b", supplier: "ب", gross: 176, net: 176 }] }],
        p2: [{ size: 20, preferredId: null, prices: [{ supplierId: "b", supplier: "ب", gross: 45, net: 45 }, { supplierId: "c", supplier: "ج", gross: 42, net: 42 }] }],
      },
      false,
    );
    expect(r.items[0]).toMatchObject({ key: "paint", preferred: { supplier: "أ", price: 185 }, cheapest: { supplier: "ب", price: 176 }, saving: 27 });
    expect(r.items[1]).toMatchObject({ key: "putty", preferred: null, cheapest: { supplier: "ج", price: 42 }, saving: 0 });
    // buying the paint from ب too saves 27; the putty is already priced at the cheapest
    expect(r.splitSaving).toBe(27);
    expect(r.suppliers).toEqual(["ب", "ج"]);
    expect(r.uncompared).toBe(0);
  });
  it("a line counted in units (boards, boxes) compares through its product's single pack; one without prices is counted apart", () => {
    const r = supplierComparison(
      [
        { key: "boards", productId: "b", packs: [], qty: 100 },
        { key: "hatch", productId: null, packs: [], qty: 4 },
      ],
      { b: [{ size: 1, preferredId: "a", prices: [{ supplierId: "a", supplier: "أ", gross: 24, net: 24 }, { supplierId: "b", supplier: "ب", gross: 22, net: 22 }] }] },
      false,
    );
    expect(r.items[0]).toMatchObject({ preferred: { price: 24 }, cheapest: { price: 22 }, saving: 200 });
    expect(r.uncompared).toBe(1);
  });
});

describe("prices nobody updated (the monthly reminder's list)", () => {
  it("a line counts when one of its packs has no price newer than the limit; a pack never priced doesn't", () => {
    const lines = [
      { id: "a", brands: [{ packs: [{ prices: [{ since: "2026-08-01" }, { since: "2026-07-01" }] }] }] },
      { id: "b", brands: [{ packs: [{ prices: [{ since: "2026-11-01" }] }, { prices: [] }] }] },
      { id: "c", brands: [{ packs: [{ prices: [{ since: "2026-01-01" }, { since: "2026-11-20" }] }] }] },
    ];
    expect([...staleLineIds(lines, 90, "2026-11-29")]).toEqual(["a"]);
    expect([...staleLineIds(lines, 10, "2026-11-29")].sort()).toEqual(["a", "b"]);
  });
});

describe("the date an invoice's prices take", () => {
  it("the invoice date; never a future one (then the day it was recorded, Riyadh)", () => {
    const now = new Date("2026-11-29T10:00:00Z");
    expect(invoicePriceDate("2026-11-20", "2026-11-25T08:00:00Z", now)).toBe("2026-11-20");
    expect(invoicePriceDate("2026-12-05", "2026-11-25T22:30:00Z", now)).toBe("2026-11-26");
    expect(invoicePriceDate(null, null, now)).toBe("2026-11-29");
  });
});

describe("a supplier quote past its validity", () => {
  it("counts as an old price when it's the newest", () => {
    const lines = [{ id: "q", brands: [{ packs: [{ prices: [{ since: "2026-11-20", valid_until: "2026-11-27" }] }] }] }];
    expect([...staleLineIds(lines, 90, "2026-11-29")]).toEqual(["q"]);
    expect([...staleLineIds(lines, 90, "2026-11-27")]).toEqual([]);
  });
});

describe("the old-prices rule reads the price pricing uses", () => {
  it("an expired quote of the preferred supplier counts even when another supplier priced later", () => {
    const prices = [
      { supplier_id: "pref", since: "2026-11-01", valid_until: "2026-11-15" },
      { supplier_id: "other", since: "2026-11-25" },
    ];
    expect(packIsStale(prices, 90, "2026-11-29", { supplierId: "pref", price: 100 })).toBe(true);
    expect(packIsStale(prices, 90, "2026-11-29", { supplierId: "other", price: 90 })).toBe(false);
    // no price in use (nothing priced) → nothing to remind
    expect(packIsStale(prices, 90, "2026-11-29", null)).toBe(false);
  });
});
