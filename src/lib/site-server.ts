import "server-only";
import { cache } from "react";
import { DEFAULT_BOOKING, type BookingConfig, type SiteProfile } from "@/lib/site";

/** The public site's facts (name, WhatsApp, active services) — service role, one organization today. */
export const loadSiteProfile = cache(async (): Promise<SiteProfile | null> => {
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { data, error } = await createAdminClient().rpc("site_profile");
    if (error || !data || typeof data !== "object") return null;
    return data as SiteProfile;
  } catch {
    return null;
  }
});

/** Booking settings + busy times (date and time only) for the open slots — service role. */
export async function loadSiteBooking(orgId: string): Promise<BookingConfig> {
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { data, error } = await createAdminClient().rpc("site_booking", { p_org: orgId });
    if (error || !data || typeof data !== "object") return { ...DEFAULT_BOOKING, busy: [] };
    const d = data as Partial<BookingConfig>;
    return { ...DEFAULT_BOOKING, ...d, busy: d.busy ?? [] } as BookingConfig;
  } catch {
    return { ...DEFAULT_BOOKING, busy: [] };
  }
}
