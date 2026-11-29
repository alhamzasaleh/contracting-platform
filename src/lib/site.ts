import { z } from "zod";
import { clientPhone } from "@/lib/validation/client-phone";
import { waHref } from "@/lib/whatsapp-link";

/**
 * The public site (owner, Nov 2026): lastcoat.sa shows the company, «طلب خدمة» (a request
 * with a suggested survey day) and «تابع مشروعك» (WhatsApp). Pure helpers shared by the
 * page, its form and the server action.
 */

export type SiteService = { code: string; name_ar: string; name_en: string | null };
export type SiteProfile = { id: string; name: string; whatsapp: string | null; phone: string | null; email: string | null; city: string | null; services: SiteService[] };

export const PERIODS = ["morning", "afternoon", "evening"] as const;
export type Period = (typeof PERIODS)[number];

/** How far ahead a visitor may suggest the survey day (the database allows the same). */
export const MAX_DAYS_AHEAD = 60;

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
    date: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateInvalid").nullable()),
    period: z.preprocess((v) => (v === "" ? null : v), z.enum(PERIODS).nullable()),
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

/** Days the visitor may pick: today … today + MAX_DAYS_AHEAD (Riyadh). */
export function dateRange(now = new Date()): { min: string; max: string } {
  const min = riyadhToday(now);
  const d = new Date(`${min}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + MAX_DAYS_AHEAD);
  return { min, max: d.toISOString().slice(0, 10) };
}

export function dateAllowed(date: string | null, now = new Date()): boolean {
  if (!date) return true;
  const { min, max } = dateRange(now);
  return date >= min && date <= max;
}

/** The database's refusals → the form's messages (keys under "site"). */
export function siteRequestError(message: string): "tooMany" | "dateInvalid" | "servicesRequired" | "phoneInvalid" | "error" {
  if (/too many requests/.test(message)) return "tooMany";
  if (/invalid date/.test(message)) return "dateInvalid";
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
