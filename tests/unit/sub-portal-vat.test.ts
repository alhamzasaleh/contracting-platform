import { describe, expect, it } from "vitest";
import { portalAgreementValue, portalVatWords } from "@/lib/subcontractors/portal";

/**
 * His page (piece 2d, Abdulaziz's sheet): the agreement's value is the staff card's own — recorded work as
 * recorded + what is left at today's VAT (agreementTotal) — never rate × quantity; the words beside it say
 * whether the price is before / including VAT only for a registered subcontractor, and none while the owner's
 * question on a lump sum is open.
 */
const reg = { vat_number: "300000000000003", vat_since: "2026-10-01" };
const none = { vat_number: null, vat_since: null };
const today = "2026-12-16";

describe("the agreement's value on his page", () => {
  it("A: 400 m² × 15 before VAT, nothing recorded → 6,900 (was 6,000) (criterion 1)", () => {
    const g = { basis: "per_m2" as const, rate: 15, quantity_m2: 400, price_includes_vat: false, work: [] };
    expect(portalAgreementValue(g, reg, 15, today)).toBe(6900);
  });

  it("B: registered after 200 m² of work → 3,150 (criterion 8)", () => {
    const g = { basis: "per_m2" as const, rate: 10, quantity_m2: 300, price_includes_vat: false, work: [{ quantity_m2: 200, percent: null, amount: 2000 }] };
    expect(portalAgreementValue(g, { vat_number: reg.vat_number, vat_since: "2026-12-11" }, 15, today)).toBe(3150);
  });

  it("C: a stages order of 5,550 including VAT stays 5,550 (criterion 10)", () => {
    const g = { basis: "lump" as const, rate: 5550, quantity_m2: null, price_includes_vat: true, work: [{ quantity_m2: null, percent: 50, amount: 2775 }] };
    expect(portalAgreementValue(g, reg, 15, today)).toBe(5550);
  });

  it("D: a lump sum of 9,000 half done before his registration: 9,000 while open, 9,675 once «before VAT» (criteria 13–14)", () => {
    const open = { basis: "lump" as const, rate: 9000, quantity_m2: null, price_includes_vat: true, work: [{ quantity_m2: null, percent: 50, amount: 4500 }] };
    const since = { vat_number: reg.vat_number, vat_since: "2026-12-01" };
    expect(portalAgreementValue(open, since, 15, today)).toBe(9000);
    expect(portalAgreementValue({ ...open, price_includes_vat: false }, since, 15, today)).toBe(9675);
  });

  it("not registered: the price as agreed (criterion 15)", () => {
    const g = { basis: "per_m2" as const, rate: 15, quantity_m2: 400, price_includes_vat: false, work: [] };
    expect(portalAgreementValue(g, none, 15, today)).toBe(6000);
  });
});

describe("the words beside the price and the value", () => {
  const perM2 = { basis: "per_m2" as const, schedule: "weekly" as const, price_includes_vat: false, vat_review: false };
  it("not registered: no word on VAT", () => {
    expect(portalVatWords(perM2, none, today)).toEqual({ rate: null, value: null });
  });
  it("registered, per m² before VAT: «قبل الضريبة» + «شامل الضريبة المستحقة»", () => {
    expect(portalVatWords(perM2, reg, today)).toEqual({ rate: "ex", value: "due" });
    expect(portalVatWords({ ...perM2, price_includes_vat: true }, reg, today)).toEqual({ rate: "inc", value: "due" });
  });
  it("a stages order: «شامل الضريبة»", () => {
    expect(portalVatWords({ basis: "lump", schedule: "stages", price_includes_vat: true, vat_review: false }, reg, today)).toEqual({ rate: "inc", value: "inc" });
  });
  it("a lump sum whose question is open: no word at all (criterion 13)", () => {
    expect(portalVatWords({ basis: "lump", schedule: "weekly", price_includes_vat: true, vat_review: true }, reg, today)).toEqual({ rate: null, value: null });
  });
  it("registered only after today (never happens) counts as not registered", () => {
    expect(portalVatWords(perM2, { vat_number: reg.vat_number, vat_since: "2026-12-20" }, today)).toEqual({ rate: null, value: null });
  });
});
