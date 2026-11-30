/**
 * Server start: tell the database where the production app lives, so its wake-up call after a
 * notification (supabase/migrations/20270204000001_background_wake.sql) works from the first
 * request, not only after some background work ran. Never delays the start (not awaited).
 */
export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.VERCEL_ENV !== "production") return;
  void import("@/lib/background-hook").then((m) => m.ensureBackgroundHook()).catch(() => undefined);
}
