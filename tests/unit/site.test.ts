import { describe, expect, it } from "vitest";
import { dateAllowed, dateRange, siteUrl, serviceRequestSchema, siteRequestError, siteWhatsApp, sortRequests } from "@/lib/site";
import { companySchema, whatsappDigits } from "@/lib/validation/company";

/* The public site (owner, Nov 2026): «طلب خدمة», «تابع مشروعك» and the company's WhatsApp. */

const base = { name: "فهد", phone: "0551110022", city: "الرياض", district: "", services: ["gypsum"], latitude: null, longitude: null, date: "", period: "", notes: "", website: "" };

describe("service request form", () => {
  it("normalises the phone and empties to null", () => {
    const r = serviceRequestSchema.parse(base);
    expect(r).toMatchObject({ phone: "966551110022", district: null, date: null, period: null, notes: null });
  });
  it("needs a name, a city and at least one service", () => {
    const r = serviceRequestSchema.safeParse({ ...base, name: " ", city: "", services: [] });
    expect(r.success).toBe(false);
    const paths = r.success ? [] : r.error.issues.map((i) => i.path[0]);
    expect(paths).toEqual(expect.arrayContaining(["name", "city", "services"]));
  });
  it("refuses a half pin, unknown fields and odd service codes", () => {
    expect(serviceRequestSchema.safeParse({ ...base, latitude: 24.8 }).success).toBe(false);
    expect(serviceRequestSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(serviceRequestSchema.safeParse({ ...base, services: ["<script>"] }).success).toBe(false);
  });
  it("accepts Arabic digits in the phone", () => {
    expect(serviceRequestSchema.parse({ ...base, phone: "٠٥٥١١١٠٠٢٢" }).phone).toBe("966551110022");
  });
});

describe("survey day", () => {
  const now = new Date("2026-11-29T21:30:00Z"); // 00:30 on 30 Nov in Riyadh
  it("runs from today in Riyadh to 60 days ahead", () => {
    expect(dateRange(now)).toEqual({ min: "2026-11-30", max: "2027-01-29" });
  });
  it("allows no day, refuses yesterday and beyond the range", () => {
    expect(dateAllowed(null, now)).toBe(true);
    expect(dateAllowed("2026-11-30", now)).toBe(true);
    expect(dateAllowed("2026-11-29", now)).toBe(false);
    expect(dateAllowed("2027-01-30", now)).toBe(false);
  });
});

describe("database refusals", () => {
  it("map to the form's messages", () => {
    expect(siteRequestError("too many requests")).toBe("tooMany");
    expect(siteRequestError("invalid date")).toBe("dateInvalid");
    expect(siteRequestError("invalid service")).toBe("servicesRequired");
    expect(siteRequestError("invalid phone")).toBe("phoneInvalid");
    expect(siteRequestError("connection reset")).toBe("error");
  });
});

describe("company WhatsApp", () => {
  it("is stored as digits in international form", () => {
    expect(whatsappDigits("+966 55 297 2200")).toBe("966552972200");
    expect(whatsappDigits("0552972200")).toBe("966552972200");
    expect(whatsappDigits("00966552972200")).toBe("966552972200");
    expect(whatsappDigits("+966 0552972200")).toBe("966552972200");
    expect(whatsappDigits("+971 50 123 4567")).toBe("971501234567");
  });
  it("is optional in the company form and refused when it isn't a number", () => {
    const ok = { name: "Last Coat", legal_name: "", cr_number: "", vat_number: "", phone: "", email: "", city: "", address: "", signatory_name: "", signatory_title: "" };
    expect(companySchema.parse({ ...ok, whatsapp: "" }).whatsapp).toBeNull();
    expect(companySchema.parse({ ...ok, whatsapp: "+966552972200" }).whatsapp).toBe("966552972200");
    expect(companySchema.safeParse({ ...ok, whatsapp: "12" }).success).toBe(false);
    // a landline can't receive WhatsApp
    expect(companySchema.safeParse({ ...ok, whatsapp: "0112345678" }).success).toBe(false);
  });
  it("makes the site's WhatsApp links only when a number is set", () => {
    expect(siteWhatsApp({ whatsapp: "966552972200", phone: null }, "مرحبا")).toBe(`https://wa.me/966552972200?text=${encodeURIComponent("مرحبا")}`);
    expect(siteWhatsApp({ whatsapp: null, phone: "966112345678" }, "x")).toBeNull();
    expect(siteWhatsApp(null, "x")).toBeNull();
  });
});

describe("requests list", () => {
  it("puts open requests first, newest first", () => {
    const rows = [
      { id: "a", status: "confirmed", created_at: "2026-11-29T10:00:00Z" },
      { id: "b", status: "new", created_at: "2026-11-20T10:00:00Z" },
      { id: "c", status: "new", created_at: "2026-11-28T10:00:00Z" },
      { id: "d", status: "rejected", created_at: "2026-11-27T10:00:00Z" },
    ];
    expect(sortRequests(rows).map((r) => r.id)).toEqual(["c", "b", "a", "d"]);
  });
});

describe("public address", () => {
  it("is an https origin or nothing", () => {
    expect(siteUrl("https://lastcoat.sa/")).toBe("https://lastcoat.sa");
    expect(siteUrl("http://lastcoat.sa")).toBeNull();
    expect(siteUrl("not a url")).toBeNull();
    expect(siteUrl(undefined)).toBeNull();
  });
});
