import { describe, expect, it } from "vitest";
import { cleanSupplierDetails, crDigits, detailsToFill } from "@/lib/catalogue/supplier-details";

/**
 * Owner (Dec 2026): a supplier added from a quote had only his VAT number — no unified (CR) number and
 * no address, though both are printed on his documents. They are read with the document and fill
 * only what his record lacks (never overwrite what the owner entered).
 */
describe("supplier details read from a document", () => {
  it("the unified / CR number is 10 digits, Arabic digits and spaces accepted", () => {
    expect(crDigits("7001234567")).toBe("7001234567");
    expect(crDigits("٧٠٠ ١٢٣ ٤٥٦٧")).toBe("7001234567");
    expect(crDigits("1010-123456")).toBe("1010123456");
    expect(crDigits("123")).toBeNull();
    expect(crDigits("310123456700003")).toBeNull(); // a VAT number is not a CR number
    expect(crDigits(null)).toBeNull();
  });
  it("keeps a plausible address and city, trimmed and capped", () => {
    expect(cleanSupplierDetails({ supplier_cr: "س.ت 1010123456", supplier_address: "  الرياض - حي السلي، شارع الخرج  ", supplier_city: " الرياض " })).toEqual({
      cr_number: "1010123456",
      address: "الرياض - حي السلي، شارع الخرج",
      city: "الرياض",
    });
    expect(cleanSupplierDetails({ supplier_cr: null, supplier_address: "x", supplier_city: "" })).toEqual({ cr_number: null, address: null, city: null });
    expect(cleanSupplierDetails({ supplier_address: "a".repeat(400) }).address).toHaveLength(300);
  });
  it("fills only what the record lacks", () => {
    const read = { cr_number: "7001234567", address: "حي السلي", city: "الرياض" };
    expect(detailsToFill({ cr_number: null, address: null, city: null }, read)).toEqual(read);
    expect(detailsToFill({ cr_number: "7009999999", address: null, city: "جدة" }, read)).toEqual({ address: "حي السلي" });
    expect(detailsToFill({ cr_number: "7009999999", address: "x", city: "جدة" }, read)).toEqual({});
    expect(detailsToFill({ cr_number: null, address: null, city: null }, { cr_number: null, address: null, city: null })).toEqual({});
  });
});
