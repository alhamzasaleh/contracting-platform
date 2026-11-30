import "server-only";
import { siteUrl } from "@/lib/site";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Where the database sends its wake-up call (public.background_hook_config, see
 * supabase/migrations/20270204000001_background_wake.sql): the production origin only —
 * a preview deployment shares the database but must never receive its calls. The site address,
 * else the production address Vercel sets by itself; never "www." (it redirects, and the
 * database's call doesn't follow redirects).
 */
export function backgroundHookUrl(): string | null {
  if (process.env.VERCEL_ENV !== "production") return null;
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = siteUrl() ?? (vercel ? siteUrl(`https://${vercel}`) : null);
  return url ? url.replace(/^https:\/\/www\./, "https://") : null;
}

let told: string | null = null;
let secret: string | null = null;
let reread = 0;

/**
 * Tells the database where the app lives and keeps the shared secret (one call per server
 * instance). Returns the secret, null when unavailable. Never throws.
 */
async function config(): Promise<string | null> {
  const url = backgroundHookUrl();
  if (secret && told === url) return secret;
  try {
    const { data, error } = await createAdminClient().rpc("background_hook_config", { p_url: url });
    if (error) {
      console.error("[background] hook config failed", { code: error.code });
      return null;
    }
    told = url;
    secret = typeof data === "string" && data.length >= 32 ? data : null;
    return secret;
  } catch {
    console.error("[background] hook config failed");
    return null;
  }
}

/** Makes sure the database knows the production address (server start, background work, daily job). */
export async function ensureBackgroundHook(): Promise<void> {
  if (!backgroundHookUrl()) return;
  await config();
}

/**
 * The shared secret the database sends (service role only); null when unavailable.
 * `fresh`: read it again (it may have changed since this server kept it) — at most once a minute,
 * so wrong secrets can't make every call cost a database read.
 */
export async function backgroundSecret(fresh = false): Promise<string | null> {
  if (fresh && Date.now() - reread > 60_000) {
    reread = Date.now();
    secret = null;
  }
  return config();
}
