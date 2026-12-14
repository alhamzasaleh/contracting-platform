/**
 * Sara's review of the items subcontractor (Dec 2026): his agreement's value and each payment's amount
 * as the database will set them, shown while his payments are chosen; his payments' three states; the
 * advance never reads as «إنجاز 50%»; his rows kept in the stages' order.
 */
import { describe, expect, it } from "vitest";
import { dueStates, dueOfWork, sortSubTerms, subAgreementValue, subDueAmounts } from "@/lib/items/subcontractor";

const stages = [
  { name: "توريد الأجهزة", payment_event: "material_supply" },
  { name: "التمديد والتركيب", payment_event: null },
  { name: "البرمجة والتشغيل", payment_event: null },
  { name: "التسليم", payment_event: "handover" },
];

describe("his agreement's value (= private.open_items_agreement)", () => {
  it("a VAT-registered company pays a VAT-registered subcontractor his price with VAT", () => {
    expect(subAgreementValue({ cost: 5550, vatPercent: 15, subVat: true, markedCost: 0 })).toBe(6382.5);
  });
  it("…and only the marked lines' VAT when his number isn't on file", () => {
    expect(subAgreementValue({ cost: 5550, vatPercent: 15, subVat: false, markedCost: 1000 })).toBe(5700);
  });
  it("an unregistered company already has his VAT in the cost", () => {
    expect(subAgreementValue({ cost: 6382.5, vatPercent: 0, subVat: true, markedCost: 5550 })).toBe(6382.5);
  });
});

describe("each payment's amount (the last takes the rounding)", () => {
  it("50 / 40 / 10 of 6,382.50", () => {
    const terms = [
      { percent: 50, event: "signing" as const },
      { percent: 40, event: "stage" as const, stage: "توريد الأجهزة" },
      { percent: 10, event: "stage" as const, stage: "التسليم" },
    ];
    expect(subDueAmounts(6382.5, terms)).toEqual([3191.25, 2553, 638.25]);
  });
  it("rounds a half halala up as the database does (5,000.15 × 50 % = 2,500.075 → 2,500.08; the last 2,500.07)", () => {
    expect(subDueAmounts(5000.15, [{ percent: 50 }, { percent: 50 }])).toEqual([2500.08, 2500.07]);
    expect(subAgreementValue({ cost: 1000.05, vatPercent: 15, subVat: true, markedCost: 0 })).toBe(1150.06);
    // Munira's figures: 4,810.30 × 1.15 = 5,531.845 → 5,531.85; 11.10 → 12.77; 33.30 → 38.30
    expect(subAgreementValue({ cost: 4810.3, vatPercent: 15, subVat: true, markedCost: 0 })).toBe(5531.85);
    expect(subAgreementValue({ cost: 11.1, vatPercent: 15, subVat: true, markedCost: 0 })).toBe(12.77);
    expect(subAgreementValue({ cost: 33.3, vatPercent: 15, subVat: true, markedCost: 0 })).toBe(38.3);
  });
  it("thirds of 100 add up", () => {
    const t = [33.33, 33.33, 33.34].map((percent) => ({ percent, event: "signing" as const }));
    const a = subDueAmounts(100, t);
    expect(a).toEqual([33.33, 33.33, 33.34]);
    expect(a.reduce((s, x) => s + x, 0)).toBeCloseTo(100, 6);
  });
});

describe("rows follow the stages' order by themselves", () => {
  it("a stage picked out of order moves to its place, the advance first", () => {
    const sorted = sortSubTerms(
      [
        { percent: 10, event: "stage", stage: "التسليم" },
        { percent: 40, event: "stage", stage: "توريد الأجهزة" },
        { percent: 50, event: "signing" },
      ],
      stages,
    );
    expect(sorted.map((x) => (x.event === "signing" ? "signing" : x.stage))).toEqual(["signing", "توريد الأجهزة", "التسليم"]);
  });
});

describe("his payments' states", () => {
  const dues = [
    { seq: 1, amount: 3191.25, due_at: "2026-12-11T09:00:00Z" },
    { seq: 2, amount: 2553, due_at: "2026-12-12T09:00:00Z" },
    { seq: 3, amount: 638.25, due_at: null },
  ];
  it("paid oldest first: what was paid covers the first, the second is owed, the third not yet", () => {
    expect(dueStates(dues, 3191.25)).toEqual(["paid", "due", "notYet"]);
  });
  it("a part paid leaves the payment owed", () => {
    expect(dueStates(dues, 3000)).toEqual(["due", "due", "notYet"]);
  });
  it("paid ahead never marks a payment not yet due as paid", () => {
    expect(dueStates(dues, 6382.5)).toEqual(["paid", "paid", "notYet"]);
  });
});

describe("the advance never reads as «إنجاز 50%»", () => {
  it("a work line made by a payment falling due names that payment", () => {
    const dues = [
      { seq: 1, amount: 3191.25, due_at: "2026-12-11T09:00:00Z" },
      { seq: 2, amount: 2553, due_at: "2026-12-12T09:00:00Z" },
    ];
    expect(dueOfWork(dues, [{ work_date: "2026-12-12", amount: 2553 }, { work_date: "2026-12-11", amount: 3191.25 }])).toEqual([2, 1]);
  });
  it("a line no payment explains stays a work line", () => {
    expect(dueOfWork([{ seq: 1, amount: 100, due_at: null }], [{ work_date: "2026-12-11", amount: 100 }])).toEqual([null]);
  });
});
