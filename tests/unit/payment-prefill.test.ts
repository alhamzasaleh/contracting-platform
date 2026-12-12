import { describe, expect, it } from "vitest";
import { paymentPrefill, partialPayment } from "@/lib/finance/record";

/** Sara, batch 9: the receipt dialog showed 3678.9799999999996 and called a full payment partial. */
describe("the record-payment dialog's amount", () => {
  it("is in whole halalas, from the receipt or what is left", () => {
    expect(paymentPrefill(18392.46 - 14713.48)).toBe("3678.98");
    expect(paymentPrefill(3678.9799999999996, { amount: 3678.9799999999996 })).toBe("3678.98");
    expect(paymentPrefill(1000, { amount: 400 })).toBe("400");
  });
  it("is partial only when below what is left by more than half a halala", () => {
    expect(partialPayment(3678.98, 3678.9799999999996)).toBe(false);
    expect(partialPayment(3678.97, 3678.98)).toBe(true);
    expect(partialPayment(0, 0)).toBe(false);
  });
});
