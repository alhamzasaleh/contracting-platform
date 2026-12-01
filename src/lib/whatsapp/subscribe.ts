import "server-only";
import { backgroundHookUrl } from "@/lib/background-hook";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Registers the inbox webhook with Meta by itself (owner, Dec 2026: «do it yourself»): on the
 * production server, with the app's id (WHATSAPP_APP_ID) and secret (WHATSAPP_APP_SECRET — kept
 * «sensitive» on Vercel, readable only by the running server), the app subscribes to the WhatsApp
 * account's `messages` at <production>/api/whatsapp/webhook with the verify token kept in the
 * database. Meta then calls our GET once to check the token. Checked once per server instance;
 * nothing is changed when it is already in place. Never throws; never logs a secret.
 */
let done = false;

export const webhookUrl = (origin: string) => `${origin.replace(/\/$/, "")}/api/whatsapp/webhook`;

export async function ensureWaWebhook(): Promise<void> {
  const appId = process.env.WHATSAPP_APP_ID;
  const secret = process.env.WHATSAPP_APP_SECRET;
  const origin = backgroundHookUrl();
  if (done || !appId || !/^\d{5,30}$/.test(appId) || !secret || !origin) return;
  try {
    const appToken = `${appId}|${secret}`;
    const callback = webhookUrl(origin);
    const base = `https://graph.facebook.com/v21.0/${appId}/subscriptions`;
    const current = await fetch(`${base}?access_token=${encodeURIComponent(appToken)}`, { signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? (r.json() as Promise<{ data?: { object?: string; callback_url?: string; active?: boolean; fields?: ({ name?: string } | string)[] }[] }>) : null))
      .catch(() => null);
    if (!current) {
      console.error("[whatsapp] webhook check failed");
      return;
    }
    const wa = current.data?.find((s) => s.object === "whatsapp_business_account");
    const hasMessages = (wa?.fields ?? []).some((f) => (typeof f === "string" ? f : f.name) === "messages");
    if (wa && wa.active !== false && wa.callback_url === callback && hasMessages) {
      done = true;
      return;
    }
    const { data: token } = await createAdminClient().rpc("auth_hook_secret", { p_name: "wa_webhook" });
    if (typeof token !== "string" || !token) return;
    const res = await fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ object: "whatsapp_business_account", callback_url: callback, verify_token: token, fields: "messages", include_values: "true", access_token: appToken }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (!res?.ok) {
      const code = await res?.json().then((j: { error?: { code?: number } }) => j?.error?.code).catch(() => undefined);
      console.error("[whatsapp] webhook not registered", { status: res?.status, code });
      return;
    }
    done = true;
    console.info("[whatsapp] webhook registered");
  } catch {
    console.error("[whatsapp] webhook registration failed");
  }
}
