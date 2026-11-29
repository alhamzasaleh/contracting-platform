import "server-only";
import { cache } from "react";
import type { SiteProfile } from "@/lib/site";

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
