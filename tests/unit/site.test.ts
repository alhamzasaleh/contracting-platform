import { describe, expect, it } from "vitest";
import { availableSlots, bookingSettingsSchema, daySlots, slotAvailable, siteUrl, type BookingConfig, serviceRequestSchema, siteRequestError, siteWhatsApp, sortRequests, siteCompany } from "@/lib/site";
import { companySchema, whatsappDigits } from "@/lib/validation/company";

/* The public site (owner, Nov 2026): «طلب خدمة», «تابع مشروعك» and the company's WhatsApp. */

const base = { name: "فهد", phone: "0551110022", city: "الرياض", district: "", services: ["gypsum"], latitude: null, longitude: null, date: "2026-11-30", time: "10:00", notes: "", website: "" };

describe("service request form", () => {
  it("normalises the phone and empties to null", () => {
    const r = serviceRequestSchema.parse(base);
    expect(r).toMatchObject({ phone: "966551110022", district: null, date: "2026-11-30", time: "10:00", notes: null });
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

describe("survey slots (mirror of private.slot_open)", () => {
  const cfg: BookingConfig = { cities: [], work_days: [6, 0, 1, 2, 3, 4], day_start: "10:00", day_end: "16:00", slot_minutes: 90, days_ahead: 30, busy: [] };
  // Sunday 29 Nov 2026, 12:20 in Riyadh
  const now = new Date("2026-11-29T09:20:00Z");
  it("the day's grid: 10:00, 11:30, 13:00, 14:30 (the last ends by 16:00)", () => {
    expect(daySlots(cfg)).toEqual(["10:00", "11:30", "13:00", "14:30"]);
    expect(daySlots({ ...cfg, slot_minutes: 120 })).toEqual(["10:00", "12:00", "14:00"]);
  });
  it("today only from an hour ahead; no Fridays; up to days_ahead", () => {
    const s = availableSlots(cfg, now);
    expect(s[0]).toEqual({ date: "2026-11-29", times: ["14:30"] });
    expect(s.some((d) => d.date === "2026-12-04")).toBe(false); // Friday
    expect(s.at(-1)!.date <= "2026-12-29").toBe(true);
  });
  it("a busy time closes every slot closer than the gap; exactly the gap stays open", () => {
    const s = availableSlots({ ...cfg, busy: [{ date: "2026-11-30", time: "11:30" }, { date: "2026-12-01", time: "12:15" }] }, now);
    expect(s.find((d) => d.date === "2026-11-30")!.times).toEqual(["10:00", "13:00", "14:30"]);
    expect(s.find((d) => d.date === "2026-12-01")!.times).toEqual(["10:00", "14:30"]);
  });
  it("a full day disappears from the list", () => {
    const busy = ["10:00", "11:30", "13:00", "14:30"].map((time) => ({ date: "2026-11-30", time }));
    expect(availableSlots({ ...cfg, busy }, now).some((d) => d.date === "2026-11-30")).toBe(false);
    expect(slotAvailable({ ...cfg, busy }, "2026-11-30", "10:00", now)).toBe(false);
    expect(slotAvailable(cfg, "2026-11-30", "10:00", now)).toBe(true);
    expect(slotAvailable(cfg, "2026-11-30", "10:30", now)).toBe(false);
  });
  it("settings: end after start, room for one visit, cities without repeats", () => {
    const ok = { cities: ["الرياض", "الرياض", "الخرج"], work_days: [0, 6, 6], day_start: "10:00", day_end: "16:00", slot_minutes: 90, days_ahead: 30 };
    expect(bookingSettingsSchema.parse(ok)).toMatchObject({ cities: ["الرياض", "الخرج"], work_days: [0, 6] });
    expect(bookingSettingsSchema.safeParse({ ...ok, day_end: "09:00" }).success).toBe(false);
    expect(bookingSettingsSchema.safeParse({ ...ok, day_end: "10:30" }).success).toBe(false);
  });
});

describe("database refusals", () => {
  it("map to the form's messages", () => {
    expect(siteRequestError("too many requests")).toBe("tooMany");
    expect(siteRequestError("slot taken")).toBe("slotTaken");
    expect(siteRequestError("invalid city")).toBe("cityInvalid");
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

describe("company details in the footer", () => {
  it("legal name first, else the trade name; numbers only when set", () => {
    expect(siteCompany({ name: "Last Coat", legal_name: "مؤسسة لاست كوت", cr_number: "7012345678", vat_number: null })).toEqual({ name: "مؤسسة لاست كوت", nameEn: null, cr: "7012345678", vat: null });
    expect(siteCompany({ name: "Last Coat", legal_name: "  ", cr_number: null, vat_number: "310123456700003" })).toEqual({ name: "Last Coat", nameEn: null, cr: null, vat: "310123456700003" });
    // the legal name in English (Meta's business verification looks for it on the site)
    expect(siteCompany({ name: "Last Coat", legal_name: "مؤسسة لاست كوت", legal_name_en: " Last Coat Establishment ", cr_number: "7012345678", vat_number: null })).toMatchObject({ nameEn: "Last Coat Establishment" });
    expect(siteCompany(null)).toBeNull();
  });
});
