import { describe, expect, it } from "vitest";
import { capPercent, firstPaymentWarning, materialCostOnPaymentBasis, linkExpiry, percentSum, scheduleAmounts, suggestedDays } from "@/lib/contracts";

describe("contract helpers", () => {
  it("splits the total by percentages, last payment absorbs rounding", () => {
    expect(scheduleAmounts(10000, [33.33, 33.33, 33.34])).toEqual([3333, 3333, 3334]);
    expect(scheduleAmounts(1000.01, [50, 50]).reduce((a, b) => a + b, 0)).toBeCloseTo(1000.01, 2);
    expect(percentSum([40, 30, 20, 10])).toBe(100);
  });

  it("warns when the first payment covers less than 75 % of materials", () => {
    expect(firstPaymentWarning(3000, 5000)).toEqual({ warn: true, coverage: 60 });
    expect(firstPaymentWarning(4000, 5000)).toEqual({ warn: false, coverage: 80 });
    // عبدالعزيز, Dec 2026: net 46,000 + 15 % = 52,900; first payment 40 % = 21,160 (with VAT); materials 27,000 net.
    // Same basis: 21,160 ÷ (27,000 × 1.15 = 31,050) = 68.15 % → warn (it read 78.4 % against the net cost)
    expect(firstPaymentWarning(21160, materialCostOnPaymentBasis(27000, 15))).toEqual({ warn: true, coverage: 68.15 });
    expect(materialCostOnPaymentBasis(27000, 0)).toBe(27000); // not VAT-registered: unchanged
    expect(firstPaymentWarning(1000, 0).warn).toBe(false);
  });

  it("suggests days from area and productivity", () => {
    expect(suggestedDays(850, 120)).toBe(8);
    expect(suggestedDays(0, 40)).toBe(1);
  });

  it("keeps the client link alive until the warranty ends", () => {
    const d = linkExpiry("2026-12-01", 10, 6, new Date("2026-11-23T00:00:00Z"));
    expect(d.toISOString().slice(0, 10)).toBe("2027-07-10");
  });
});

describe("capPercent", () => {
  it("never lets the schedule exceed 100 %", () => {
    expect(capPercent(50, [40, 30])).toBe(30);
    expect(capPercent(20, [40, 30])).toBe(20);
    expect(capPercent(10, [60, 40])).toBe(0);
    expect(capPercent(-5, [])).toBe(0);
    expect(capPercent(33.335, [33.33, 33.33])).toBe(33.34);
  });
});
