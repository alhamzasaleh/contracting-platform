import { describe, expect, it } from "vitest";
import {
  SUPPLY_EVENTS, defaultOrder, eventsFor, itemsClientView, orderMode, priceItems, supplyEvents, type ItemsSelection, type OrderTerms,
} from "@/lib/items";
import { itemsSelectionSchema } from "@/lib/items/schema";
import { eventWord, looksInstall, namesInstall, remembersCosts } from "@/lib/items";
import { switchOrderMode } from "@/lib/items/mode";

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

describe("switching the type (Munira, Dec 2026)", () => {
  const label = (e: string) => ({ signing: "دفعة مقدمة", handover: "الدفعة الأخيرة", material_supply: "عند التوريد", custom: "دفعة" })[e]!;
  const stages = [{ name: "توريد الأجهزة", payment_event: "material_supply" }, { name: "التمديد والتركيب", payment_event: null }, { name: "التسليم", payment_event: "handover" }];
  const install = {
    mode: "install" as const, warranty: 12, installWarranty: 12,
    payments: [{ label: "مقدم", percent: 50, event: "signing" as const }, { label: "بعد البرمجة", percent: 30, event: "custom" as const }, { label: "الأخيرة", percent: 20, event: "handover" as const }],
    subTerms: [{ percent: 40, event: "signing" as const }, { percent: 60, event: "stage" as const, stage: "التمديد والتركيب" }],
  };

  it("to supply only: moments moved, joined on the same moment, no warranty, his install-stage terms back to the client's; back: all as it was", () => {
    const r = switchOrderMode(install, "supply", { stages, label });
    // «بعد البرمجة» moved to the delivery and joined the last payment (one payment per moment — Sara, Dec 2026)
    expect(r.payments).toEqual([
      { label: "مقدم", percent: 50, event: "signing" },
      { label: "الأخيرة", percent: 50, event: "handover" },
    ]);
    expect(r.merged).toBe(true);
    expect(r.warranty).toBe(0);
    expect(r.subTerms).toBeNull();
    expect(r.termsReset).toBe(true);
    // and back: the installation's payments, 12 months and his terms come back, no notes left
    const back = switchOrderMode(r, "install", { stages, label });
    expect(back.payments).toEqual(install.payments);
    expect(back.warranty).toBe(12);
    expect(back.subTerms).toEqual(install.subTerms);
    expect(back.termsReset).toBe(false);
    expect(back.merged).toBe(false);
  });

  it("a moved payment alone on its moment takes the moment's name", () => {
    const r = switchOrderMode({ ...install, payments: [{ label: "مقدم", percent: 60, event: "signing" as const }, { label: "بعد البرمجة", percent: 40, event: "custom" as const }] }, "supply", { stages, label });
    expect(r.payments[1]).toEqual({ label: "الدفعة الأخيرة", percent: 40, event: "handover" });
    expect(r.merged).toBe(false);
  });

  it("a quote saved as supply only switched to supply + install takes the service's warranty, never 0", () => {
    const saved = { mode: "supply" as const, warranty: 0, installWarranty: 12, payments: supplyOrder.payments, subTerms: null };
    expect(switchOrderMode(saved, "install", { stages, label }).warranty).toBe(12);
  });

  it("his terms that fit the delivery stay", () => {
    const fit = { ...install, subTerms: [{ percent: 100, event: "signing" as const }] };
    const r = switchOrderMode(fit, "supply", { stages, label });
    expect(r.subTerms).toEqual(fit.subTerms);
    expect(r.termsReset).toBe(false);
  });

  it("the last payment of supply only reads «عند الاستلام»; supply + install keeps «عند التسليم»", () => {
    expect(eventWord("handover", true)).toBe("handoverSupply");
    expect(eventWord("handover", false)).toBe("handover");
    expect(eventWord("signing", true)).toBe("signing");
  });

  it("a supply-only quote never saves its costs as the service's supply + install prices", () => {
    expect(remembersCosts(supplyOrder, true)).toBe(false);
    expect(remembersCosts({ ...supplyOrder, mode: "install" }, true)).toBe(true);
    expect(remembersCosts(undefined, true)).toBe(true);
    expect(remembersCosts(supplyOrder, false)).toBe(false);
  });

  it("a line that reads as installation is pointed out on a supply-only quote (Sara, Dec 2026)", () => {
    expect(looksInstall({ name: "تركيب وبرمجة وتشغيل", unit: "pcs" })).toBe(true);
    expect(looksInstall({ name: "أعمال", unit: "lump" })).toBe(true);
    expect(looksInstall({ name: "Cable installation", unit: "m" })).toBe(true);
    expect(looksInstall({ name: "كيبل شبكة Cat6", unit: "m" })).toBe(false);
    expect(looksInstall({ name: "كاميرا 4 ميجا", unit: "pcs" })).toBe(false);
  });

  it("only a line NAMED installation stops issuing; delivery fees and other lump sums never (Abdulaziz, Dec 2026)", () => {
    // «رسوم توصيل» / «نقل» is ordinary on a supply quote: neither warned nor refused for its name
    expect(looksInstall({ name: "رسوم توصيل للموقع", unit: "pcs" })).toBe(false);
    expect(namesInstall({ name: "رسوم توصيل للموقع", unit: "lump" })).toBe(false);
    expect(namesInstall({ name: "نقل", unit: "lump" })).toBe(false);
    // a lump sum is pointed out on the line (it may be installation), never refused
    expect(looksInstall({ name: "رسوم توصيل للموقع", unit: "lump" })).toBe(true);
    expect(namesInstall({ name: "تركيب وبرمجة وتشغيل", unit: "lump" })).toBe(true);
    expect(namesInstall({ name: "Cable installation", unit: "m" })).toBe(true);
  });
});
