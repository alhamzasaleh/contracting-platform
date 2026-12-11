/**
 * Server start: tell the database where the production app lives, so its wake-up call after a
 * notification (supabase/migrations/20270204000001_background_wake.sql) works from the first
 * request, not only after some background work ran; and register the WhatsApp inbox webhook with
 * Meta. Never delays the start (not awaited).
 */
export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.VERCEL_ENV !== "production") return;
  void import("@/lib/background-hook").then((m) => m.ensureBackgroundHook()).catch(() => undefined);
  // the inbox's webhook at Meta (registered by itself once the app id + secret are set)
  void import("@/lib/whatsapp/subscribe").then((m) => m.ensureWaWebhook()).catch(() => undefined);
  // templates defined in the code but not yet on Meta are created (Meta then reviews them)
  void import("@/lib/whatsapp/ensure-templates").then((m) => m.ensureWaTemplates()).catch(() => undefined);
}
