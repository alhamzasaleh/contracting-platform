import { describe, expect, it } from "vitest";
import { receiptAccount, receiptsForJob } from "@/lib/qoyod/payloads";

/**
 * A client's cash receipt goes to Qoyod's cash account (owner, Nov 2026), like the app's box.
 * An invoice payment job covers the receipts between (cumulative − amount, cumulative]: one when
 * recorded live, possibly several when queued later by «استدراك».
 */
const r = (amount: number, method: "transfer" | "cash" | "cheque" | "card" | null, at: string, paid_on = at.slice(0, 10)) => ({ amount, method, created_at: at, paid_on });
const receipts = [r(6000, "transfer", "2026-11-10T09:00:00Z"), r(4000, "cash", "2026-11-12T09:00:00Z")];

describe("receiptsForJob", () => {
  it("one receipt per live job: its method and its own day", () => {
    expect(receiptsForJob(receipts, 6000, 6000)).toEqual({ method: "transfer", day: "2026-11-10" });
    expect(receiptsForJob(receipts, 10000, 4000)).toEqual({ method: "cash", day: "2026-11-12" });
    expect(receiptsForJob([...receipts].reverse(), 10000, 4000)).toEqual({ method: "cash", day: "2026-11-12" });
  });
  it("a back-filled job over receipts paid two ways → no single method (the bank, as before)", () => {
    expect(receiptsForJob(receipts, 10000, 10000)).toEqual({ method: null, day: "2026-11-12" });
  });
  it("a back-filled job over receipts all in cash → cash, dated by the last", () => {
    const cash = [r(1000, "cash", "2026-11-01T09:00:00Z"), r(2000, "cash", "2026-11-03T09:00:00Z")];
    expect(receiptsForJob(cash, 3000, 3000)).toEqual({ method: "cash", day: "2026-11-03" });
  });
  it("no receipts matching the job's span → unknown", () => {
    expect(receiptsForJob(receipts, 7000, 1000)).toEqual({ method: null, day: null });
    expect(receiptsForJob([], 6000, 6000)).toEqual({ method: null, day: null });
  });
});

describe("receiptAccount", () => {
  it("cash → the cash account when Qoyod has one; anything else → the bank", () => {
    expect(receiptAccount("cash", { receive: 7, cash: 9 })).toBe(9);
    expect(receiptAccount("cash", { receive: 7, cash: null })).toBe(7);
    expect(receiptAccount("transfer", { receive: 7, cash: 9 })).toBe(7);
    expect(receiptAccount(null, { receive: 7, cash: 9 })).toBe(7);
  });
});
