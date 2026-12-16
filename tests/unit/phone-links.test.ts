import { describe, expect, it } from "vitest";
import { waPhone, waHref } from "@/lib/whatsapp-link";
import { telHref } from "@/lib/phone-display";

// Sara, round 2 of piece 4 (Dec 2026): a landline opened wa.me/0114567890 and tel:+0114567890
describe("WhatsApp only to a number WhatsApp can reach", () => {
  it("a landline kept as typed gets no WhatsApp link", () => {
    expect(waPhone("0114567890")).toBeNull();
    expect(waHref("0114567890", "x")).toBeNull();
  });
  it("966 + a local 0: the older «+966 05…» form reads as the mobile; anything else isn't a number (Munira)", () => {
    expect(waPhone("9660551234567")).toBe("966551234567");
    expect(waPhone("+966 0551234567")).toBe("966551234567");
    expect(waPhone("96601145678")).toBeNull();
  });
  it("00 + country code reads as the number", () => {
    expect(waPhone("00966551234567")).toBe("966551234567");
    expect(waPhone("00447700900123")).toBe("447700900123");
  });
  it("a mobile and an international number as before", () => {
    expect(waPhone("0551234567")).toBe("966551234567");
    expect(waPhone("447700900123")).toBe("447700900123");
  });
});

describe("tel: link", () => {
  it("a stored international number gets its +", () => {
    expect(telHref("966551234567")).toBe("tel:+966551234567");
  });
  it("a landline kept as typed is dialled as typed", () => {
    expect(telHref("0114567890")).toBe("tel:0114567890");
  });
  it("nothing to dial", () => {
    expect(telHref(null)).toBeNull();
    expect(telHref("")).toBeNull();
  });
});

describe("a duplicate number in the schedule's team dialog (Munira)", async () => {
  const React = await import("react");
  const { render } = await import("./helpers/render");
  const { SubPhoneNotes } = await import("@/components/subcontractors/sub-phone-field");
  const check = { phone: "0551112222", setPhone() {}, dup: { number: "SC-2026-001", name: "مؤسسة الإتقان" }, failed: null, typedProblem: false, storedProblem: null, quiet: true };
  it("links his page only for who may open it", () => {
    expect(render(React.createElement(SubPhoneNotes, { check, linkable: true }))).toContain('href="/projects/subcontractors/SC-2026-001"');
    const plain = render(React.createElement(SubPhoneNotes, { check, linkable: false }));
    expect(plain).toContain("مؤسسة الإتقان");
    expect(plain).not.toContain("/projects/subcontractors/");
  });
});
