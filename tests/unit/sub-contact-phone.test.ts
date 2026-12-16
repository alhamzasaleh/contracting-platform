import { describe, expect, it } from "vitest";
import { contactPhone, phoneForms, waReachable } from "@/lib/validation/client-phone";

/*
 * Piece 4a (Abdulaziz's sheet, Dec 2026): the subcontractor's / external team's contact phone follows
 * the client's rule (any Saudi mobile form → 9665…, 00… international, a landline refused); empty is
 * allowed here (an older or automatic subcontractor) and the database refuses emptying a saved one.
 */
describe("contact phone (subcontractor, team)", () => {
  it("stores a Saudi mobile in any form as 9665…", () => {
    for (const v of ["055 123 4567", "+966 0551234567", "00966551234567", "551234567", "٠٥٥١٢٣٤٥٦٧"]) expect(contactPhone.parse(v)).toBe("966551234567");
  });
  it("keeps an international number without its 00", () => {
    expect(contactPhone.parse("00971501234567")).toBe("971501234567");
  });
  it("refuses a landline; empty is null", () => {
    expect(contactPhone.safeParse("0112345678").error?.issues[0].message).toBe("phoneInvalid");
    expect(contactPhone.parse("")).toBeNull();
    expect(contactPhone.parse("  ")).toBeNull();
  });
  it("tells which stored numbers WhatsApp can reach", () => {
    expect(waReachable("966551234567")).toBe(true);
    expect(waReachable(null)).toBe(false);
    expect(waReachable("0112345678")).toBe(false);
    expect(waReachable("009665512345")).toBe(false);
  });
  it("matches a number saved in the older forms", () => {
    expect(phoneForms("966551234567")).toEqual(["966551234567", "00966551234567", "9660551234567", "0551234567"]);
    expect(phoneForms("971501234567")).toEqual(["971501234567", "00971501234567"]);
  });
});
