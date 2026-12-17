import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { flushWhatsApp } from "@/lib/notifications/flush";
import { flushPush } from "@/lib/notifications/push";
import { runQoyodSync } from "@/lib/qoyod/sync";
import { ensureBackgroundHook } from "@/lib/background-hook";
import { readPendingPins } from "@/lib/geo-pins";
import { autoConfirmStages } from "@/lib/background";
import { fetchPendingMedia } from "@/lib/whatsapp/media";
import { ensureWaWebhook } from "@/lib/whatsapp/subscribe";
import { ensureWaTemplates } from "@/lib/whatsapp/ensure-templates";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Daily job (Vercel Cron, see vercel.json): reminders (late payments, expiring
 * documents, pending approvals, project delays / budget / losses / missed visits), queued push and WhatsApp messages, clients' short map links still to read, and the Qoyod queue.
 * Vercel sends `Authorization: Bearer $CRON_SECRET`; anything else is refused.
 */
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (!secret || auth.length !== expected.length || !timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const admin = createAdminClient();
  // stages past their remark period: received, payments requested (before the reminders and the queues)
  await autoConfirmStages();
  const { data: reminders, error } = await admin.rpc("run_daily_reminders");
  if (error) console.error("[cron] reminders failed", { code: error.code });
  const { error: priceError } = await admin.rpc("run_price_reminders");
  if (priceError) console.error("[cron] price reminders failed", { code: priceError.code });
  // transfer receipts from client pages still waiting for finance (1, 3, 7 days)
  // clients whose payment is late: one WhatsApp reminder per step (3 / 7 / 14 / 30 days)
  const { error: clientError } = await admin.rpc("run_client_reminders");
  if (clientError) console.error("[cron] client reminders failed", { code: clientError.code });
  const { error: transferError } = await admin.rpc("run_transfer_reminders");
  if (transferError) console.error("[cron] transfer reminders failed", { code: transferError.code });
  // the subcontractors' payday (piece 4d): one notice at 08:00 Riyadh with what is paid today and what is late
  const { error: subPaydayError } = await admin.rpc("run_sub_payday");
  if (subPaydayError) console.error("[cron] subcontractor payday failed", { code: subPaydayError.code });
  // warranty requests forwarded to a subcontractor with no answer after two working days (piece 4هـ-1): one reminder to staff
  const { error: fwdError } = await admin.rpc("run_maintenance_forward_reminders");
  if (fwdError) console.error("[cron] maintenance forward reminders failed", { code: fwdError.code });
  // the owner's advances to himself (piece 5د-2): on the back-by day, then 7 / 30 days after (else 30 / 60 / 90) — the owner only
  const { error: ownerError } = await admin.rpc("run_owner_reminders");
  if (ownerError) console.error("[cron] owner reminders failed", { code: ownerError.code });
  // a subcontractor's page link ending in 7 days while he still has something to follow there (piece 4ح): staff only
  const { error: linkError } = await admin.rpc("run_sub_link_reminders");
  if (linkError) console.error("[cron] subcontractor link reminders failed", { code: linkError.code });
  // clients' short map links still to read run alongside (≤ 25 s), never ahead of the Qoyod queue
  const pins = readPendingPins({ orgId: null, limit: 50, budgetMs: 25_000 });
  await Promise.allSettled([flushWhatsApp(200), flushPush(200), ensureBackgroundHook(), fetchPendingMedia(50), ensureWaWebhook(), ensureWaTemplates()]);
  const qoyod = await runQoyodSync(50);
  await pins;
  return NextResponse.json({ reminders: reminders ?? 0, qoyod });
}
