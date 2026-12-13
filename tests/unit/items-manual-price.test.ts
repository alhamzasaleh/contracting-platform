import { describe, expect, it } from "vitest";
import { itemsApprovals, itemsClientView, priceItems, type ItemsSelection } from "@/lib/items";
import { itemsSelectionSchema } from "@/lib/items/schema";

// Owner, Dec 2026: «كيف اقدر اعدل سعر الوحده للعميل؟ لخدمه واحده» — a price typed for one line
// replaces the computed one for that line only.
const LINE = { itemId: null, name: "أعمال التركيب والبرمجة", model: null, brand: null, unit: "lump" as const, qty: 1, cost: 450, subVat: true };
const CAM = { itemId: null, name: "كاميرا 8 ميجا", model: null, brand: null, unit: "pcs" as const, qty: 6, cost: 575 };
const sel = (lines: ItemsSelection["lines"]): ItemsSelection => ({
  kind: "items", serviceId: "8f1c2b4e-1a2b-4c3d-9e8f-0a1b2c3d4e5f", lines, marginPercent: 20, contingencyPercent: 0, roundingStep: 1, showModels: false,
  order: { days: 3, warrantyMonths: 0, payments: [{ label: "مقدم", percent: 100, event: "signing" }] },
});
const opts = { discountPercent: 0, vatPercent: 0, subVatPercent: 15 };

describe("a price typed for one line", () => {
  it("the owner's screen: 450 + 15 % at 20 % sells at 647; typing 600 sells it at 600", () => {
    expect(priceItems(sel([LINE]), opts).lines[0].price).toBe(647);
    const o = priceItems(sel([{ ...LINE, price: 600 }]), opts);
    expect(o.lines[0].price).toBe(600);
    expect(o.lines[0].total).toBe(600);
    expect(o.lines[0].manual).toBe(true);
    expect(o.subtotal).toBe(600);
  });

  it("only that line changes; the others keep their computed price", () => {
    const before = priceItems(sel([LINE, CAM]), opts);
    const o = priceItems(sel([{ ...LINE, price: 600 }, CAM]), opts);
    expect(o.lines[1].price).toBe(before.lines[1].price);
    expect(o.lines[1].manual).toBeFalsy();
  });

  it("times the quantity, never rounded by the step", () => {
    const o = priceItems({ ...sel([{ ...CAM, price: 777.5 }]), roundingStep: 10 }, opts);
    expect(o.lines[0].price).toBe(777.5);
    expect(o.lines[0].total).toBe(4665);
  });

  it("each line says its own margin; below the minimum asks the owner even when the quote's is fine", () => {
    const o = priceItems(sel([{ ...LINE, price: 560 }, CAM]), opts);
    // 517.50 cost on 560 = 7.6 %
    expect(o.lines[0].marginPercent).toBeCloseTo(7.59, 1);
    expect(o.marginPercent).toBeGreaterThan(15);
    expect(itemsApprovals(o, 15)).toContain("quote_margin");
    expect(itemsApprovals(priceItems(sel([{ ...LINE, price: 700 }, CAM]), opts), 15)).not.toContain("quote_margin");
  });

  it("the client sees the typed price", () => {
    const s = sel([{ ...LINE, price: 600 }]);
    expect(itemsClientView(s, priceItems(s, opts), { name: "كاميرات", nameEn: null }).items[0].price).toBe(600);
  });

  it("the server accepts a typed price above 0 only", () => {
    expect(itemsSelectionSchema.safeParse(sel([{ ...LINE, price: 600 }])).success).toBe(true);
    expect(itemsSelectionSchema.safeParse(sel([{ ...LINE, price: 0 }])).success).toBe(false);
    expect(itemsSelectionSchema.safeParse(sel([{ ...LINE, price: null }])).success).toBe(true);
  });
});

describe("the line's margin counts the quote's discount and the partner's reward (عبدالعزيز's sheet)", () => {
  // company not registered, contractor adds 15 % on the camera; margin 28, reserve 5, step 1
  const cam = { itemId: null, name: "كاميرا", model: null, brand: null, unit: "pcs" as const, qty: 8, cost: 450, subVat: true };
  const nvr = { itemId: null, name: "مسجل", model: null, brand: null, unit: "pcs" as const, qty: 1, cost: 1200 };
  const inst = { itemId: null, name: "تركيب", model: null, brand: null, unit: "lump" as const, qty: 1, cost: 3000 };
  const s = (lines: ItemsSelection["lines"]): ItemsSelection => ({ ...sel(lines), marginPercent: 28, contingencyPercent: 5 });
  const o0 = { discountPercent: 0, vatPercent: 0, subVatPercent: 15 };

  it("#1 computed 755, quote margin 28.01 %, no approval", () => {
    const o = priceItems(s([cam, nvr, inst]), o0);
    expect(o.lines.map((l) => l.price)).toEqual([755, 1750, 4375]);
    expect(o.marginPercent).toBeCloseTo(28.01, 2);
    expect(itemsApprovals(o, 20)).not.toContain("quote_margin");
  });
  it("#2 640 → line 15.10 %, quote 22.13 %, approval", () => {
    const o = priceItems(s([{ ...cam, price: 640 }, nvr, inst]), o0);
    expect(o.subtotal).toBe(11245);
    expect(o.marginPercent).toBeCloseTo(22.13, 2);
    expect(o.lines[0].marginPercent).toBeCloseTo(15.1, 1);
    expect(itemsApprovals(o, 20)).toContain("quote_margin");
  });
  it("#3 700 → 22.38 %, no approval", () => {
    const o = priceItems(s([{ ...cam, price: 700 }, nvr, inst]), o0);
    expect(o.lines[0].marginPercent).toBeCloseTo(22.38, 1);
    expect(itemsApprovals(o, 20)).not.toContain("quote_margin");
  });
  it("#7 partner 5 % → line 10.10 %", () => {
    const o = priceItems(s([{ ...cam, price: 640 }, nvr, inst]), { ...o0, commissionPercent: 5 });
    expect(o.lines[0].price).toBe(640);
    expect(o.lines[1].price).toBe(1881);
    expect(o.lines[0].marginPercent).toBeCloseTo(10.1, 1);
  });
  it("#8 discount 5 % → line 10.63 %", () => {
    const o = priceItems(s([{ ...cam, price: 640 }, nvr, inst]), { ...o0, discountPercent: 5 });
    expect(o.lines[0].marginPercent).toBeCloseTo(10.63, 1);
    expect(itemsApprovals(o, 20)).toEqual(expect.arrayContaining(["quote_margin", "quote_discount"]));
  });
  it("#10 below cost is allowed, margin negative", () => {
    expect(priceItems(s([{ ...cam, price: 500 }, nvr, inst]), o0).lines[0].marginPercent).toBeCloseTo(-8.68, 1);
  });
});
