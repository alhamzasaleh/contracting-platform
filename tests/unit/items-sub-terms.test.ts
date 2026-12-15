import { describe, expect, it } from "vitest";
import { cleanSubDetails, defaultSubTerms, matchSubcontractor, subTermsProblems, termsFromRead, type SubStage } from "@/lib/items/subcontractor";

// the order's stages of an items service with no stages of its own (private.items_stages)
const STAGES: SubStage[] = [
  { name: "توريد الأجهزة", payment_event: "material_supply" },
  { name: "التمديد والتركيب", payment_event: null },
  { name: "البرمجة والتشغيل", payment_event: null },
  { name: "التسليم", payment_event: "handover" },
];

describe("his details from his quote", () => {
  it("keeps a valid VAT number / unified number, never ours, never a malformed one", () => {
    expect(cleanSubDetails({ supplier_name: " مؤسسة عدسة رؤيا ", supplier_vat: "3101-2345-6700003", supplier_cr: "1010 999 999" }, { vat: "311111111111113", cr: "1010101010" }))
      .toEqual({ name: "مؤسسة عدسة رؤيا", vat: "310123456700003", cr: "1010999999" });
    expect(cleanSubDetails({ supplier_name: "س", supplier_vat: "311111111111113", supplier_cr: "1010101010" }, { vat: "311111111111113", cr: "1010101010" }))
      .toEqual({ name: null, vat: null, cr: null });
    expect(cleanSubDetails({ supplier_name: "الأمان", supplier_vat: "123", supplier_cr: "٢٠٥٠٠٠٠٠٠٠" }, { vat: null, cr: null }))
      .toEqual({ name: "الأمان", vat: null, cr: "2050000000" });
  });

  it("finds him on file by VAT number, then unified number, then the name folded (one candidate only)", () => {
    const subs = [
      { id: "a", name: "شركة الأمان للأنظمة", vat: "310123456700003", cr: null },
      { id: "b", name: "مؤسسة عدسة رؤيا", vat: null, cr: "2050000000" },
      { id: "c", name: "عدسه رؤيا", vat: null, cr: null },
    ];
    expect(matchSubcontractor({ name: "اسم آخر", vat: "310123456700003", cr: null }, subs)).toEqual({ id: "a", how: "vat" });
    expect(matchSubcontractor({ name: "اسم آخر", vat: null, cr: "2050000000" }, subs)).toEqual({ id: "b", how: "cr" });
    // two cards fold to the same name: none picked by itself
    expect(matchSubcontractor({ name: "شركة عدسة رؤيا", vat: null, cr: null }, subs)).toEqual({ id: null, how: "nameTwice" });
    expect(matchSubcontractor({ name: "الأمان للأنظمة", vat: null, cr: null }, subs)).toEqual({ id: "a", how: "name" });
    // the same name with another VAT number is not him
    expect(matchSubcontractor({ name: "شركة الأمان للأنظمة", vat: "399999999999993", cr: null }, subs)).toEqual({ id: null, how: "nameTaken" });
    // …nor with another unified number (review, Dec 2026)
    expect(matchSubcontractor({ name: "مؤسسة الأمان", vat: null, cr: "1010000001" }, [{ id: "n", name: "شركة الأمان للتجارة", vat: null, cr: "2050000002" }])).toEqual({ id: null, how: "nameTaken" });
  });
});

