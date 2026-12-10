import "server-only";
import { can, type SessionContext } from "@/lib/auth/session";
import { NOTIFICATION_KINDS, type NotificationItem } from "@/lib/notifications";
import type { NotificationKind } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

export type BellData = { items: NotificationItem[]; unread: number; canDecide: boolean };

/**
 * The bell: the latest notifications with their project's name and the unread count, in one call
 * (`notification_feed` — the same rule as push / WhatsApp, `private.notification_project`). Until the
 * function is in the database, the plain queries (numbers only).
 */
export async function loadBell(session: SessionContext): Promise<BellData> {
  const supabase = await createClient();
  const canDecide = can(session, "approvals.decide");
  const feed = await supabase.rpc("notification_feed", { p_org: session.organization.id, p_limit: 20 });
  if (!feed.error) {
    const rows = feed.data ?? [];
    return {
      items: rows.map((n) => {
        const params = (n.params ?? {}) as Record<string, unknown>;
        return { id: n.id, kind: n.kind as NotificationKind, params: n.project ? { ...params, project: n.project } : params, link: n.link, read: !!n.read_at, created_at: n.created_at };
      }),
      unread: Number(rows[0]?.unread ?? 0),
      canDecide,
    };
  }
  const [{ data }, { count }] = await Promise.all([
    supabase.from("notifications").select("id, kind, params, link, read_at, created_at").eq("user_id", session.userId).eq("organization_id", session.organization.id).order("created_at", { ascending: false }).limit(20),
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", session.userId).eq("organization_id", session.organization.id).is("read_at", null),
  ]);
  return {
    items: (data ?? []).map((n) => ({ id: n.id, kind: n.kind, params: (n.params ?? {}) as Record<string, unknown>, link: n.link, read: !!n.read_at, created_at: n.created_at })),
    unread: count ?? 0,
    canDecide,
  };
}

export type PrefsData = { prefs: { kind: NotificationKind; in_app: boolean; whatsapp: boolean; push: boolean }[]; phone: string | null; devices: number };

export async function loadNotificationPrefs(session: SessionContext): Promise<PrefsData> {
  const supabase = await createClient();
  const [{ data }, { count }] = await Promise.all([
    supabase.from("notification_preferences").select("kind, in_app, whatsapp, push").eq("user_id", session.userId).eq("organization_id", session.organization.id),
    supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", session.userId).eq("organization_id", session.organization.id),
  ]);
  const byKind = new Map((data ?? []).map((p) => [p.kind, p]));
  return {
    prefs: NOTIFICATION_KINDS.map((k) => byKind.get(k) ?? { kind: k, in_app: true, whatsapp: false, push: true }),
    phone: session.phone,
    devices: count ?? 0,
  };
}
