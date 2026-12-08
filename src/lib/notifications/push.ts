import "server-only";
import { safeLink } from "@/lib/notifications";
import webpush from "web-push";
import { whatsappText } from "@/lib/notifications";
import { PUSH_ENDPOINT } from "@/lib/notifications/endpoint";
import { createAdminClient } from "@/lib/supabase/admin";
import { drainQueue, RetryLater } from "@/lib/notifications/drain";
import type { NotificationDeliveryRow, NotificationKind } from "@/lib/supabase/database.types";
import { paramsWithProject } from "./project";

/**
 * Push notifications to the user's devices (Web Push, works on the installed app
 * on iPad/iPhone and on Android/desktop browsers). The server key pair is created
 * once and kept in the database (service role only) — nothing for the owner to set up.
 */

/** Browsers' own push services only (shared with the sign-out route, see endpoint.ts). */
export { PUSH_ENDPOINT };

// Apple requires a real https/mailto contact for the sender
const SUBJECT = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://vercel.app";

type Keys = { public_key: string; private_key: string };
let cached: Keys | null = null;

async function vapidKeys(): Promise<Keys | null> {
  if (cached) return cached;
  try {
    const admin = createAdminClient();
    const { data } = await admin.rpc("push_vapid_keys", {});
    let keys = data as Keys | null;
    if (!keys) {
      const fresh = webpush.generateVAPIDKeys();
      const { data: stored } = await admin.rpc("push_vapid_keys", { p_public: fresh.publicKey, p_private: fresh.privateKey });
      keys = stored as Keys | null;
    }
    cached = keys;
    return keys;
  } catch {
    console.error("[push] keys unavailable");
    return null;
  }
}

/** The public key the browser needs to subscribe (safe to show). */
export async function pushPublicKey(): Promise<string | null> {
  return (await vapidKeys())?.public_key ?? null;
}

type Sub = { id: string; endpoint: string; p256dh: string; auth: string; failures: number };
type Payload = { title: string; body: string; url: string; tag?: string };

async function sendTo(subs: Sub[], payload: Payload): Promise<number> {
  const keys = await vapidKeys();
  if (!keys) return 0;
  const admin = createAdminClient();
  let sent = 0;
  for (const s of subs) {
    if (!PUSH_ENDPOINT.test(s.endpoint)) continue;
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), {
        vapidDetails: { subject: SUBJECT, publicKey: keys.public_key, privateKey: keys.private_key },
        TTL: 60 * 60 * 24,
        timeout: 8000,
      });
      sent++;
      await admin.from("push_subscriptions").update({ failures: 0, last_success_at: new Date().toISOString() }).eq("id", s.id);
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      // 404/410: the device unsubscribed or the app was removed — forget it
      if (status === 404 || status === 410 || s.failures + 1 >= 10) await admin.from("push_subscriptions").delete().eq("id", s.id);
      else await admin.from("push_subscriptions").update({ failures: s.failures + 1 }).eq("id", s.id);
    }
  }
  return sent;
}

/** Only links inside the app (the bell's links are always relative), a #section allowed. */
const safeUrl = safeLink;

/** Send queued push deliveries (after an event, by the database's wake-up and by the daily job). */
export async function flushPush(limit = 30): Promise<void> {
  try {
    const admin = createAdminClient();
    const orgName = new Map<string, string>();
    const titleFor = async (org: string) => {
      if (!orgName.has(org)) {
        const { data } = await admin.from("organizations").select("name").eq("id", org).maybeSingle();
        orgName.set(org, data?.name ?? "");
      }
      return orgName.get(org) ?? "";
    };
    const done = async (id: string, patch: Record<string, unknown>) => {
      const { error } = await admin.from("notification_deliveries").update({ ...patch, claimed_until: null }).eq("id", id);
      if (error) console.error("[push] status not saved", { code: error.code });
    };
    await drainQueue<NotificationDeliveryRow>({
      total: limit,
      // reserved for this sender only: another run at the same moment never sends the same row
      claim: async (n) => (await admin.rpc("claim_deliveries", { p_channel: "push", p_limit: n })).data ?? null,
      release: async (ids) => {
        await admin.from("notification_deliveries").update({ claimed_until: null }).in("id", ids);
      },
      handle: async (d) => {
        const [{ data: n, error: nErr }, { data: subs, error: sErr }] = await Promise.all([
          admin.from("notifications").select("kind, params, link, organization_id").eq("id", d.notification_id).maybeSingle(),
          admin.from("push_subscriptions").select("id, endpoint, p256dh, auth, failures, organization_id").eq("user_id", d.user_id ?? ""),
        ]);
        // a read that failed is tried again next run — never «no device»
        if (nErr || sErr) throw new RetryLater();
        const mine = (subs ?? []).filter((s) => n && s.organization_id === n.organization_id);
        if (!n || !mine.length) return done(d.id, { status: "failed", attempts: d.attempts + 1, last_error: "no device" });
        const sent = await sendTo(mine, {
          title: await titleFor(n.organization_id),
          body: whatsappText(n.kind as NotificationKind, await paramsWithProject(admin, n.organization_id, n.kind, (n.params ?? {}) as Record<string, unknown>)),
          url: safeUrl(n.link),
          tag: d.notification_id,
        });
        await done(
          d.id,
          sent > 0
            ? { status: "sent", sent_at: new Date().toISOString(), attempts: d.attempts + 1 }
            : { status: d.attempts + 1 >= 5 ? "failed" : "queued", attempts: d.attempts + 1, last_error: "push failed" },
        );
      },
    });
  } catch {
    console.error("[push] flush failed");
  }
}

/** A test notification to the signed-in user's own devices. */
export async function sendTestPush(userId: string, orgId: string, body: string): Promise<number> {
  const admin = createAdminClient();
  const [{ data: subs }, { data: org }] = await Promise.all([
    admin.from("push_subscriptions").select("id, endpoint, p256dh, auth, failures").eq("user_id", userId).eq("organization_id", orgId),
    admin.from("organizations").select("name").eq("id", orgId).maybeSingle(),
  ]);
  return sendTo(subs ?? [], { title: org?.name ?? "", body, url: "/settings/notifications", tag: "test" });
}
