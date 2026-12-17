import { describe, expect, it } from "vitest";
import { agreementTaken, subStatement, takenOf } from "@/lib/subcontractors/statement";

/*
 * Munira's review of 4هـ-3 stage B: the statement shows each offset (rule 9) — his VAT on the work it settled in
 * the paid VAT column, his invoice on it, no money moved — and what was taken off him on a project is the
 * database's rule: the offsets on it + what its own deductions still hold.
 * «شركة الأمان»: A paid 3,000.00; B 2,553.00 (his VAT 333.00); a deduction on A of 690.00 settles B by offset (90.00).
 */
const A = { id: "a", contract: "C-2026-001", client: "خالد", scope: "دهان" };
const B = { id: "b", contract: "C-2026-002", client: "سارة", scope: "دهان" };
const bc = [{ id: "k1", agreement_id: "a", amount: 690, status: "approved" }];
const off = [{ agreement_id: "b", on: "2027-02-09", amount: 690, vat: 90, invoice_number: null, estimated: true, backcharge_id: "k1" }];

describe("the offset on the statement", () => {
  const st = subStatement(
    [A, B],
    [{ agreement_id: "a", work_date: "2027-01-10", amount: 3000, vat: 391.3, quantity_m2: 150, percent: null, note: null }, { agreement_id: "b", work_date: "2027-02-01", amount: 2553, vat: 333, quantity_m2: 111, percent: null, note: null }],
    [{ agreement_id: "a", number: "SP-1", paid_on: "2027-01-12", amount: 3000, vat: 391.3, method: "transfer" }, { agreement_id: "b", number: "SP-2", paid_on: "2027-02-11", amount: 1863, vat: 243, method: "transfer" }],
    [],
    [{ agreement_id: "a", on: "2027-02-09", amount: 690, status: "approved" }],
    [],
    [],
    off,
  );
  it("a row of its own moving no balance, its VAT with the deductions, never added to what he was paid (Sara)", () => {
    const row = st.rows.find((r) => r.kind === "offset")!;
    expect(row).toMatchObject({ settled: 690, paid: 0, earned: 0, taken: 0, vat: 90, estimated: true });
    expect(st.totals.balance).toBe(0);
    expect(st.totals.earnedVat).toBe(724.3);
    expect(st.totals.paidVat).toBe(634.3);
    expect(st.totals).toMatchObject({ offsetSettled: 690, offsetVat: 90 });
    expect(st.totals.paidVat + st.totals.offsetVat).toBe(724.3);
  });
});

describe("taken on a project", () => {
  it("the offsets on it + what its own deductions still hold; over all his projects = the deduction", () => {
    expect(agreementTaken("a", bc, off)).toBe(0);
    expect(agreementTaken("b", bc, off)).toBe(690);
    // no work to settle yet: held on its own project
    expect(agreementTaken("a", bc, [])).toBe(690);
    expect(takenOf([{ taken_now: 0, backcharges: [{ amount: 690, status: "approved" }] }, { taken_now: 690, backcharges: [] }])).toBe(690);
  });
});
