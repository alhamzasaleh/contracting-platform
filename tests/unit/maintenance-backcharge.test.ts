import { describe, expect, it } from "vitest";
import { backchargeError, backchargeTargets, backchargeLeft } from "@/lib/maintenance-backcharge";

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
    ["registered subcontractor awaits the tax document", "backchargeRegistered"],
    ["he did not decline it", "backchargeNotDeclined"],
    ["repair not done", "backchargeNotDone"],
    ["request not covered", "backchargeNotCovered"],
    ["already deducted", "backchargeTwice"],
    ["subcontractor not on this project", "backchargeNoAgreement"],
    ["already decided", "backchargeDecided"],
    ["a reason is required", "backchargeReason"],
    ["cost below the deduction", "backchargeCostBelow"],
    ["not allowed", "noAccess"],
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
