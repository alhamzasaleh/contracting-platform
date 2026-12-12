import { describe, expect, it } from "vitest";
import { ceilStep, itemsApprovals, itemsClientView, isItemsView, paymentOrderOk, paymentsOk, priceItems, type ItemsSelection } from "@/lib/items";

/** The subcontractor's quote the owner sent (Lens Vision, Dec 2026): 5 lines, 5,550 before VAT. */
const LINES: ItemsSelection["lines"] = [
  { itemId: null, name: "جهاز تسجيل شبكي 8 قنوات", model: "DS-7608NXI-K1", brand: "Hikvision", unit: "pcs", qty: 1, cost: 650 },
  { itemId: null, name: "كاميرا 8 ميجا آي بي ملونة", model: "DS-2CD2087G2", brand: "Hikvision", unit: "pcs", qty: 6, cost: 575 },
  { itemId: null, name: "هارد 2 تيرا", model: "WD20PURX", brand: "WD", unit: "pcs", qty: 1, cost: 450 },
  { itemId: null, name: "كابينة جدارية 9U", model: null, brand: null, unit: "pcs", qty: 1, cost: 550 },
  { itemId: null, name: "أعمال التركيب والبرمجة", model: null, brand: null, unit: "lump", qty: 1, cost: 450 },
];
const sel = (over: Partial<ItemsSelection> = {}): ItemsSelection => ({
  kind: "items",
  serviceId: "s1",
  lines: LINES,
  marginPercent: 28,
  contingencyPercent: 0,
  roundingStep: 1,
  showModels: true,
  order: { days: 3, warrantyMonths: 12, payments: [{ label: "مقدم", percent: 60, event: "signing" }, { label: "عند التسليم", percent: 40, event: "handover" }] },
  ...over,
});

describe("pricing items", () => {
  it("a line without a cost is a problem (never sold for 0); a lump sum is one", () => {
    const zero = priceItems(sel({ lines: [{ ...LINES[0], cost: 0 }] }), { discountPercent: 0, vatPercent: 0 });
    expect(zero.problems).toContain("noCost");
    const lump = priceItems(sel({ lines: [{ ...LINES[4], qty: 2 }] }), { discountPercent: 0, vatPercent: 0 });
    expect(lump.problems).toContain("lumpQty");
  });

  it("price per unit = cost ÷ (1 − margin), rounded up; the subcontractor's 5,550 sells at 7,711", () => {
    const o = priceItems(sel(), { discountPercent: 0, vatPercent: 0 });
    expect(o.lines.map((l) => l.price)).toEqual([903, 799, 625, 764, 625]);
    expect(o.cost).toBe(5550);
    expect(o.subtotal).toBe(903 + 799 * 6 + 625 + 764 + 625);
    expect(o.subtotal).toBe(7711);
    expect(o.marginPercent).toBeGreaterThanOrEqual(28);
    expect(o.problems).toEqual([]);
  });

  it("contingency, reward and VAT on our cost go into the price; VAT on the client when registered", () => {
    const o = priceItems(sel({ contingencyPercent: 5 }), { discountPercent: 0, vatPercent: 15, commissionPercent: 2, costVatPercent: 15 });
    // 650 × 1.15 × 1.05 ÷ 0.70 = 1121.25 → 1122
    expect(o.lines[0]).toMatchObject({ unitCost: 747.5, price: 1122 });
    expect(o.cost).toBe(6382.5);
    expect(o.vat).toBe(Math.round(o.net * 0.15 * 100) / 100);
    expect(o.commission.amount).toBe(Math.round(o.net * 0.02 * 100) / 100);
    // achieved margin counts the contingency and the reward as costs
    expect(o.marginPercent).toBeCloseTo(((o.net - o.costWithContingency - o.commission.amount) / o.net) * 100, 1);
  });

  it("a discount lowers the net and asks the owner; a low margin too", () => {
    const o = priceItems(sel(), { discountPercent: 10, vatPercent: 0 });
    expect(o.discount).toBe(771.1);
    expect(o.net).toBe(6939.9);
    expect(itemsApprovals(o, 20)).toEqual(["quote_discount"]);
    const low = priceItems(sel({ marginPercent: 10 }), { discountPercent: 0, vatPercent: 0 });
    expect(itemsApprovals(low, 20)).toEqual(["quote_margin"]);
  });

  it("problems: no lines, a bad line, margin + reward ≥ 90 %, payments not totalling 100 %", () => {
    expect(priceItems(sel({ lines: [] }), { discountPercent: 0, vatPercent: 0 }).problems).toContain("noLines");
    expect(priceItems(sel({ lines: [{ ...LINES[0], qty: 0 }] }), { discountPercent: 0, vatPercent: 0 }).problems).toContain("badLine");
    expect(priceItems(sel({ marginPercent: 85 }), { discountPercent: 0, vatPercent: 0, commissionPercent: 5 }).problems).toContain("margin");
    expect(priceItems(sel({ order: { days: 3, warrantyMonths: 12, payments: [{ label: "x", percent: 90, event: "signing" }] } }), { discountPercent: 0, vatPercent: 0 }).problems).toContain("payments");
    expect(priceItems(sel({ order: { days: 0, warrantyMonths: 12, payments: [{ label: "x", percent: 100, event: "signing" }] } }), { discountPercent: 0, vatPercent: 0 }).problems).toContain("terms");
  });

  it("rounding step", () => {
    expect(ceilStep(902.78, 1)).toBe(903);
    expect(ceilStep(903, 1)).toBe(903);
    expect(ceilStep(902.01, 5)).toBe(905);
    expect(ceilStep(10.004, 0.01)).toBe(10.01);
  });

  it("payments total 100 %, 1–12 rows, a label each", () => {
    expect(paymentsOk([{ label: "كامل", percent: 100, event: "signing" }])).toBe(true);
    expect(paymentsOk([{ label: "", percent: 100, event: "signing" }])).toBe(false);
    expect(paymentsOk([])).toBe(false);
    // in order (batch 10 review): approval → supply → handover; «أخرى» anywhere
    expect(paymentOrderOk([{ label: "أ", percent: 50, event: "handover" }, { label: "ب", percent: 50, event: "signing" }])).toBe(false);
    expect(paymentOrderOk([{ label: "أ", percent: 30, event: "signing" }, { label: "ب", percent: 20, event: "custom" }, { label: "ج", percent: 50, event: "handover" }])).toBe(true);
  });
});

describe("the client's view", () => {
  it("every item with its quantity and price; the model only when shown; never the cost", () => {
    const o = priceItems(sel(), { discountPercent: 0, vatPercent: 0 });
    const v = itemsClientView(sel(), o, { name: "كاميرات وأنظمة أمنية", nameEn: "CCTV" });
    expect(v.items[1]).toEqual({ name: "كاميرا 8 ميجا آي بي ملونة", model: "DS-2CD2087G2", brand: "Hikvision", unit: "pcs", qty: 6, price: 799, total: 4794 });
    expect(JSON.stringify(v)).not.toMatch(/cost|575/);
    expect(isItemsView(v)).toBe(true);
    const hidden = itemsClientView(sel({ showModels: false }), o, { name: "x", nameEn: null });
    expect(hidden.items[1].model).toBeNull();
    expect(hidden.items[1].brand).toBeNull();
    expect(v.order.payments).toHaveLength(2);
  });
});
