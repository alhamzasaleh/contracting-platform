import { describe, expect, it } from "vitest";
import { billPaymentRef, commissionBillRef, invoiceRef, paymentRef, pettyBillRef, qoyodRefOk, subcontractorBillRef } from "@/lib/qoyod/payloads";

// Saleh's decision (17 Dec 2026): our document number is the official one and goes to Qoyod as the reference.
// Qoyod's rules for a reference: letters, digits, hyphen and underscore; no slash; ends with a digit; ≤ 50.
describe("references sent to Qoyod follow its numbering rules", () => {
  it("the rule itself", () => {
    expect(qoyodRefOk("INV-2026-001")).toBe(true);
    expect(qoyodRefOk("A_1")).toBe(true);
    expect(qoyodRefOk("C-2026-001/2")).toBe(false);
    expect(qoyodRefOk("PO-2026-001-PAID")).toBe(false);
    expect(qoyodRefOk("INV-1.5")).toBe(false);
    expect(qoyodRefOk("فاتورة-1")).toBe(false);
    expect(qoyodRefOk(`X-${"1".repeat(49)}`)).toBe(false);
    expect(qoyodRefOk(`X-${"1".repeat(48)}`)).toBe(true);
  });

  it("an invoice made before the app issued its own (contract + payment) and its payments", () => {
    expect(invoiceRef("C-2026-001", 2)).toBe("C-2026-001-2");
    expect(paymentRef("INV-2026-014", 5000)).toBe("INV-2026-014-P500000");
    expect(paymentRef("INV-2026-014", 1234.5)).toBe("INV-2026-014-P123450");
    expect(paymentRef("INV-2026-014", 0.1 + 0.2)).toBe("INV-2026-014-P30");
    for (const r of [invoiceRef("C-2026-001", 2), paymentRef("INV-2026-014", 1234.5), paymentRef(invoiceRef("C-2026-123", 12), 99999999.99)]) expect(qoyodRefOk(r)).toBe(true);
  });

  it("a subcontractor's voucher goes by its SP number; bill payments lead with PAY", () => {
    expect(subcontractorBillRef("SP-2026-003")).toBe("SP-2026-003");
    expect(billPaymentRef("PO-2026-004")).toBe("PAY-PO-2026-004");
    expect(billPaymentRef(subcontractorBillRef("SP-2026-003"))).toBe("PAY-SP-2026-003");
    expect(billPaymentRef(commissionBillRef("PV-2026-007"))).toBe("PAY-PV-2026-007");
    for (const r of ["PO-2026-004", "SP-2026-003", "PV-2026-007"]) expect(qoyodRefOk(billPaymentRef(r))).toBe(true);
  });

  it("a petty-cash expense (no number of its own) always ends with a digit, unique per entry", () => {
    const ids = ["3f2a9c1e-5b7d-4e8a-9c0d-112233445566", "ffffffff-ffff-4fff-8fff-ffffffffffff", "00000000-0000-4000-8000-00000000000a", "3f2a9c1e-5b7d-4e8a-9c0d-11223344556f"];
    const refs = ids.map(pettyBillRef);
    for (const r of refs) { expect(qoyodRefOk(r)).toBe(true); expect(qoyodRefOk(billPaymentRef(r))).toBe(true); }
    expect(pettyBillRef(ids[0])).toBe(`PC-${BigInt("0x3f2a9c1e5b7d4e8a9c0d112233445566").toString()}`);
    expect(new Set(refs).size).toBe(refs.length);
  });
});
