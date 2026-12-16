import { describe, expect, it } from "vitest";
import { subStatement, subTotals, payableAfterPending } from "@/lib/subcontractors/statement";
import { voucherInQoyod } from "@/lib/subcontractors";

const ag = [
  { id: "a", contract: "C-2026-001", client: "أبو فهد", scope: "أسقف" },
  { id: "b", contract: "C-2026-002", client: "مؤسسة", scope: "قواطع" },
];

describe("subcontractor statement", () => {
  it("work and payments by date (work before a payment on the same day), running balance = earned − paid", () => {
    const s = subStatement(
      ag,
      [{ agreement_id: "a", work_date: "2026-11-01", quantity_m2: 50, percent: null, amount: 1000, note: null }, { agreement_id: "b", work_date: "2026-11-10", quantity_m2: null, percent: 50, amount: 2000, note: "نص" }],
      [{ agreement_id: "a", number: "SP-2026-001", paid_on: "2026-11-10", amount: 800, method: "transfer" }, { agreement_id: "x", number: "SP-2026-009", paid_on: "2026-11-11", amount: 9, method: "cash" }],
    );
    expect(s.rows.map((r) => [r.date, r.kind, r.balance])).toEqual([["2026-11-01", "work", 1000], ["2026-11-10", "work", 3000], ["2026-11-10", "payment", 2200]]);
    expect(s.totals).toMatchObject({ earned: 3000, paid: 800, balance: 2200 });
    // another subcontractor's payment (unknown agreement) is never in his statement
    expect(s.rows.some((r) => r.voucher === "SP-2026-009")).toBe(false);
  });

  it("totals over all his projects", () => {
    expect(subTotals([
      { basis: "per_m2", rate: 20, quantity_m2: 100, work: [{ amount: 1000 }], payments: [{ amount: 800 }] },
      { basis: "lump", rate: 5000, quantity_m2: null, work: [{ amount: 2500 }], payments: [] },
    ])).toEqual({ agreed: 7000, earned: 3500, paid: 800, vouchers: 800, received: 0, taken: 0, due: 2700, projects: 2 });
  });

  it("a cancelled voucher stays listed by its number but moves nothing: earned, paid and the balance are as without it", () => {
    const s = subStatement(
      ag,
      [{ agreement_id: "a", work_date: "2026-11-01", quantity_m2: 50, percent: null, amount: 1000, note: null }],
      [{ agreement_id: "a", number: "SP-2026-001", paid_on: "2026-11-05", amount: 600, method: "transfer" }],
      [{ agreement_id: "a", number: "SP-2026-002", paid_on: "2026-11-05", cancelled_at: "2026-11-06T09:00:00Z" }, { agreement_id: "x", number: "SP-2026-009", paid_on: "2026-11-05", cancelled_at: "2026-11-06T09:00:00Z" }],
    );
    expect(s.rows.map((r) => [r.kind, r.voucher, r.paid, r.balance])).toEqual([["work", null, 0, 1000], ["payment", "SP-2026-001", 600, 400], ["void", "SP-2026-002", 0, 400]]);
    expect(s.totals).toMatchObject({ earned: 1000, paid: 600, balance: 400 });
  });
});

