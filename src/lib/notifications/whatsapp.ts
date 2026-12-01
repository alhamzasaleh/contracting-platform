import "server-only";
import { whatsappOtpPayload } from "./whatsapp-payload";

import { templateMessage, type WaTemplateName } from "@/lib/whatsapp/templates";

/**
 * WhatsApp Business Cloud API sender (§3.18). Active only when the company's number is connected:
 * WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in the server environment. Every message is one of
 * the approved templates in src/lib/whatsapp/templates.ts.
 */
export const whatsappConfigured = () => Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);

/** Send template `name` (values in order; `link` = the button's number/token, never logged). */
export async function sendTemplate(phone: string, name: WaTemplateName, values: readonly string[], link?: string): Promise<{ ok: true; waId: string | null } | { ok: false; error: string }> {
  if (!whatsappConfigured()) return { ok: false, error: "not_configured" };
  let body: string;
  try {
    body = JSON.stringify(templateMessage(phone, name, values, link));
  } catch {
    return { ok: false, error: "bad_values" };
  }
  return postMessage(body);
}

/** POST one message; Meta's message id on success, its error code only on failure (never the body). */
async function postMessage(body: string): Promise<{ ok: true; waId: string | null } | { ok: false; error: string }> {
  const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID!)}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res) return { ok: false, error: "network" };
  if (!res.ok) {
    // e.g. 132001 = template not approved yet, 131047 = more than 24 hours since his last message
    const code = await res.json().then((j: { error?: { code?: number } }) => j?.error?.code).catch(() => undefined);
    return { ok: false, error: `http_${res.status}${code ? `_${code}` : ""}` };
  }
  const waId = await res.json().then((j: { messages?: { id?: string }[] }) => j?.messages?.[0]?.id ?? null).catch(() => null);
  return { ok: true, waId: typeof waId === "string" ? waId : null };
}

/** A free text reply (the inbox) — WhatsApp accepts it only within 24 hours of the client's last message. */
export async function sendText(phone: string, text: string, replyTo?: string | null): Promise<{ ok: true; waId: string | null } | { ok: false; error: string }> {
  if (!whatsappConfigured()) return { ok: false, error: "not_configured" };
  return postMessage(
    JSON.stringify({
      messaging_product: "whatsapp",
      to: phone.replace(/\D/g, ""),
      type: "text",
      text: { body: text, preview_url: false },
      ...(replyTo ? { context: { message_id: replyTo } } : {}),
    }),
  );
}

/** Tells WhatsApp the client's message was read (blue ticks on his phone). Best effort. */
export async function markReadOnWhatsApp(waId: string): Promise<void> {
  if (!whatsappConfigured()) return;
  await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID!)}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: waId }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
}

/** A copy of a client's photo / file / voice note: Meta gives a short-lived URL that needs the token. */
export async function downloadMedia(mediaId: string, maxBytes: number): Promise<{ bytes: Buffer; mime: string } | null> {
  if (!whatsappConfigured()) return null;
  const auth = { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` };
  const meta = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(mediaId)}`, { headers: auth, signal: AbortSignal.timeout(10_000) })
    .then((r) => (r.ok ? (r.json() as Promise<{ url?: string; mime_type?: string; file_size?: number }>) : null))
    .catch(() => null);
  if (!meta?.url || (meta.file_size ?? 0) > maxBytes) return null;
  let host: string;
  try {
    host = new URL(meta.url).hostname;
  } catch {
    return null;
  }
  // Meta's own CDN only (the token goes with the request)
  if (!/(^|\.)(fbsbx\.com|facebook\.com|whatsapp\.net|fbcdn\.net)$/.test(host)) return null;
  const res = await fetch(meta.url, { headers: auth, redirect: "follow", signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!res?.ok) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > maxBytes) return null;
  return { bytes, mime: meta.mime_type ?? res.headers.get("content-type") ?? "application/octet-stream" };
}

/** A staff alert: the notification's own text inside the «system alert» template. */
export const sendWhatsApp = (phone: string, text: string) => sendTemplate(phone, "lc_system_alert", [text]);

/** Sign-in codes go through a separate AUTHENTICATION template (copy-code button). */
export const whatsappOtpConfigured = () => Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_OTP_TEMPLATE);

/**
 * §3.17: the sign-in code by WhatsApp. Meta's authentication templates take the code
 * twice — in the body and in the copy-code button.
 */
export async function sendWhatsAppOtp(phone: string, code: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!whatsappOtpConfigured()) return { ok: false, error: "not_configured" };
  const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID!)}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(whatsappOtpPayload(phone, code, process.env.WHATSAPP_OTP_TEMPLATE!, process.env.WHATSAPP_OTP_LANG || "ar")),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res) return { ok: false, error: "network" };
  if (!res.ok) return { ok: false, error: `http_${res.status}` };
  return { ok: true };
}

/** SMS fallback (Twilio-compatible), only when its keys are set. */
export const smsConfigured = () => Boolean(process.env.SMS_TWILIO_ACCOUNT_SID && process.env.SMS_TWILIO_AUTH_TOKEN && process.env.SMS_TWILIO_FROM);

export async function sendSms(phone: string, text: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!smsConfigured()) return { ok: false, error: "not_configured" };
  const sid = process.env.SMS_TWILIO_ACCOUNT_SID!;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${sid}:${process.env.SMS_TWILIO_AUTH_TOKEN}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ To: `+${phone}`, From: process.env.SMS_TWILIO_FROM!, Body: text }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res) return { ok: false, error: "network" };
  if (!res.ok) return { ok: false, error: `http_${res.status}` };
  return { ok: true };
}
