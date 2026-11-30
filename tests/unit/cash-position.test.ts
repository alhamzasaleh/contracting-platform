import { describe, expect, it } from "vitest";
import { cashPosition, moveHref, type CashMove } from "@/lib/finance/cash";

/**
 * Bank and box balances that follow the money (owner, Nov 2026): the balance typed (end of its day)
 * + what came in − what went out after that day, per account. The forecast starts from both.
 */
const m = (day: string, account: "bank" | "cash", amount: number, kind: CashMove["kind"], number: string | null = null): CashMove => ({ day, account, amount, kind, number });
const moves: CashMove[] = [
  m("2026-11-10", "bank", 5000, "receipt", "RV-2026-001"), // on the balance day: already in it
  m("2026-11-11", "bank", 12000, "receipt", "RV-2026-002"),
  m("2026-11-12", "cash", 800, "receipt", "RV-2026-003"),
  m("2026-11-13", "bank", -3000, "purchase", "PO-2026-004"),
  m("2026-11-14", "cash", -250, "purchase", "PO-2026-005"),
  m("2026-11-15", "bank", -1000, "petty_topup"),
  m("2026-11-15", "cash", 1000, "petty_topup"),
  m("2026-11-16", "cash", -400, "petty_expense"),
  m("2026-11-20", "bank", -9000, "payroll", "2026-11"),
];

describe("cashPosition", () => {
  it("each account: typed balance + in − out after its day", () => {
    const p = cashPosition({ bank: { amount: 50000, on: "2026-11-10" }, box: { amount: 2000, on: "2026-11-12" } }, moves);
    expect(p.bank).toMatchObject({ opening: 50000, inflow: 12000, outflow: 13000, now: 49000 });
    expect(p.bank.moves.map((x) => x.number ?? x.kind)).toEqual(["2026-11", "petty_topup", "PO-2026-004", "RV-2026-002"]);
    // the box's own day: the receipt on 11-12 is already in its typed balance
    expect(p.box).toMatchObject({ opening: 2000, inflow: 1000, outflow: 650, now: 2350 });
    expect(p.total).toBe(51350);
  });
  it("the box isn't counted until its balance is entered", () => {
    const p = cashPosition({ bank: { amount: 50000, on: "2026-11-10" }, box: null }, moves);
    expect(p.box).toBeNull();
    expect(p.total).toBe(49000);
  });
  it("money rounds to the halala", () => {
    const p = cashPosition({ bank: { amount: 0.1, on: "2026-11-01" }, box: null }, [m("2026-11-02", "bank", 0.2, "receipt")]);
    expect(p.bank.now).toBe(0.3);
  });
});

describe("unboxed cash", () => {
  it("before the box is entered its movements are summed apart (so the total says what it leaves out)", () => {
    const p = cashPosition({ bank: { amount: 50000, on: "2026-11-10" }, box: null }, moves);
    expect(p.unboxed).toEqual({ inflow: 1800, outflow: 650 });
    expect(cashPosition({ bank: { amount: 1, on: "2026-11-10" }, box: { amount: 0, on: "2026-11-10" } }, moves).unboxed).toBeNull();
  });
});

describe("moveHref", () => {
  const all = { purchases: true, finance: true, hr: true, projects: true };
  it("each movement opens its document, only with that page's permission", () => {
    expect(moveHref(m("2026-11-11", "bank", 1, "receipt", "RV-2026-002"), all)).toBe("/print/receipts/RV-2026-002");
    expect(moveHref(m("2026-11-11", "bank", -1, "purchase", "PO-2026-004"), all)).toBe("/purchases/PO-2026-004");
    expect(moveHref(m("2026-11-11", "bank", -1, "purchase", "PO-2026-004"), { ...all, purchases: false })).toBeNull();
    expect(moveHref(m("2026-11-11", "bank", -1, "subcontractor", "SP-2026-001"), all)).toBe("/print/sub-payments/SP-2026-001");
    expect(moveHref(m("2026-11-11", "bank", -1, "reward", "PV-2026-001"), all)).toBe("/print/payment-vouchers/PV-2026-001");
    expect(moveHref(m("2026-11-11", "bank", -1, "refund", "MS-2026-001"), all)).toBe("/print/measurements/MS-2026-001");
    expect(moveHref(m("2026-11-11", "bank", -1, "payroll", "2026-11"), all)).toBe("/print/payroll/2026-11");
    expect(moveHref(m("2026-11-11", "bank", -1, "advance", null), all)).toBe("/team/payroll");
    expect(moveHref(m("2026-11-11", "bank", -1, "other", null), all)).toBeNull();
    expect(moveHref(m("2026-11-11", "bank", -1, "payroll", "2026-11"), { ...all, hr: false })).toBeNull();
    expect(moveHref(m("2026-11-11", "cash", -1, "petty_expense"), all)).toBe("/purchases/petty-cash");
    // a hidden project's document: no number, no link
    expect(moveHref(m("2026-11-11", "bank", -1, "purchase", null), all)).toBeNull();
  });
});
