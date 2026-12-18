import { describe, expect, it } from "vitest";
import { pettyEntryPlan } from "@/lib/qoyod/payloads";

/*
 * Cash sheet piece 2, criterion 15 (Munira, round 2): a top-up / return between the box and a custody stays queued
 * (the reconciliation counts it) but posts nothing — both live in the cash account in Qoyod. From the bank: the
 * pct: journal as before.
 */
describe("pettyEntryPlan", () => {
  const s = { receive_account_id: 10, cash_account_id: 20 };
  it("a top-up / return from or to the box posts nothing", () => {
    expect(pettyEntryPlan({ kind: "topup", cash_side: "cash" }, "cash", s, 20)).toEqual({ skipped: "box_side" });
    expect(pettyEntryPlan({ kind: "return", cash_side: "cash" }, null, s)).toEqual({ skipped: "box_side" });
  });
  it("from the bank: the journal to the cash account as before", () => {
    expect(pettyEntryPlan({ kind: "topup", cash_side: "bank" }, "cash", s, 20)).toEqual({ post: "cash", cashAccountId: 20 });
    expect(pettyEntryPlan({ kind: "return", cash_side: "bank" }, "bank", s)).toEqual({ post: "bank" });
  });
  it("an older entry without a side is from the bank", () => {
    expect(pettyEntryPlan({ kind: "topup", cash_side: null }, "cash", s, 20)).toEqual({ post: "cash", cashAccountId: 20 });
  });
  it("an expense is never a transfer", () => {
    expect(pettyEntryPlan({ kind: "expense", cash_side: null }, "cash", s, 20)).toEqual({ blocked: "unsupported" });
  });
});
