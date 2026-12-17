import { describe, expect, it } from "vitest";
import { backchargeError, backchargeTargets, backchargeLeft, backchargeVat } from "@/lib/maintenance-backcharge";

// Abdulaziz's sheet, piece 4هـ-2: MR-2026-014, «مؤسسة الإتقان» declined on 13 Dec, our team fixed it for 480.00
const declined = { id: "f1", sub_id: "s1", sub_name: "مؤسسة الإتقان", status: "declined" as const };
const base = { status: "resolved", covered: true, cost: 480, forwards: [declined], backcharges: [] as { sub_id: string; amount: number; status: "pending" | "approved" | "rejected" | "cancelled" }[] };

describe("who a repair's cost can be taken off (piece 4هـ-2)", () => {
  it("the subcontractor who declined it, once the repair is done, covered and costed", () => {
    expect(backchargeTargets(base)).toEqual([{ id: "s1", name: "مؤسسة الإتقان" }]);
    expect(backchargeTargets({ ...base, status: "closed" })).toHaveLength(1);
  });
  it("nobody before the repair is done, on a request not covered or without a cost", () => {
    expect(backchargeTargets({ ...base, status: "in_progress" })).toEqual([]);
    expect(backchargeTargets({ ...base, covered: false })).toEqual([]);
    expect(backchargeTargets({ ...base, cost: null })).toEqual([]);
    expect(backchargeTargets({ ...base, cost: 0 })).toEqual([]);
  });
  it("nobody who accepted it, or who was never asked (sheet case 7)", () => {
    expect(backchargeTargets({ ...base, forwards: [{ ...declined, status: "accepted" as const }] })).toEqual([]);
    expect(backchargeTargets({ ...base, forwards: [] })).toEqual([]);
  });
  it("one live deduction per subcontractor: a waiting or approved one hides him, a refused or cancelled one doesn't", () => {
    expect(backchargeTargets({ ...base, backcharges: [{ sub_id: "s1", amount: 480, status: "pending" }] })).toEqual([]);
    expect(backchargeTargets({ ...base, backcharges: [{ sub_id: "s1", amount: 480, status: "approved" }] })).toEqual([]);
    expect(backchargeTargets({ ...base, backcharges: [{ sub_id: "s1", amount: 480, status: "rejected" }] })).toHaveLength(1);
    expect(backchargeTargets({ ...base, backcharges: [{ sub_id: "s1", amount: 480, status: "cancelled" }] })).toHaveLength(1);
  });
  it("a subcontractor who declined twice is offered once", () => {
    expect(backchargeTargets({ ...base, forwards: [declined, { ...declined, id: "f2" }] })).toHaveLength(1);
  });
});

describe("what is left to take off the repair's cost", () => {
  it("the cost less the live deductions (sheet case 6: 600 on a 480 repair is over)", () => {
    expect(backchargeLeft(base)).toBe(480);
    expect(backchargeLeft({ ...base, backcharges: [{ sub_id: "s2", amount: 300, status: "approved" }, { sub_id: "s3", amount: 100, status: "rejected" }] })).toBe(180);
    expect(backchargeLeft({ ...base, cost: null })).toBe(0);
  });
});

describe("the database's refusals as the screen names them", () => {
  it.each([
    ["more than the repair cost", "backchargeOverCost"],
    ["subcontractor address missing", "backchargeNoAddress"],
    ["tax status changed", "backchargeTaxChanged"],
    ["he did not decline it", "backchargeNotDeclined"],
    ["repair not done", "backchargeNotDone"],
    ["request not covered", "backchargeNotCovered"],
    ["already deducted", "backchargeTwice"],
    ["subcontractor not on this project", "backchargeNoAgreement"],
    ["already decided", "backchargeDecided"],
    ["a reason is required", "backchargeReason"],
    ["cost below the deduction", "backchargeCostBelow"],
    ["not allowed", "noAccess"],
    // stage B: cancelling while his tax invoice sits on its offset, or a closed VAT quarter covers it
    ["his invoice is on the offset", "backchargeOffsetInvoiced"],
    ["voucher in a closed quarter", "subPayClosedQuarter"],
    ["something else", "error"],
  ])("%s → %s", (m, key) => {
    expect(backchargeError(m)).toBe(key);
  });
});

describe("his latest forward decides (bug-hunter)", () => {
  const r = { status: "resolved", covered: true, cost: 600, backcharges: [] };
  it("declined, then sent again and repaired by him → nothing to take off", () => {
    expect(backchargeTargets({ ...r, forwards: [
      { sub_id: "s1", sub_name: "مؤسسة الإتقان", status: "declined" },
      { sub_id: "s1", sub_name: "مؤسسة الإتقان", status: "done" },
    ] })).toEqual([]);
  });
  it("repaired before, declined the latest → can be taken off", () => {
    expect(backchargeTargets({ ...r, forwards: [
      { sub_id: "s1", sub_name: "مؤسسة الإتقان", status: "withdrawn" },
      { sub_id: "s1", sub_name: "مؤسسة الإتقان", status: "declined" },
    ] })).toEqual([{ id: "s1", name: "مؤسسة الإتقان" }]);
  });
});

describe("the payment dialog on one agreement (bug-hunter #3)", () => {
  it("never offers more than we owe him over all his agreements", async () => {
    const { payDue } = await import("@/lib/subcontractors/statement");
    // 1,000 due on this project, 480 taken off him on another where nothing is due → 520
    expect(payDue(1000, 520)).toBe(520);
    expect(payDue(1000, 1500)).toBe(1000);
    expect(payDue(1000, -100)).toBe(0);
    expect(payDue(1000)).toBe(1000);
  });
});

describe("our VAT on a deduction (4هـ-3, Abdulaziz's figures)", () => {
  it.each([
    [600, 90, 690],
    [333.33, 50, 383.33],
    [1234.57, 185.19, 1419.76],
    // Munira: binary products just under the half (33.3 × 15 = 499.49999…) round as Postgres does, up
    [33.3, 5, 38.3],
    [4.1, 0.62, 4.72],
    [64.1, 9.62, 73.72],
  ])("%s → %s → %s", (net, vat, total) => {
    expect(backchargeVat(net, 15)).toEqual({ vat, total });
  });
  it("every cost from 0.01 to 2,000.00 rounds as the database's round(net × rate / 100, 2) (exact decimal half up)", () => {
    for (let c = 1; c <= 200000; c++) {
      // exact: c halalas × 15 / 100 = c × 15 halala-hundredths; half up on the third decimal
      const hundredths = c * 15;
      const vatHalalas = Math.floor(hundredths / 100) + (hundredths % 100 >= 50 ? 1 : 0);
      expect(backchargeVat(c / 100, 15).vat).toBe(vatHalalas / 100);
    }
  });
  it("what is left counts deductions before VAT: 600 charged (690 with VAT) on a 650 repair leaves 50", () => {
    expect(backchargeLeft({ status: "resolved", covered: true, cost: 650, backcharges: [{ sub_id: "a", amount: 690, net: 600, status: "approved" }] })).toBe(50);
  });
});
