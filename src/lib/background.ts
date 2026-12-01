import "server-only";
import { ensureBackgroundHook } from "@/lib/background-hook";
import { flushWhatsApp } from "@/lib/notifications/flush";
import { flushPush } from "@/lib/notifications/push";
import { runQoyodSync } from "@/lib/qoyod/sync";
import { fetchPendingMedia } from "@/lib/whatsapp/media";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Stages whose deadline (two working days after the notice, fixed when sent) passed without the
 * client's remarks are taken as received and their payments requested (owner, Nov 2026). No hourly
 * job: it runs when a page reads the project (client page, project / contract pages and list, home,
 * reports) and in the daily job. Never throws.
 */
export async function autoConfirmStages(): Promise<void> {
  try {
    const { error } = await createAdminClient().rpc("auto_confirm_stages");
    if (error) console.error("[stages] auto confirm failed", { code: error.code });
  } catch {
    // unreachable database: the next run catches up
  }
}

/** Work done after the response (via `after()`): WhatsApp messages, device push, the Qoyod queue and clients' files still to copy. */
export async function runBackground(size?: number): Promise<void> {
  await Promise.allSettled([flushWhatsApp(size), flushPush(size), runQoyodSync(), ensureBackgroundHook(), fetchPendingMedia()]);
}