describe("his payment terms → the order's stages", () => {
  it("50 % advance, 40 % after supply, 10 % at handover", () => {
    expect(termsFromRead([{ percent: 50, when: "signing" }, { percent: 40, when: "supply" }, { percent: 10, when: "handover" }], STAGES)).toEqual({
      terms: [{ percent: 50, event: "signing" }, { percent: 40, event: "stage", stage: "توريد الأجهزة" }, { percent: 10, event: "stage", stage: "التسليم" }],
      unclear: false,
    });
  });

  it("install / programming go to their stage; two terms on one stage are one; order follows the stages", () => {
    expect(termsFromRead([{ percent: 30, when: "programming" }, { percent: 60, when: "install" }, { percent: 5, when: "handover" }, { percent: 5, when: "handover" }], STAGES).terms).toEqual([
      { percent: 60, event: "stage", stage: "التمديد والتركيب" },
      { percent: 30, event: "stage", stage: "البرمجة والتشغيل" },
      { percent: 10, event: "stage", stage: "التسليم" },
    ]);
  });

  it("a term we can't place, or a total other than 100, is unclear: nothing filled by itself", () => {
    expect(termsFromRead([{ percent: 50, when: "signing" }, { percent: 50, when: "other" }], STAGES)).toEqual({ terms: null, unclear: true });
    expect(termsFromRead([{ percent: 50, when: "signing" }, { percent: 40, when: "handover" }], STAGES)).toEqual({ terms: null, unclear: true });
    expect(termsFromRead([], STAGES)).toEqual({ terms: null, unclear: false });
  });

  it("no terms in his quote: a copy of the client's payments on the same stages (the database's own default)", () => {
    expect(defaultSubTerms([{ percent: 60, event: "signing" }, { percent: 40, event: "handover" }], STAGES)).toEqual([
      { percent: 60, event: "signing" },
      { percent: 40, event: "stage", stage: "التسليم" },
    ]);
    expect(defaultSubTerms([{ percent: 33.34, event: "signing" }, { percent: 33.33, event: "material_supply" }, { percent: 33.33, event: "custom" }], STAGES)).toEqual([
      { percent: 33.34, event: "signing" },
      { percent: 33.33, event: "stage", stage: "توريد الأجهزة" },
      { percent: 33.33, event: "stage", stage: "التسليم" },
    ]);
  });

  it("checks the terms as the database does: Σ 100, signing first, each stage once and in order", () => {
    expect(subTermsProblems([{ percent: 50, event: "signing" }, { percent: 50, event: "stage", stage: "التسليم" }], STAGES)).toEqual([]);
    expect(subTermsProblems([{ percent: 50, event: "signing" }, { percent: 40, event: "stage", stage: "التسليم" }], STAGES)).toEqual(["sum"]);
    expect(subTermsProblems([{ percent: 50, event: "stage", stage: "التسليم" }, { percent: 50, event: "signing" }], STAGES)).toContain("order");
    expect(subTermsProblems([{ percent: 50, event: "stage", stage: "التسليم" }, { percent: 50, event: "stage", stage: "توريد الأجهزة" }], STAGES)).toContain("order");
    expect(subTermsProblems([{ percent: 100, event: "stage", stage: "مرحلة ما" }], STAGES)).toContain("stage");
    expect(subTermsProblems([{ percent: 0, event: "signing" }, { percent: 100, event: "stage", stage: "التسليم" }], STAGES)).toContain("zero");
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { clientAdvanceOf } from "@/lib/items/subcontractor";
import { SUB_PAY_ERRORS, subPayError } from "@/lib/subcontractors/pay-errors";

describe("Munira's small notes (Dec 2026)", () => {
  it("the same unified number with another VAT number is said as a number clash, not a name one", () => {
    expect(matchSubcontractor({ name: "اسم مختلف", vat: "399999999999993", cr: "2050000000" }, [{ id: "b", name: "مؤسسة عدسة رؤيا", vat: "300000000000003", cr: "2050000000" }])).toEqual({ id: null, how: "crTaken" });
  });

  it("the client's advance rounds like the contract (5,000.15 × 50 % = 2,500.08)", () => {
    expect(clientAdvanceOf(5000.15, [{ event: "signing", percent: 50 }])).toBe(2500.08);
    expect(clientAdvanceOf(5000.15, [{ event: "handover", percent: 50 }])).toBeNull();
  });

  it("every refusal the screen names is raised by the migration word for word", () => {
    const sql = readdirSync("supabase/migrations").map((f) => readFileSync(`supabase/migrations/${f}`, "utf8")).join("\n");
    for (const m of Object.keys(SUB_PAY_ERRORS)) expect(sql).toContain(`raise exception '${m}'`);
    expect(subPayError("more than he earned on a closed agreement")).toBe("subPayOverEarned");
    expect(subPayError("something else")).toBeNull();
  });
});

import { issuerToLink, issuerUsable } from "@/lib/items/subcontractor";

describe("his quote adds him to the service even at the same costs (owner, Dec 2026)", () => {
  const own = ["s1"];
  it("a new subcontractor, or one on file not yet on the service, is saved by the reader", () => {
    expect(issuerToLink({ name: "عدسة رؤيا", id: null, how: null }, own)).toBe(true);
    expect(issuerToLink({ name: "عدسة رؤيا", id: "s2", how: "name" }, own)).toBe(true);
  });
  it("one already on the service, a clashing name / number, or no name: nothing to save", () => {
    expect(issuerToLink({ name: "عدسة رؤيا", id: "s1", how: "vat" }, own)).toBe(false);
    for (const how of ["nameTaken", "crTaken", "nameTwice"] as const) {
      expect(issuerUsable(how)).toBe(false);
      expect(issuerToLink({ name: "عدسة رؤيا", id: null, how }, own)).toBe(false);
    }
    expect(issuerToLink({ name: null, id: null, how: null }, own)).toBe(false);
  });
});
