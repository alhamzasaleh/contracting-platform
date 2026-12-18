import { describe, expect, it } from "vitest";
import { custodyOf } from "@/lib/finance/cash";

/* Cash sheet piece 2 (Abdulaziz, criteria 9 and 10): custody per holder from his whole ledger. */
describe("custodyOf", () => {
  const acc = [{ id: "a", name: "أحمد" }, { id: "s", name: "سعد" }, { id: "z", name: "زياد" }];
  it("Ahmed 2,000 − 350 − 500 = 1,150 held; Saad 500 − 700 = −200 owed to him; a nil one isn't listed", () => {
    const c = custodyOf(
      [
        { account_id: "a", kind: "topup", amount: 2000 },
        { account_id: "a", kind: "expense", amount: 350 },
        { account_id: "a", kind: "return", amount: 500 },
        { account_id: "s", kind: "topup", amount: 500 },
        { account_id: "s", kind: "expense", amount: 700 },
        { account_id: "z", kind: "topup", amount: 100 },
        { account_id: "z", kind: "return", amount: 100 },
      ],
      acc,
    );
    expect(c.holders).toEqual([{ id: "a", name: "أحمد", balance: 1150 }, { id: "s", name: "سعد", balance: -200 }]);
    expect(c.held).toBe(1150);
    expect(c.owed).toBe(200);
  });
  it("nothing recorded: nothing held, nothing owed", () => {
    expect(custodyOf([], acc)).toEqual({ holders: [], held: 0, owed: 0 });
  });
});
