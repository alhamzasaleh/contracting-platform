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

describe("review fixes (Sara / Munira)", () => {
  it("a stored 9660… isn't reachable (message_to drops it)", () => {
    expect(waReachable("96605512345678")).toBe(false);
  });
  it("an old landline opens in the form as it is, never with a + in front of its 0", async () => {
    const { phoneForInput } = await import("@/lib/validation/client-phone");
    expect(phoneForInput("0114567890")).toBe("0114567890");
    expect(phoneForInput("971501234567")).toBe("+971501234567");
  });
  it("tells a missing number from one WhatsApp can't reach", async () => {
    const { phoneProblem } = await import("@/lib/validation/client-phone");
    expect(phoneProblem(null)).toBe("none");
    expect(phoneProblem("0114567890")).toBe("unreachable");
    expect(phoneProblem("966551234567")).toBe(null);
  });
});

describe("what the save sends (Sara: an old number never blocks another edit)", () => {
  it("a valid number is saved normalized", async () => {
    const { phoneToSave } = await import("@/lib/validation/client-phone");
    expect(phoneToSave("055 123 4567", null, true)).toEqual({ ok: true, phone: "966551234567" });
  });
  it("the stored landline sent back unchanged is kept as it is (not written)", async () => {
    const { phoneToSave } = await import("@/lib/validation/client-phone");
    expect(phoneToSave("0114567890", "0114567890", false)).toEqual({ ok: true, phone: undefined });
  });
  it("a landline typed now is refused", async () => {
    const { phoneToSave } = await import("@/lib/validation/client-phone");
    expect(phoneToSave("0114567890", "966551234567", false)).toEqual({ ok: false, error: "phoneInvalid" });
  });
  it("a new subcontractor needs one; an older one without may stay without", async () => {
    const { phoneToSave } = await import("@/lib/validation/client-phone");
    expect(phoneToSave("", null, true)).toEqual({ ok: false, error: "required" });
    expect(phoneToSave("", null, false)).toEqual({ ok: true, phone: null });
  });
});
