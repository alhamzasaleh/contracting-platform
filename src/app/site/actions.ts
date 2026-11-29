"use server";

import { after } from "next/server";
import type { ActionResult } from "@/lib/actions";
import { runBackground } from "@/lib/background";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { serviceRequestSchema, siteRequestError } from "@/lib/site";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadSiteBooking, loadSiteProfile } from "@/lib/site-server";

/**
 * «طلب خدمة» from the public site. Validated here and again by the database; per-IP rate
 * limited (5 an hour); the hidden «website» field filled = a bot → answered as if saved,
 * nothing stored. Nothing about the request is ever read back to the visitor.
 */
export async function submitServiceRequest(input: unknown): Promise<ActionResult<{ number: string }>> {
  const parsed = serviceRequestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid", fieldErrors: Object.fromEntries([...parsed.error.issues].reverse().map((i) => [String(i.path[0]), i.message])) };
  }
  const v = parsed.data;
  if (v.website) return { ok: true, data: { number: "" } };

  const ip = await clientIp();
  if ((await rateLimit(`site:request:${ip}`, 5, 3600)) !== "ok") return { ok: false, error: "rateLimited" };
  if ((await rateLimit(`site:request:day:${ip}`, 8, 86400)) !== "ok") return { ok: false, error: "rateLimited" };

  const profile = await loadSiteProfile();
  if (!profile) return { ok: false, error: "error" };
  // the same rules the database applies (it checks again, under a lock)
  const booking = await loadSiteBooking(profile.id);
  if (booking.cities.length && !booking.cities.includes(v.city)) return { ok: false, error: "invalid", fieldErrors: { city: "cityInvalid" } };
  // the slot itself is decided by the database only, under a lock — it knows the visitor's own
  // open request (sending again, or after a dropped connection, keeps his time)
  const { data, error } = await createAdminClient().rpc("submit_service_request", {
    p_org: profile.id,
    p_name: v.name,
    p_phone: v.phone,
    p_city: v.city,
    p_district: v.district,
    p_services: v.services,
    p_latitude: v.latitude == null ? null : Math.round(v.latitude * 1e6) / 1e6,
    p_longitude: v.longitude == null ? null : Math.round(v.longitude * 1e6) / 1e6,
    p_date: v.date,
    p_time: v.time,
    p_notes: v.notes,
  });
  if (error) {
    const key = siteRequestError(error.message);
    if (key === "error") console.error("[site] request failed", { code: error.code });
    if (key === "error" || key === "tooMany" || key === "slotTaken") return { ok: false, error: key };
    return { ok: false, error: "invalid", fieldErrors: { [key === "cityInvalid" ? "city" : key === "phoneInvalid" ? "phone" : "services"]: key } };
  }
  after(runBackground);
  return { ok: true, data: { number: String(data) } };
}
