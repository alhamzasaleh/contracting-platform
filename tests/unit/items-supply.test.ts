import { describe, expect, it } from "vitest";
import {
  SUPPLY_EVENTS, defaultOrder, eventsFor, itemsClientView, orderMode, priceItems, supplyEvents, type ItemsSelection, type OrderTerms,
} from "@/lib/items";
import { itemsSelectionSchema } from "@/lib/items/schema";

/**
 * «توريد فقط» (Saleh, 17 Dec 2026: «توريد ما تكون فيه مراحل، يتم إثبات التسليم والاستلام والدفع»):
 * an items quote is either supply + install (its stages) or supply only (one delivery & receipt).
 * Figures from Abdulaziz's sheet, example (b): Cat6 by the metre.
 */
const CAT6: ItemsSelection["lines"] = [{ itemId: null, name: "كيبل شبكة Cat6", model: null, brand: null, unit: "m", qty: 305, cost: 2.35 }];
const supplyOrder: OrderTerms = {
  mode: "supply", days: 3, warrantyMonths: 0,
  payments: [{ label: "دفعة مقدمة", percent: 30, event: "signing" }, { label: "الدفعة الأخيرة", percent: 70, event: "handover" }],
};
const sel = (order: OrderTerms = supplyOrder): ItemsSelection => ({
  kind: "items", serviceId: "s1", lines: CAT6, marginPercent: 28, contingencyPercent: 0, roundingStep: 0.25, showModels: false, order,
});

describe("supply only", () => {
  it("prices like any items quote: 2.35 ÷ 0.72 → 3.50, 1,067.50 + 160.13 VAT = 1,227.63", () => {
    const o = priceItems(sel(), { discountPercent: 0, vatPercent: 15 });
    expect(o.lines[0].price).toBe(3.5);
    expect(o.subtotal).toBe(1067.5);
    expect(o.vat).toBe(160.13);
    expect(o.total).toBe(1227.63);
    expect(o.problems).toEqual([]);
  });

  it("its payments fall due on acceptance or on delivery only", () => {
    expect(SUPPLY_EVENTS).toEqual(["signing", "handover"]);
    expect(eventsFor("supply")).toEqual(["signing", "handover"]);
    expect(eventsFor("install")).toEqual(["signing", "material_supply", "handover", "custom"]);
    const onSupply = priceItems(sel({ ...supplyOrder, payments: [{ label: "دفعة", percent: 50, event: "signing" }, { label: "التوريد", percent: 50, event: "material_supply" }] }), { discountPercent: 0, vatPercent: 15 });
    expect(onSupply.problems).toContain("supplyEvents");
    const custom = priceItems(sel({ ...supplyOrder, payments: [{ label: "حسب الاتفاق", percent: 100, event: "custom" }] }), { discountPercent: 0, vatPercent: 15 });
    expect(custom.problems).toContain("supplyEvents");
    // the same payments on supply + install are fine
    const install = priceItems(sel({ ...supplyOrder, mode: "install", payments: [{ label: "دفعة", percent: 50, event: "signing" }, { label: "التوريد", percent: 50, event: "material_supply" }] }), { discountPercent: 0, vatPercent: 15 });
    expect(install.problems).toEqual([]);
  });

  it("a version without a mode is supply + install (every order before stays as it was)", () => {
    expect(orderMode({ days: 3, warrantyMonths: 12, payments: [] })).toBe("install");
    expect(orderMode(supplyOrder)).toBe("supply");
    expect(orderMode(null)).toBe("install");
    expect(supplyEvents({ days: 3, warrantyMonths: 12, payments: [{ label: "x", percent: 100, event: "custom" }] })).toBe(true);
  });

  it("the client's view keeps the mode only when supply only (older snapshots unchanged)", () => {
    const o = priceItems(sel(), { discountPercent: 0, vatPercent: 15 });
    expect(itemsClientView(sel(), o, { name: "شبكات", nameEn: null }).order.mode).toBe("supply");
    const inst = sel({ ...supplyOrder, mode: "install" });
    expect("mode" in itemsClientView(inst, priceItems(inst, { discountPercent: 0, vatPercent: 15 }), { name: "شبكات", nameEn: null }).order).toBe(false);
  });

  it("a new supply-only quote has no warranty by default (never mentioned)", () => {
    expect(defaultOrder(3, 12, "supply")).toEqual({ mode: "supply", days: 3, warrantyMonths: 0, payments: [{ label: "", percent: 100, event: "signing" }] });
    expect(defaultOrder(3, 12)).toEqual({ days: 3, warrantyMonths: 12, payments: [{ label: "", percent: 100, event: "signing" }] });
  });

  it("the editor's payload takes the mode (install | supply), nothing else", () => {
    const base = { ...sel(), serviceId: "00000000-0000-4000-8000-000000000001", order: supplyOrder };
    expect(itemsSelectionSchema.safeParse(base).success).toBe(true);
    expect(itemsSelectionSchema.safeParse({ ...base, order: { ...supplyOrder, mode: "install" } }).success).toBe(true);
    expect(itemsSelectionSchema.safeParse({ ...base, order: { ...supplyOrder, mode: "rent" } }).success).toBe(false);
    const { mode: _m, ...noMode } = supplyOrder;
    void _m;
    expect(itemsSelectionSchema.safeParse({ ...base, order: noMode }).success).toBe(true);
  });
});
