import { describe, expect, it } from "vitest";
import { moveHref } from "@/lib/finance/cash";
import { cancelCustodyEffect, custodyAfter, custodyVoucherError, reimbursedPart } from "@/lib/finance/custody-voucher";
import { amountInWords } from "@/lib/tafqeet";

/* Cash sheet piece 3 (Abdulaziz's criteria 6–10, 14, 18). */
describe("custody voucher figures", () => {
  it("CU-001 top-up 2,000 from 0 → 2,000; CU-002 return 500 from 1,650 → 1,150", () => {
    expect(custodyAfter("topup", 0, 2000)).toBe(2000);
    expect(custodyAfter("return", 1650, 500)).toBe(1150);
  });
  it("reimbursement: Saad at −200 topped up 500 → 200 reimbursed, 300 cash; topped up 200 → all of it", () => {
    expect(reimbursedPart("topup", -200, 500)).toBe(200);
    expect(reimbursedPart("topup", -200, 200)).toBe(200);
    expect(custodyAfter("topup", -200, 200)).toBe(0);
    expect(reimbursedPart("topup", 100, 500)).toBe(0);
    expect(reimbursedPart("return", -200, 50)).toBe(0);
  });
  it("1,234.50 in words, halalas included (criterion 10)", () => {
    expect(amountInWords(1234.5, "ar")).toContain("خمسون هللة");
  });
});

describe("cancelling a voucher (criteria 14, 18)", () => {
  it("CU-001 (2,000 top-up) of Ahmed at 1,150 → −850, owed to him; no written balance on or after its day", () => {
    expect(cancelCustodyEffect({ kind: "topup", amount: 2000, entry_date: "2026-12-16", cash_side: "cash" }, 1150, { bank: "2026-12-01", box: "2026-12-01" })).toEqual({ after: -850, covered: [] });
  });
  it("a voucher dated on or before the written box's day sits inside it — warned", () => {
    expect(cancelCustodyEffect({ kind: "topup", amount: 3000, entry_date: "2026-11-10", cash_side: "cash" }, 1600, { bank: "2026-12-01", box: "2026-12-01" }).covered).toEqual(["box"]);
    expect(cancelCustodyEffect({ kind: "return", amount: 100, entry_date: "2026-12-01", cash_side: "bank" }, 0, { bank: "2026-12-01", box: null })).toEqual({ after: 100, covered: ["bank"] });
  });
  it("the database's refusals in the screen's words", () => {
    expect(custodyVoucherError("voucher cancelled")).toBe("custodyCancelled");
    expect(custodyVoucherError("sent to qoyod")).toBe("custodySentQoyod");
    expect(custodyVoucherError("already cancelled")).toBe("ownerAlreadyCancelled");
    expect(custodyVoucherError("other")).toBeNull();
  });
});

describe("the bank / box movements open a custody voucher (criterion 11)", () => {
  const can = { purchases: true, finance: true, hr: false, projects: false };
  it("a numbered top-up / return opens its printed voucher with finance.view; else the petty-cash page", () => {
    expect(moveHref({ day: "2026-12-16", account: "cash", amount: -2000, kind: "petty_topup", number: "CU-2026-001" }, can)).toBe("/print/custody/CU-2026-001");
    expect(moveHref({ day: "2026-12-16", account: "cash", amount: -2000, kind: "petty_topup", number: "CU-2026-001" }, { ...can, finance: false })).toBe("/purchases/petty-cash");
    expect(moveHref({ day: "2026-12-16", account: "cash", amount: -2000, kind: "petty_topup", number: null }, can)).toBe("/purchases/petty-cash");
  });
});
