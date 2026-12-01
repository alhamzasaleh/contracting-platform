"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import type { ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import { markReadOnWhatsApp, sendText, whatsappConfigured } from "@/lib/notifications/whatsapp";
import { rateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const replySchema = z.object({ thread: z.uuid(), body: z.string().trim().min(1).max(4000) }).strict();

/**
 * A staff reply from the inbox (inbox.manage). WhatsApp takes free text only within 24 hours of the
 * client's last message: the database says whether that window is open (checked as the user),
 * the message goes to Meta, and only then the server keeps it in the user's name — a refused
 * message never shows as sent, and nobody can record one that didn't go out.
 */
export async function replyWhatsApp(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "inbox.manage")) return { ok: false, error: "noAccess" };
  const parsed = replySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  if (!whatsappConfigured()) return { ok: false, error: "notConnected" };
  const limit = await rateLimit(`wa:reply:${session.userId}`, 60, 600);
  if (limit !== "ok") return { ok: false, error: limit === "limited" ? "rateLimited" : "sendFailed" };
  const supabase = await createClient();
  const { data: target, error } = await supabase.rpc("wa_reply_target", { p_thread: parsed.data.thread });
  if (error || !target) return { ok: false, error: error?.code === "42501" ? "noAccess" : "sendFailed" };
  if (!target.open) return { ok: false, error: "windowClosed" };
  const r = await sendText(target.phone, parsed.data.body);
  if (!r.ok) {
    // 131047 = more than 24 hours since his last message (Meta's own clock)
    console.error("[inbox] reply not sent", { error: r.error });
    return { ok: false, error: /_131047$/.test(r.error) ? "windowClosed" : "sendFailed" };
  }
  // kept by the server (users can't record a reply that didn't go out), in the writer's name
  const { error: e } = await createAdminClient().rpc("wa_record_reply", { p_thread: parsed.data.thread, p_user: session.userId, p_body: parsed.data.body, p_wa_id: r.waId ?? `local:${crypto.randomUUID()}` });
  if (e) console.error("[inbox] reply sent but not kept", { code: e.code });
  revalidatePath("/inbox");
  return { ok: true };
}

/** Opening a conversation: nothing unread, and the client's phone shows it as read. */
export async function markThreadRead(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "inbox.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ thread: z.uuid() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { data, error } = await (await createClient()).rpc("wa_mark_read", { p_thread: parsed.data.thread });
  if (error) return { ok: false, error: error.code === "42501" ? "noAccess" : "error" };
  if (data) after(() => markReadOnWhatsApp(data));
  return { ok: true };
}