describe("a voucher that may be in Qoyod can't be cancelled (the database's own rule)", () => {
  const job = (status: string, first_claimed_at: string | null = null, last_error: string | null = null) => ({ status, first_claimed_at, last_error });
  it("never sent: queued and never claimed, or stopped before reaching Qoyod (missing:)", () => {
    expect(voucherInQoyod([])).toBe(false);
    expect(voucherInQoyod([job("queued"), job("failed", "2026-11-01", "missing:vendor")])).toBe(false);
    // refused before posting: his invoice's VAT couldn't be laid on Qoyod lines (2d round 7)
    expect(voucherInQoyod([job("failed", "2026-11-01", "vat_split: 913.13 on 7000.46"), job("queued", "2026-11-01", "vat_split: 913.13 on 7000.46")])).toBe(false);
  });
  it("anything that may have reached Qoyod", () => {
    expect(voucherInQoyod([job("done", "2026-11-01")])).toBe(true);
    expect(voucherInQoyod([job("running", "2026-11-01")])).toBe(true);
    // claimed once, back in the queue after a retry: it may have posted
    expect(voucherInQoyod([job("queued", "2026-11-01", "timeout")])).toBe(true);
    expect(voucherInQoyod([job("failed", "2026-11-01", "500 server error")])).toBe(true);
  });

  // piece 4هـ-2, Abdulaziz's figures: «مؤسسة الإتقان» owed 3,000.00; a 480.00 repair taken off on 16 Dec
  it("an approved repair deduction lowers the running balance on its day (3,000.00 → 2,520.00), never counted as paid", () => {
    const s = subStatement(
      ag,
      [{ agreement_id: "a", work_date: "2026-12-07", quantity_m2: 200, percent: null, amount: 3000, note: null }],
      [],
      [],
      [{ agreement_id: "a", on: "2026-12-16", amount: 480, status: "approved" }, { agreement_id: "x", on: "2026-12-16", amount: 99, status: "approved" }],
    );
    expect(s.rows.map((r) => [r.date, r.kind, r.paid, r.taken, r.balance])).toEqual([["2026-12-07", "work", 0, 0, 3000], ["2026-12-16", "backcharge", 0, 480, 2520]]);
    expect(s.totals).toMatchObject({ earned: 3000, paid: 0, taken: 480, balance: 2520 });
  });

  it("a deduction and a voucher on the same day: the deduction first, as the voucher counted it (Munira)", () => {
    const s = subStatement(ag, [{ agreement_id: "a", work_date: "2026-12-07", quantity_m2: 200, percent: null, amount: 3000, note: null }],
      [{ agreement_id: "a", number: "SP-2026-020", paid_on: "2026-12-16", amount: 2520, method: "cash" }], [],
      [{ agreement_id: "a", on: "2026-12-16", amount: 480, status: "approved" }]);
    expect(s.rows.map((r) => [r.kind, r.balance])).toEqual([["work", 3000], ["backcharge", 2520], ["payment", 0]]);
  });

  // Munira (second round): paid in the morning, the deduction decided in the evening — the voucher printed
  // «2,000.00 left after it» (its taken_then = 0) while the statement put the deduction first (1,520.00)
  it("the same day as they happened: a voucher entered before the deduction keeps its own balance", () => {
    const work = [{ agreement_id: "a", work_date: "2026-12-07", quantity_m2: 200, percent: null, amount: 3000, note: null }];
    const pay = { agreement_id: "a", number: "SP-2026-021", paid_on: "2026-12-16", amount: 1000, method: "transfer", at: "2026-12-16T06:00:00Z" };
    const bc = { agreement_id: "a", on: "2026-12-16", amount: 480, status: "approved" as const };
    const morning = subStatement(ag, work, [pay], [], [{ ...bc, at: "2026-12-16T15:00:00Z" }]);
    expect(morning.rows.map((r) => [r.kind, r.balance])).toEqual([["work", 3000], ["payment", 2000], ["backcharge", 1520]]);
    const evening = subStatement(ag, work, [{ ...pay, at: "2026-12-16T16:00:00Z" }], [], [{ ...bc, at: "2026-12-16T15:00:00Z" }]);
    expect(evening.rows.map((r) => [r.kind, r.balance])).toEqual([["work", 3000], ["backcharge", 2520], ["payment", 1520]]);
  });

  it("two vouchers and a deduction between them on one day: the same order whatever order the rows arrive in (Munira, round 3)", () => {
    const work = [{ agreement_id: "a", work_date: "2026-12-07", quantity_m2: 200, percent: null, amount: 3000, note: null }];
    const p1 = { agreement_id: "a", number: "SP-2026-021", paid_on: "2026-12-16", amount: 1000, method: "transfer", at: "2026-12-16T06:00:00Z" };
    const p2 = { agreement_id: "a", number: "SP-2026-022", paid_on: "2026-12-16", amount: 500, method: "transfer", at: "2026-12-16T16:00:00Z" };
    const bc = { agreement_id: "a", on: "2026-12-16", amount: 480, status: "approved" as const, at: "2026-12-16T15:00:00Z" };
    // the printed vouchers: SP-021 leaves 2,000.00, SP-022 leaves 1,020.00
    const want = [["work", 3000], ["payment", 2000], ["backcharge", 1520], ["payment", 1020]];
    expect(subStatement(ag, work, [p1, p2], [], [bc]).rows.map((r) => [r.kind, r.balance])).toEqual(want);
    expect(subStatement(ag, work, [p2, p1], [], [bc]).rows.map((r) => [r.kind, r.balance])).toEqual(want);
    // two deductions around a voucher (05:00 and 15:00, the voucher at 06:00), rows in any order
    const early = { ...bc, amount: 100, at: "2026-12-16T05:00:00Z" };
    const rows = (bcs: (typeof bc)[]) => subStatement(ag, work, [p1], [], bcs).rows.map((r) => [r.kind, r.balance]);
    const two = [["work", 3000], ["backcharge", 2900], ["payment", 1900], ["backcharge", 1420]];
    expect(rows([bc, early])).toEqual(two);
    expect(rows([early, bc])).toEqual(two);
    // older data without times: the deduction first, vouchers by number
    const plain = subStatement(ag, work, [{ ...p2, at: null }, { ...p1, at: null }], [], [{ ...bc, at: null }]).rows.map((r) => r.voucher ?? r.kind);
    expect(plain).toEqual(["work", "backcharge", "SP-2026-021", "SP-2026-022"]);
  });

  it("what can be paid on one agreement once his waiting deductions are approved (Munira, round 3)", () => {
    // agreement A owes 1,000, B owes 2,000 with 480 waiting on B: paying on A stays 1,000 (his whole due after it = 2,520)
    expect(payableAfterPending(1000, 3000, 0, 480)).toBe(1000);
    // the deduction on A itself: 520
    expect(payableAfterPending(1000, 3000, 480, 480)).toBe(520);
    // his whole due is lower than A's (paid ahead on B): bounded by it
    expect(payableAfterPending(1000, 600, 0, 480)).toBe(120);
    // more than he is owed: he would owe us 180
    expect(payableAfterPending(300, 300, 480, 480)).toBe(-180);
  });

  it("cancelled after approval: listed, moves nothing — the balance goes back to 3,000.00 (sheet case 9)", () => {
    const s = subStatement(ag, [{ agreement_id: "a", work_date: "2026-12-07", quantity_m2: 200, percent: null, amount: 3000, note: null }], [], [], [{ agreement_id: "a", on: "2026-12-16", amount: 480, status: "cancelled", cancelled_on: "2026-12-18" }]);
    expect(s.rows.map((r) => [r.kind, r.taken, r.balance])).toEqual([["work", 0, 3000], ["backcharge_void", 480, 3000]]);
    expect(s.totals).toMatchObject({ taken: 0, balance: 3000 });
  });

  it("more than his balance: he owes us 180.00, and his next work of 1,200.00 leaves 1,020.00 due (sheet case 5)", () => {
    const g = { basis: "per_m2" as const, rate: 15, quantity_m2: 400, work: [{ amount: 300 }], payments: [] as { amount: number }[], backcharges: [{ amount: 480, status: "approved" }] };
    expect(subTotals([g]).due).toBe(-180);
    expect(subTotals([{ ...g, work: [{ amount: 300 }, { amount: 1200 }] }]).due).toBe(1020);
    // a waiting one moves nothing (sheet case 1: the balance stays 3,000.00 until the owner approves)
    expect(subTotals([{ ...g, work: [{ amount: 3000 }], backcharges: [{ amount: 480, status: "pending" }] }]).due).toBe(3000);
  });
});
