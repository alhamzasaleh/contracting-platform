import { describe, expect, it } from "vitest";
import { moveHref, type CashMove } from "@/lib/finance/cash";
import { cancelledDay, filterTransfers, transferAfter, transferCancelEffect, transferSigned, transferTotals, type CashTransfer } from "@/lib/finance/cash-transfer";

/* Cash sheet, piece 1 (Abdulaziz, example A): bank 80,000 and box 3,000 written at the end of 15/12. */
const bank = { now: 80000, on: "2026-12-15" };
const box = { now: 3000, on: "2026-12-15" };
const tr = (o: Partial<CashTransfer>): CashTransfer => ({ id: "t1", number: "TR-2026-001", direction: "to_cash", amount: 5000, moved_on: "2026-12-16", reason: "سحب", reference: null, status: "live", cancel_reason: null, cancelled_at: null, created_at: "2026-12-16T08:00:00Z", ...o });

describe("transferSigned: what each side gets", () => {
  it("drawn from the bank: bank −, box +; deposited: the other way", () => {
    expect(transferSigned("to_cash", 5000)).toEqual({ bank: -5000, cash: 5000 });
    expect(transferSigned("to_bank", 4000)).toEqual({ bank: 4000, cash: -4000 });
  });
});

describe("transferAfter: the dialog's lines (criteria 1, 4, 6)", () => {
  it("criterion 1: 5,000 drawn on 16/12: bank 75,000, box 8,000", () => {
    expect(transferAfter({ bank, box }, "to_cash", 5000, "2026-12-16")).toEqual({
      bank: { after: 75000, covered: false, negative: false },
      box: { after: 8000, covered: false, negative: false },
      source: "bank",
    });
  });
  it("criterion 4: dated on (or before) a written balance's day: that side is already in it", () => {
    const a = transferAfter({ bank, box }, "to_bank", 4000, "2026-12-15");
    expect(a.bank).toEqual({ after: 80000, covered: true, negative: false });
    expect(a.box).toEqual({ after: 3000, covered: true, negative: false });
  });
  it("criterion 6: 9,000 out of a box holding 2,500 → −6,500, the source goes negative", () => {
    const a = transferAfter({ bank, box: { now: 2500, on: "2026-12-15" } }, "to_bank", 9000, "2026-12-18");
    expect(a.box).toEqual({ after: -6500, covered: false, negative: true });
    expect(a.source).toBe("cash");
  });
  it("a side without a written balance says nothing (null)", () => {
    expect(transferAfter({ bank, box: null }, "to_cash", 100, "2026-12-16").box).toBeNull();
  });
});

describe("cancelling (criterion 7)", () => {
  it("TR-002 deposit 4,000 cancelled: bank back to 75,000, box to 6,500", () => {
    const e = transferCancelEffect(tr({ direction: "to_bank", amount: 4000, moved_on: "2026-12-18" }), { bank: { now: 79000, on: "2026-12-15" }, box: { now: 2500, on: "2026-12-15" } });
    expect(e).toEqual({ bank: { now: 79000, after: 75000, negative: false }, box: { now: 2500, after: 6500, negative: false } });
  });
  it("cancelling a draw whose cash was spent leaves the box below zero: said (Sara, the same rule as recording)", () => {
    const e = transferCancelEffect(tr({ amount: 5000 }), { bank: { now: 75000, on: "2026-12-15" }, box: { now: 3650, on: "2026-12-15" } });
    expect(e.box).toEqual({ now: 3650, after: -1350, negative: true });
    expect(e.bank?.negative).toBe(false);
  });
  it("a voucher inside the written balance moves nothing on screen", () => {
    expect(transferCancelEffect(tr({ moved_on: "2026-12-10" }), { bank, box })).toEqual({ bank: null, box: null });
  });
});

describe("the list", () => {
  it("newest first, by year, the way", () => {
    const list = [tr({ id: "a", number: "TR-2026-001", moved_on: "2026-12-16" }), tr({ id: "b", number: "TR-2026-002", direction: "to_bank", moved_on: "2026-12-18" }), tr({ id: "c", number: "TR-2025-009", moved_on: "2025-11-02" })];
    expect(filterTransfers(list, "all", "2026").map((t) => t.id)).toEqual(["b", "a"]);
    expect(filterTransfers(list, "to_bank", "all").map((t) => t.id)).toEqual(["b"]);
    expect(filterTransfers(list, "all", "all").map((t) => t.id)).toEqual(["b", "a", "c"]);
  });
});

describe("the home card opens its voucher", () => {
  it("finance.view opens /print/cash-transfers/<TR>; without it nothing", () => {
    const m: CashMove = { day: "2026-12-16", account: "bank", amount: -5000, kind: "transfer", number: "TR-2026-001" };
    expect(moveHref(m, { purchases: false, finance: true, hr: false, projects: false })).toBe("/print/cash-transfers/TR-2026-001");
    expect(moveHref(m, { purchases: true, finance: false, hr: false, projects: true })).toBeNull();
  });
});

describe("transferTotals: the list's head (Sara)", () => {
  it("live vouchers only, per direction", () => {
    const list = [tr({ id: "a", amount: 5000 }), tr({ id: "b", direction: "to_bank", amount: 4000 }), tr({ id: "c", amount: 1500, status: "cancelled" })];
    expect(transferTotals(list)).toEqual({ to_cash: 5000, to_bank: 4000 });
  });
});

describe("cancelledDay: the Riyadh day (Munira)", () => {
  it("cancelled at 00:30 on 18/12 in Riyadh (21:30 UTC on 17/12) reads 18/12, as the printed voucher", () => {
    expect(cancelledDay("2026-12-17T21:30:00+00:00")).toBe("2026-12-18");
    expect(cancelledDay("2026-12-17T20:59:00Z")).toBe("2026-12-17");
  });
});
