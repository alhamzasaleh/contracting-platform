import { describe, expect, it } from "vitest";
import { formatIban, normalizeIban, ibanValid } from "@/lib/validation/iban";
import { companySchema } from "@/lib/validation/company";

/** The company's IBAN (owner, Nov 2026) — the same rule as the database (private.iban_ok). */
describe("Saudi IBAN", () => {
  it("accepts a valid one however it was typed", () => {
    for (const typed of ["SA0380000000608010167519", "sa03 8000 0000 6080 1016 7519", "SA٠٣80000000608010167519", " SA03-8000-0000-6080-1016-7519 "]) {
      expect(normalizeIban(typed)).toBe("SA0380000000608010167519");
      expect(ibanValid(normalizeIban(typed))).toBe(true);
    }
  });
  it("refuses a wrong check digit, another country or a wrong length", () => {
    for (const bad of ["SA0380000000608010167518", "GB0380000000608010167519", "SA038000000060801016751", "SA03800000006080101675199"]) {
      expect(ibanValid(normalizeIban(bad))).toBe(false);
    }
  });
  it("shows it in groups of four, as banks print it", () => {
    expect(formatIban("SA0380000000608010167519")).toBe("SA03 8000 0000 6080 1016 7519");
  });
  it("the company form keeps it normalised, refuses a bad one, and the three fields go together", () => {
    const base = { name: "لاست كوت" };
    const ok = companySchema.safeParse({ ...base, bank_name: "مصرف الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "sa03 8000 0000 6080 1016 7519" });
    expect(ok.success && ok.data.bank_iban).toBe("SA0380000000608010167519");
    const bad = companySchema.safeParse({ ...base, bank_name: "مصرف الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA0380000000608010167518" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].message).toBe("ibanInvalid");
    const partial = companySchema.safeParse({ ...base, bank_iban: "SA0380000000608010167519" });
    expect(partial.success).toBe(false);
    expect(partial.error?.issues.map((i) => i.message)).toContain("bankIncomplete");
    expect(companySchema.safeParse(base).success).toBe(true);
  });
});

describe("an IBAN copied from a bank app", () => {
  it("drops the hidden direction marks that come with it", () => {
    for (const mark of ["‎", "‏", "‪", "‬", "⁦", "⁩"]) {
      expect(normalizeIban(`${mark}SA03${mark}8000 0000 6080 1016 7519${mark}`)).toBe("SA0380000000608010167519");
    }
  });
});
