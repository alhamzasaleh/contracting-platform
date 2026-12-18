import { describe, expect, it } from "vitest";
import { cashWithCustody, custodyOf, custodyOutflows, type CashMove } from "@/lib/finance/cash";

/* Cash sheet piece 2 (Abdulaziz, criteria 9–11): custody per holder (public.cash_custody's rows), apart from the box. */
describe("custodyOf", () => {
  it("Ahmed 1,150 held; Saad −200 owed to him; a nil one isn't listed; named by the person", () => {
    const c = custodyOf([
      { account_id: "s", name: "عهدة سعد", holder: "سعد", balance: -200, at_box: null },
      { account_id: "a", name: "عهدة أحمد", holder: "أحمد", balance: 1150, at_box: null },
      { account_id: "z", name: "عهدة زياد", holder: "زياد", balance: 0, at_box: null },
    ]);
    expect(c.holders).toEqual([{ id: "a", name: "أحمد", balance: 1150 }, { id: "s", name: "سعد", balance: -200 }]);
    expect(c).toMatchObject({ held: 1150, owed: 200, split: null });
  });
  it("nothing recorded: nothing held, nothing owed", () => {
    expect(custodyOf([])).toEqual({ holders: [], held: 0, owed: 0, split: null });
  });
  it("the box written before the split: the custody inside it = each holder's positive balance on its day (Munira)", () => {
    const c = custodyOf([
      { account_id: "a", name: "أ", holder: "أحمد", balance: 1600, at_box: 1200 },
      { account_id: "l", name: "ل", holder: "علي", balance: -300, at_box: 0 },
    ]);
    expect(c.split).toBe(1200);
  });
});

describe("cashWithCustody", () => {
  const typed = (box: number) => ({ bank: { amount: 80000, on: "2026-12-10" }, box: { amount: box, on: "2026-12-10" } });
  it("example A: bank 79,000, box 2,500, Ahmed 1,150 → total 82,650", () => {
    const moves: CashMove[] = [
      { day: "2026-12-11", account: "bank", amount: -5000, kind: "transfer", number: "TR-2026-001" },
      { day: "2026-12-11", account: "cash", amount: 5000, kind: "transfer", number: "TR-2026-001" },
      { day: "2026-12-11", account: "cash", amount: -2000, kind: "petty_topup", number: null },
      { day: "2026-12-13", account: "cash", amount: 500, kind: "petty_return", number: null },
      { day: "2026-12-13", account: "cash", amount: -4000, kind: "transfer", number: "TR-2026-002" },
      { day: "2026-12-13", account: "bank", amount: 4000, kind: "transfer", number: "TR-2026-002" },
    ];
    const p = cashWithCustody(typed(3000), moves, custodyOf([{ account_id: "a", name: "أ", holder: "أحمد", balance: 1150, at_box: null }]));
    expect([p.bank.now, p.box?.now, p.total]).toEqual([79000, 2500, 82650]);
  });
  it("example B: box 4,200 written before the split with 1,200 inside → box 3,000, total 83,600", () => {
    const moves: CashMove[] = [{ day: "2026-12-12", account: "bank", amount: -1000, kind: "petty_topup", number: null }];
    const p = cashWithCustody(typed(4200), moves, custodyOf([{ account_id: "a", name: "أ", holder: "أحمد", balance: 1600, at_box: 1200 }]));
    expect([p.bank.now, p.box?.now, p.total]).toEqual([79000, 3000, 83600]);
  });
  it("without custody it is the plain position", () => {
    const p = cashWithCustody(typed(3000), [], null);
    expect(p.total).toBe(83000);
  });
});

describe("custodyOutflows (Munira, round 2)", () => {
  it("each person owed is paid back today, by name; what is held isn't an outflow", () => {
    const c = custodyOf([
      { account_id: "a", name: "أ", holder: "أحمد", balance: 675, at_box: null },
      { account_id: "s", name: "س", holder: "سعد", balance: -200, at_box: null },
      { account_id: "f", name: "ف", holder: "فهد", balance: -50.5, at_box: null },
    ]);
    expect(custodyOutflows(c, "2026-12-18")).toEqual([
      { date: "2026-12-18", amount: 50.5, label: "فهد", kind: "petty" },
      { date: "2026-12-18", amount: 200, label: "سعد", kind: "petty" },
    ]);
    expect(custodyOutflows(null, "2026-12-18")).toEqual([]);
  });
});
