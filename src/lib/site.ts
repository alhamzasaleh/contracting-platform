import { z } from "zod";
import { clientPhone } from "@/lib/validation/client-phone";
import { waHref } from "@/lib/whatsapp-link";

/**
 * The public site (owner, Nov 2026): lastcoat.sa shows the company, «طلب خدمة» (a request
 * with a suggested survey day) and «تابع مشروعك» (WhatsApp). Pure helpers shared by the
 * page, its form and the server action.
 */

export type SiteService = { code: string; name_ar: string; name_en: string | null };
export type SiteProfile = { id: string; name: string; legal_name: string | null; legal_name_en?: string | null; cr_number: string | null; vat_number: string | null; whatsapp: string | null; phone: string | null; email: string | null; city: string | null; services: SiteService[] };

/** Booking from the site: the settings and the busy times (date + time only) — public.site_booking(). */
export type BookingConfig = {
  cities: string[];
  /** 0 = Sunday … 6 = Saturday */
  work_days: number[];
  day_start: string;
  day_end: string;
  slot_minutes: number;
  days_ahead: number;
  busy: { date: string; time: string }[];
};

export const DEFAULT_BOOKING: Omit<BookingConfig, "busy"> = { cities: [], work_days: [6, 0, 1, 2, 3, 4], day_start: "10:00", day_end: "16:00", slot_minutes: 90, days_ahead: 30 };

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Riyadh's wall clock now, in minutes since midnight, and today's date */
function riyadhNow(now: Date): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  return { date: riyadhToday(now), minutes: minutes(parts) };
}

/** The day's grid: day_start, + slot_minutes …, each ending by day_end. */
export function daySlots(cfg: Pick<BookingConfig, "day_start" | "day_end" | "slot_minutes">): string[] {
  const out: string[] = [];
  for (let m = minutes(cfg.day_start); m + cfg.slot_minutes <= minutes(cfg.day_end); m += cfg.slot_minutes) out.push(hhmm(m));
  return out;
}

/**
 * The open slots per day, as the database decides (private.slot_open): working days only,
 * from an hour from now to days_ahead, and nothing busy (a held request or a booked survey)
 * closer than slot_minutes on the same day.
 */
export function availableSlots(cfg: BookingConfig, now = new Date()): { date: string; times: string[] }[] {
  const { date: today, minutes: nowMin } = riyadhNow(now);
  const grid = daySlots(cfg);
  const out: { date: string; times: string[] }[] = [];
  for (let i = 0; i <= cfg.days_ahead; i++) {
    const date = addDays(today, i);
    if (!cfg.work_days.includes(new Date(`${date}T12:00:00Z`).getUTCDay())) continue;
    const busy = cfg.busy.filter((b) => b.date === date).map((b) => minutes(b.time));
    const times = grid.filter((t) => {
      const m = minutes(t);
      if (i === 0 && m < nowMin + 60) return false;
      return busy.every((b) => Math.abs(b - m) >= cfg.slot_minutes);
    });
    if (times.length) out.push({ date, times });
  }
  return out;
}

export function slotAvailable(cfg: BookingConfig, date: string | null, time: string | null, now = new Date()): boolean {
  if (!date || !time) return false;
  return availableSlots(cfg, now).some((d) => d.date === date && d.times.includes(time));
}

/** Settings → «الحجز من الموقع» (settings.manage). */
export const bookingSettingsSchema = z
  .object({
    cities: z.array(z.string().trim().min(2).max(80)).max(60),
    work_days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    day_start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    day_end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    slot_minutes: z.number().int().min(30).max(300),
    days_ahead: z.number().int().min(1).max(90),
  })
  .strict()
  .refine((v) => minutes(v.day_end) > minutes(v.day_start), { path: ["day_end"], message: "endBeforeStart" })
  .refine((v) => minutes(v.day_end) - minutes(v.day_start) >= v.slot_minutes, { path: ["slot_minutes"], message: "noSlot" })
  .transform((v) => ({ ...v, cities: [...new Set(v.cities)], work_days: [...new Set(v.work_days)].sort() }));

const optionalText = (max: number) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(max).nullable());

export const serviceRequestSchema = z
  .object({
    name: z.string().trim().min(2, "required").max(120),
    phone: clientPhone,
    city: z.string().trim().min(2, "required").max(80),
    district: optionalText(80),
    services: z.array(z.string().regex(/^[a-z0-9-]{1,40}$/)).min(1, "servicesRequired").max(10),
    latitude: z.number().min(-90).max(90).nullable(),
    longitude: z.number().min(-180).max(180).nullable(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "slotRequired"),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "slotRequired"),
    notes: optionalText(1000),
    /** honeypot: a hidden field people never see; bots fill it */
    website: z.string().max(200).optional(),
  })
  .strict()
  .refine((v) => (v.latitude == null) === (v.longitude == null), { path: ["latitude"], message: "pinInvalid" });

export type ServiceRequestInput = z.input<typeof serviceRequestSchema>;

/** The public address (NEXT_PUBLIC_SITE_URL) without a trailing slash, or null — never throws (robots / sitemap work in setup mode too). */
export function siteUrl(raw = process.env.NEXT_PUBLIC_SITE_URL): string | null {
  try {
    const u = raw ? new URL(raw) : null;
    return u && u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** Today in Riyadh as YYYY-MM-DD. */
export function riyadhToday(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
}

/** The database's refusals → the form's messages (keys under "site"). */
export function siteRequestError(message: string): "tooMany" | "slotTaken" | "cityInvalid" | "servicesRequired" | "phoneInvalid" | "error" {
  if (/too many requests/.test(message)) return "tooMany";
  if (/slot taken|invalid date/.test(message)) return "slotTaken";
  if (/invalid city/.test(message)) return "cityInvalid";
  if (/invalid service/.test(message)) return "servicesRequired";
  if (/invalid phone/.test(message)) return "phoneInvalid";
  return "error";
}

/** «تواصل واتساب» / «تابع مشروعك»: the company's own WhatsApp with a ready message, or null when no number is set. */
export function siteWhatsApp(profile: Pick<SiteProfile, "whatsapp" | "phone"> | null, text: string): string | null {
  return waHref(profile?.whatsapp ?? null, text);
}

/** The requests list on the clients page: newest first, open ones on top. */
export function sortRequests<T extends { status: string; created_at: string }>(rows: T[]): T[] {
  const rank = (s: string) => (s === "new" ? 0 : 1);
  return [...rows].sort((a, b) => rank(a.status) - rank(b.status) || b.created_at.localeCompare(a.created_at));
}

/** The footer's company line (owner, Nov 2026): legal name, else the trade name; unified number and VAT number only when set. */
export type SiteCompany = { name: string; nameEn: string | null; cr: string | null; vat: string | null };
export function siteCompany(p: Pick<SiteProfile, "name" | "legal_name" | "legal_name_en" | "cr_number" | "vat_number"> | null): SiteCompany | null {
  if (!p) return null;
  // the legal name in English too (Meta's business verification looks for it on the site)
  return { name: p.legal_name?.trim() || p.name, nameEn: p.legal_name_en?.trim() || null, cr: p.cr_number || null, vat: p.vat_number || null };
}

/** Meta's domain verification for lastcoat.sa (owner, Nov 2026): public/<code>.html holds it, and the site page carries it as a meta tag. */
export const META_DOMAIN_CODE = "e1x7dq67abuwdmhp48jfyp696fv8g6";
