import "server-only";
import { ensureBackgroundHook } from "@/lib/background-hook";
import { flushWhatsApp } from "@/lib/notifications/flush";
import { flushPush } from "@/lib/notifications/push";
import { runQoyodSync } from "@/lib/qoyod/sync";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Stages whose notice passed its period (24 hours) without the client's remarks are taken as
 * received and their payments requested (owner, Nov 2026). Runs hourly in the database where pg_cron
 * exists; here as the fallback (background runs, the daily job, the client page). Never throws.
 */
export async function autoConfirmStages(): Promise<void> {
  try {
    const { error } = await createAdminClient().rpc("auto_confirm_stages");
    if (error) console.error("[stages] auto confirm failed", { code: error.code });
  } catch {
    // unreachable database: the next run catches up
  }
}

/** Work done after the response (via `after()`): WhatsApp messages, device push and the Qoyod queue. */
export async function runBackground(size?: number): Promise<void> {
  // first, so the notifications it raises go out in this same run
  await autoConfirmStages();
  await Promise.allSettled([flushWhatsApp(size), flushPush(size), runQoyodSync(), ensureBackgroundHook()]);
}
