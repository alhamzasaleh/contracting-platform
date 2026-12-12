import "server-only";
import { can, type SessionContext } from "@/lib/auth/session";
import { rows } from "@/lib/data/query";
import { loadStaffNames } from "@/lib/data/staff";
import { foldReactions, riyadhDay, type InboxData, type InboxMessage, type InboxThread } from "@/lib/inbox";
import { whatsappConfigured } from "@/lib/notifications/whatsapp";
import type { WaThreadRow } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";
import { windowEnds } from "@/lib/whatsapp/webhook";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** «الرسائل» (inbox.manage, RLS): the latest conversations and, when one is picked, its messages. */
export async function loadInbox(session: SessionContext, picked: string | null): Promise<InboxData> {
  const supabase = await createClient();
  const orgId = session.organization.id;
  const id = picked && UUID.test(picked) ? picked : null;
  const [threadRows, messageRows] = await Promise.all([
    rows(supabase.from("wa_threads").select("*").eq("organization_id", orgId).order("last_message_at", { ascending: false }).limit(300)),
    id
      ? rows(supabase.from("wa_messages").select("*").eq("organization_id", orgId).eq("thread_id", id).order("sent_at", { ascending: false }).limit(300))
      : Promise.resolve([]),
  ]);
  const clientIds = [...new Set(threadRows.map((t) => t.client_id).filter((x): x is string => !!x))];
  // the picked conversation, also when it is older than the list's latest 300
  const selectedRow = id ? (threadRows.find((t) => t.id === id) ?? (await supabase.from("wa_threads").select("*").eq("organization_id", orgId).eq("id", id).maybeSingle()).data ?? undefined) : undefined;
  if (selectedRow?.client_id && !threadRows.some((t) => t.id === selectedRow.id)) clientIds.push(selectedRow.client_id);
  const [clients, names] = await Promise.all([
    clientIds.length ? rows(supabase.from("clients").select("id, number, name").in("id", clientIds)) : Promise.resolve([]),
    loadStaffNames(supabase, orgId, messageRows.map((m) => m.created_by)),
  ]);
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const canClients = can(session, "clients.view");
  const thread = (t: WaThreadRow): InboxThread => {
    const c = t.client_id ? clientById.get(t.client_id) : undefined;
    return {
      id: t.id,
      phone: t.phone,
      name: c?.name ?? t.profile_name,
      profileName: t.profile_name,
      client: c ? { number: c.number, href: canClients ? `/clients/${c.number}` : null } : null,
      lastAt: t.last_message_at,
      lastIn: t.last_in_at,
      preview: t.last_preview,
      lastDirection: t.last_direction,
      lastKind: t.last_kind,
      unread: t.unread,
    };
  };
  const threads = threadRows.map(thread);
  const messages: InboxMessage[] = foldReactions(messageRows
    .slice()
    .reverse()
    .map((m) => ({ waId: m.wa_id, replyTo: m.reply_to, msg: {
      id: m.id,
      direction: m.direction,
      kind: m.kind,
      body: m.body,
      auto: m.kind === "template",
      // a stable address (the page refreshes every 20 s; a voice note keeps playing)
      mediaUrl: m.media_path ? `/api/inbox/media/${m.id}` : null,
      mediaMime: m.media_mime,
      mediaName: m.media_name,
      hasMedia: !!m.media_id,
      latitude: m.latitude == null ? null : Number(m.latitude),
      longitude: m.longitude == null ? null : Number(m.longitude),
      status: m.status,
      error: m.error,
      at: m.sent_at,
      by: m.created_by ? (names.get(m.created_by) ?? null) : null,
    } })));
  return {
    threads,
    selected: selectedRow ? { thread: thread(selectedRow), messages, windowEnds: windowEnds(selectedRow.last_in_at) } : null,
    connected: whatsappConfigured(),
    today: riyadhDay(new Date().toISOString()),
  };
}

/** The client page's «محادثة واتساب» link (inbox.manage): his conversation, if he ever wrote or got one. */
export async function loadClientThread(session: SessionContext, clientId: string): Promise<{ id: string; unread: number } | null> {
  if (!can(session, "inbox.manage")) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("wa_threads").select("id, unread").eq("organization_id", session.organization.id).eq("client_id", clientId).order("last_message_at", { ascending: false }).limit(1).maybeSingle();
  return data ? { id: data.id, unread: data.unread } : null;
}

/** The top bar's messages icon: how many conversations have unread messages (inbox.manage, RLS). */
export async function loadInboxUnread(session: SessionContext): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase.from("wa_threads").select("id", { count: "exact", head: true }).eq("organization_id", session.organization.id).gt("unread", 0);
  return count ?? 0;
}
