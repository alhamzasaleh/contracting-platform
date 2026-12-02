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

describe("review fixes: only the seller's own details, only on his own record", () => {
  it("never our company's own number / address (the AI read the buyer's block)", async () => {
    const { withoutBuyer } = await import("@/lib/catalogue/supplier-details");
    const org = { cr_number: "7009998887", address: "الرياض - حي الملقا، شارع أنس بن مالك", city: "الرياض" };
    expect(withoutBuyer({ cr_number: "7009998887", address: "الرياض حي الملقا شارع أنس بن مالك", city: "الرياض" }, org)).toEqual({ cr_number: null, address: null, city: null });
    // the supplier in the same city keeps his city when his address is his own
    expect(withoutBuyer({ cr_number: "7001234567", address: "الرياض - حي السلي", city: "الرياض" }, org)).toEqual({ cr_number: "7001234567", address: "الرياض - حي السلي", city: "الرياض" });
    expect(withoutBuyer({ cr_number: "7001234567", address: null, city: null }, { cr_number: null, address: null, city: null })).toEqual({ cr_number: "7001234567", address: null, city: null });
  });
  it("a document is the supplier's when the VAT numbers agree, else when the names do", async () => {
    const { documentIsSupplier } = await import("@/lib/catalogue/supplier-details");
    const rec = { name: "مؤسسة ألوان الخليج", vat_number: "310000000000013" };
    expect(documentIsSupplier({ name: "شيء آخر", vat: "310000000000013" }, rec)).toBe(true);
    expect(documentIsSupplier({ name: "مؤسسة ألوان الخليج التجارية", vat: "399999999999993" }, rec)).toBe(false);
    expect(documentIsSupplier({ name: "مؤسسة ألوان الخليج التجارية", vat: null }, rec)).toBe(true);
    expect(documentIsSupplier({ name: "مؤسسة النخبة", vat: null }, rec)).toBe(false);
    expect(documentIsSupplier({ name: null, vat: null }, rec)).toBe(false);
  });
});
