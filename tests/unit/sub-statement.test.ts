import { describe, expect, it } from "vitest";
import { subStatement, subTotals } from "@/lib/subcontractors/statement";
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
    ])).toEqual({ agreed: 7000, earned: 3500, paid: 800, due: 2700, projects: 2 });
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
});
