import { describe, expect, it } from "vitest";
import { pricedBeforeVat } from "@/lib/quotes/before-vat";

describe("pricedBeforeVat (owner, Dec 2026: the signing date decides)", () => {
  const since = "2026-12-13T09:00:00Z";
  it("a 0 % version priced before the registration", () => {
    expect(pricedBeforeVat(since, { created_at: "2026-12-12T10:00:00Z", vat_percent: 0 })).toBe(true);
    expect(pricedBeforeVat(since, { created_at: "2026-12-12T10:00:00Z", vat_percent: "0.00" })).toBe(true);
  });
  it("not before the registration, not with VAT, not priced after it", () => {
    expect(pricedBeforeVat(null, { created_at: "2026-12-12T10:00:00Z", vat_percent: 0 })).toBe(false);
    expect(pricedBeforeVat(since, { created_at: "2026-12-12T10:00:00Z", vat_percent: 15 })).toBe(false);
    expect(pricedBeforeVat(since, { created_at: "2026-12-13T09:30:00Z", vat_percent: 0 })).toBe(false);
    expect(pricedBeforeVat(since, null)).toBe(false);
  });
});
