import { describe, expect, it } from "vitest";
import { retryPlan } from "@/lib/whatsapp/retry";

const now = Date.parse("2026-12-01T10:00:00Z");
describe("retryPlan", () => {
  it("a template not approved yet waits 30 minutes without using a try", () => {
    expect(retryPlan(2, "http_404_132001", now)).toEqual({ failed: false, attempts: 2, next: "2026-12-01T10:30:00.000Z" });
  });
  it("other errors wait longer each time, then fail after five tries", () => {
    expect(retryPlan(0, "network", now)).toEqual({ failed: false, attempts: 1, next: "2026-12-01T10:02:00.000Z" });
    expect(retryPlan(3, "http_500", now)).toEqual({ failed: false, attempts: 4, next: "2026-12-01T10:16:00.000Z" });
    expect(retryPlan(4, "http_500", now)).toEqual({ failed: true, attempts: 5, next: null });
  });
  it("a number that isn't on WhatsApp, or wrong values, fails at once", () => {
    expect(retryPlan(0, "http_400_131026", now).failed).toBe(true);
    expect(retryPlan(0, "bad_values", now).failed).toBe(true);
  });
});
