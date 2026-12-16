/**
 * His page link's state on his card (piece 4b, Abdulaziz's sheet, Dec 2026): valid 90 days, extended by
 * the database with every movement on his account. Pure: the database sets `expires_at` (Riyadh midnight
 * after the last day).
 */
import { riyadhDay } from "@/lib/inbox";

/** «ينتهي رابطه خلال n يوم» this many days ahead while he has something to follow there — the bell's own rule (4ح) */
export const SUB_LINK_SOON = 7;

export type SubLinkState = { kind: "none" | "active" | "soon" | "expired"; until: string | null; days: number };

const DAY = 86_400_000;

/** piece 4ح: «مدّد الرابط 90 يوم» runs to the end of the 90th day from today — the database's `private.sub_link_end` */
export const SUB_LINK_DAYS = 90;
/** the last day a link extended today opens (Riyadh) */
export const subLinkMaxUntil = (now: Date) => riyadhDay(new Date(Date.parse(`${riyadhDay(now.toISOString())}T00:00:00Z`) + SUB_LINK_DAYS * DAY).toISOString());
/** already at its longest: extending would change nothing (the button says so) */
export const subLinkAtMax = (until: string | null, now: Date) => !!until && until >= subLinkMaxUntil(now);
/** `expires_at` of a link whose last day is `until` (Riyadh midnight after it) */
export const subLinkExpiry = (until: string) => new Date(Date.parse(`${until}T00:00:00+03:00`) + DAY).toISOString();

/** `hasActive` = he has something to follow there: a running agreement or money left between us (the bell's rule) */
export function subLinkState(link: { expires_at: string } | null, now: Date, hasActive: boolean): SubLinkState {
  if (!link) return { kind: "none", until: null, days: 0 };
  const exp = new Date(link.expires_at).getTime();
  const until = riyadhDay(new Date(exp - 1).toISOString());
  if (now.getTime() >= exp) return { kind: "expired", until, days: 0 };
  const today = riyadhDay(now.toISOString());
  const days = Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
  return { kind: hasActive && days <= SUB_LINK_SOON ? "soon" : "active", until, days };
}

/** His warranty on a project (piece 4c): the database's {months, handover_on, ends_on} (null = none). */
export type SubWarrantyRow = { months: number; handover_on: string | null; ends_on: string | null };

/** the line to show: before the handover / running to its end (the client's own date) / ended. `today` = Riyadh day */
export function subWarranty(w: SubWarrantyRow | null | undefined, today: string) {
  if (!w || !(w.months > 0)) return null;
  if (!w.handover_on || !w.ends_on) return { kind: "before" as const, months: w.months, from: null, until: null };
  return { kind: today > w.ends_on ? ("ended" as const) : ("running" as const), months: w.months, from: w.handover_on, until: w.ends_on };
}

/**
 * Who did the works on a project, for a repair (piece 4c, Munira): an agreement with work recorded, or
 * still running — never one closed with nothing done (a team booked then replaced). One line each.
 */
export function workedOn(rows: { subcontractor_number: string; name: string; scope?: string | null; status: string; done_m2: number | null; done_percent: number | null }[]) {
  const seen = new Map<string, { number: string; name: string; scope?: string }>();
  for (const r of rows)
    if (r.status === "active" || Number(r.done_m2 ?? 0) > 0 || Number(r.done_percent ?? 0) > 0) {
      const had = seen.get(r.subcontractor_number);
      // what he did, so the owner knows who a «crack in the ceiling» is for (Sara): his scopes on the project
      const scope = [had?.scope, r.scope?.trim()].filter(Boolean).join("، ") || undefined;
      seen.set(r.subcontractor_number, { number: r.subcontractor_number, name: r.name, ...(scope ? { scope } : {}) });
    }
  return [...seen.values()];
}
