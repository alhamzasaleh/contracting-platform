import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { financeTabs } from "@/components/finance/finance-tabs";
import { searchPages } from "@/components/shell/nav";
import { moveHref } from "@/lib/finance/cash";
import { effectivePermissions } from "@/lib/auth/permissions";
import { ownerAdvances, ownerYear, ownerAfter, ownerSigned, filterOwner, repayError, ownerCancelEffect, ownerReminderDay, type OwnerMove } from "@/lib/finance/owner-account";

// Abdulaziz's sheet 5د, the fixed example: typed balances at the end of 01/12/2026 — bank 85,000, box 3,200
const mv = (number: string, kind: OwnerMove["kind"], account: OwnerMove["account"], amount: number, moved_on: string, extra: Partial<OwnerMove> = {}): OwnerMove => ({
  id: number, number, kind, account, amount, moved_on, reference: null, note: null, due_on: null, status: "live", cancel_reason: null, created_at: `${moved_on}T08:00:00Z`, ...extra,
});
const MOVES: OwnerMove[] = [
  mv("OD-2026-001", "drawing", "bank", 20000, "2026-12-03"),
  mv("OD-2026-002", "advance", "cash", 2000, "2026-12-05"),
  mv("OD-2026-003", "advance", "bank", 10000, "2026-12-08", { due_on: "2027-01-31" }),
  mv("OD-2026-004", "repay", "bank", 4000, "2026-12-14"),
  mv("OD-2026-005", "deposit", "bank", 30000, "2026-12-16"),
];

describe("owner account (5د-1)", () => {
  it("criteria 1–4, 6: what he owes, the oldest advance paid back first", () => {
    const a = ownerAdvances(MOVES);
    expect(a.owed).toBe(8000);
    expect(a.open).toEqual([{ number: "OD-2026-003", moved_on: "2026-12-08", due_on: "2027-01-31", amount: 10000, left: 8000 }]);
    expect(ownerAdvances(MOVES.slice(0, 1)).owed).toBe(0);
    expect(ownerAdvances(MOVES.slice(0, 3)).owed).toBe(12000);
  });
  it("criterion 7: the year's totals", () => {
    expect(ownerYear(MOVES, "2026")).toEqual({ drawing: 20000, advance: 12000, repay: 4000, deposit: 30000 });
    expect(ownerYear(MOVES, "2025")).toEqual({ drawing: 0, advance: 0, repay: 0, deposit: 0 });
  });
  it("a cancelled movement counts for nothing (criterion 11)", () => {
    const m = MOVES.map((x) => (x.number === "OD-2026-004" ? { ...x, status: "cancelled" as const, cancel_reason: "خطأ" } : x));
    expect(ownerAdvances(m).owed).toBe(12000);
    expect(ownerYear(m, "2026").repay).toBe(0);
  });
  it("criterion 5: a repayment above what is owed is refused, the message names the figure", () => {
    expect(repayError(MOVES, 9000)).toEqual({ owed: 8000 });
    expect(repayError(MOVES, 8000)).toBeNull();
  });
  it("signs: out −, in +", () => {
    expect(ownerSigned("drawing", 5)).toBe(-5);
    expect(ownerSigned("advance", 5)).toBe(-5);
    expect(ownerSigned("repay", 5)).toBe(5);
    expect(ownerSigned("deposit", 5)).toBe(5);
  });
  it("criteria 1, 8, 9: the balance after it, the typed day and a negative balance", () => {
    const bank = { now: 85000, on: "2026-12-01" };
    expect(ownerAfter(bank, "drawing", 20000, "2026-12-03")).toEqual({ after: 65000, covered: false, negative: false });
    expect(ownerAfter({ now: 89000, on: "2026-12-01" }, "drawing", 1000, "2026-12-01")).toEqual({ after: 89000, covered: true, negative: false });
    expect(ownerAfter({ now: 1200, on: "2026-12-01" }, "advance", 1500, "2026-12-17")).toEqual({ after: -300, covered: false, negative: true });
    expect(ownerAfter(null, "advance", 1500, "2026-12-17")).toBeNull();
  });
  it("filters: kind groups and the year, the newest first", () => {
    expect(filterOwner(MOVES, "advance", "2026").map((m) => m.number)).toEqual(["OD-2026-004", "OD-2026-003", "OD-2026-002"]);
    expect(filterOwner(MOVES, "all", "2026")[0].number).toBe("OD-2026-005");
    expect(filterOwner(MOVES, "drawing", "2025")).toEqual([]);
  });
});


describe("who reaches «جاري المالك» (criterion 12)", () => {
  const all = effectivePermissions("owner");
  it("the tab and the quick search: the owner only, even with every permission", () => {
    expect(financeTabs(all, true).map((x) => x.href)).toContain("/reports?tab=owner");
    expect(financeTabs(all, false).map((x) => x.href)).not.toContain("/reports?tab=owner");
    expect(searchPages(all, true).map((p) => p.href)).toContain("/reports?tab=owner");
    expect(searchPages(all, false).map((p) => p.href)).not.toContain("/reports?tab=owner");
  });
  it("the bank card's line opens the tab for the owner; finance sees the line without a number nor a link", () => {
    const can = { purchases: true, finance: true, hr: true, projects: true };
    expect(moveHref({ day: "2026-12-03", account: "bank", amount: -20000, kind: "owner", number: "OD-2026-001" }, { ...can, owner: true })).toBe("/reports?tab=owner");
    expect(moveHref({ day: "2026-12-03", account: "bank", amount: -20000, kind: "owner", number: null }, can)).toBeNull();
  });
});

describe("Sara, 5د-1: what a cancellation does, totals of every year", () => {
  const bank = { now: 89000, on: "2026-12-01" };
  it("cancelling the deposit: the bank goes back 30,000; nothing owed changes", () => {
    const m = MOVES.find((x) => x.number === "OD-2026-005")!;
    expect(ownerCancelEffect(MOVES, m, bank)).toEqual({ balance: { now: 89000, after: 59000 }, owed: null });
  });
  it("cancelling the repayment: the bank loses 4,000 and he owes 12,000 again", () => {
    const m = MOVES.find((x) => x.number === "OD-2026-004")!;
    expect(ownerCancelEffect(MOVES, m, bank)).toEqual({ balance: { now: 89000, after: 85000 }, owed: { now: 8000, after: 12000 } });
  });
  it("a voucher dated within the typed balance's day moves no balance on screen; none typed → none", () => {
    const m = { ...MOVES[0], moved_on: "2026-11-30" };
    expect(ownerCancelEffect(MOVES, m, bank).balance).toBeNull();
    expect(ownerCancelEffect(MOVES, MOVES[0], null).balance).toBeNull();
  });
  it("«all years» sums every year", () => {
    const moves = [...MOVES, mv("OD-2027-001", "drawing", "bank", 5000, "2027-01-04")];
    expect(ownerYear(moves, "all").drawing).toBe(25000);
    expect(ownerYear(moves, "2026").drawing).toBe(20000);
  });
  it("the reminder's day carries its year (Munira, 5د-2)", () => {
    expect(ownerReminderDay("2027-01-31")).toBe("31/01/2027");
    expect(ownerReminderDay("bad")).toBe("");
  });
});
