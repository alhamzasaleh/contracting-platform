import { timingSafeEqual } from "node:crypto";
import { after, NextResponse } from "next/server";
import { runBackground } from "@/lib/background";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseWebhook, verifyMetaSignature } from "@/lib/whatsapp/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Meta's WhatsApp webhook for the company's Cloud API number (the inbox, owner Dec 2026).
 *  GET  — Meta checks the callback once: our verify token back → its challenge.
 *  POST — clients' messages and our messages' states, signed with the app secret
 *         (WHATSAPP_APP_SECRET); anything unsigned is refused. Nothing personal is logged.
 */
async function verifyToken(): Promise<string | null> {
  try {
    const { data } = await createAdminClient().rpc("auth_hook_secret", { p_name: "wa_webhook" });
    return (data as string | null) ?? null;
  } catch {
    return null;
  }
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("hub.verify_token") ?? "";
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  const expected = await verifyToken();
  if (url.searchParams.get("hub.mode") !== "subscribe" || !expected || !same(token, expected) || !/^[\w-]{1,200}$/.test(challenge)) {
    return new NextResponse("forbidden", { status: 403 });
  }
  return new NextResponse(challenge, { status: 200, headers: { "content-type": "text/plain", "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return new NextResponse("not configured", { status: 503 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return new NextResponse("too large", { status: 413 });
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), secret)) return new NextResponse("invalid signature", { status: 401 });
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new NextResponse("invalid payload", { status: 400 });
  }
  const { messages, statuses } = parseWebhook(payload);
  const admin = createAdminClient();
  // a number that isn't ours in the app's settings: said once per delivery (no personal data)
  const ours = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (ours && [...messages, ...statuses].some((m) => m.phoneId !== ours)) console.error("[whatsapp] webhook for another number id");
  for (const m of messages) {
    const { error } = await admin.rpc("wa_inbound", {
      p_phone_id: m.phoneId,
      p_from: m.from,
      p_name: m.name,
      p_wa_id: m.waId,
      p_kind: m.kind,
      p_body: m.body,
      p_media: m.media,
      p_reply_to: m.replyTo,
      p_at: m.at,
    });
    // a failure makes Meta deliver it again (it retries for days); a repeat is ignored by its id
    if (error) {
      console.error("[whatsapp] inbound not kept", { code: error.code });
      return new NextResponse("retry", { status: 500 });
    }
  }
  for (const s of statuses) {
    const { error } = await admin.rpc("wa_status", { p_phone_id: s.phoneId, p_wa_id: s.waId, p_status: s.status, p_error: s.error, p_recipient: s.recipient, p_at: s.at });
    if (error) console.error("[whatsapp] status not kept", { code: error.code });
  }
  // files are copied from what the database still lacks (retried later if this fails); the bell's
  // push / WhatsApp deliveries go with the background run
  if (messages.length) after(runBackground);
  return NextResponse.json({ ok: true });
}
