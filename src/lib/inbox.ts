/**
 * The WhatsApp inbox (owner, Dec 2026): one conversation per client number on the company's Cloud
 * API number. Shared types + pure helpers (the page view, the preview and the tests use them).
 */
export type InboxThread = {
  id: string;
  phone: string;
  /** the client's name when the number is a client's, else WhatsApp's profile name */
  name: string | null;
  profileName: string | null;
  client: { number: string; href: string | null } | null;
  lastAt: string;
  lastIn: string | null;
  preview: string | null;
  lastDirection: "in" | "out" | null;
  /** the last message's kind (a photo / voice note without text is named by it) */
  lastKind: string | null;
  unread: number;
};

export type InboxMessage = {
  id: string;
  direction: "in" | "out";
  kind: string;
  body: string | null;
  /** an automatic message (its template), not typed by staff */
  auto: boolean;
  mediaUrl: string | null;
  mediaMime: string | null;
  mediaName: string | null;
  hasMedia: boolean;
  latitude: number | null;
  longitude: number | null;
  status: "received" | "sent" | "delivered" | "read" | "failed";
  error: string | null;
  at: string;
  /** the staff member who typed a reply */
  by: string | null;
  /** the client's reaction to this message (an emoji), shown on it as on his phone */
  reaction?: string | null;
};

export type InboxData = {
  threads: InboxThread[];
  /** windowEnds: until when WhatsApp lets us write freely (null = closed) — worked out by the server */
  selected: { thread: InboxThread; messages: InboxMessage[]; windowEnds: string | null } | null;
  /** the company's number is connected (else replies can't go out) */
  connected: boolean;
  /** Riyadh's day on the server (YYYY-MM-DD) */
  today: string;
};

const fold = (s: string) => s.toLowerCase().replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
const digits = (s: string) => s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "");

/** Search by name (folded Arabic) or by any part of the number (05…, 9665…, Arabic digits). */
export function filterThreads(threads: InboxThread[], query: string, unreadOnly: boolean): InboxThread[] {
  const q = query.trim();
  const d = digits(q).replace(/^0(?=5)/, "");
  return threads.filter((t) => {
    if (unreadOnly && t.unread === 0) return false;
    if (!q) return true;
    if (d.length >= 3 && t.phone.includes(d)) return true;
    const names = [t.name, t.profileName, t.client?.number].filter((x): x is string => !!x);
    return names.some((n) => fold(n).includes(fold(q)));
  });
}

/** «05X XXX XXXX» for a Saudi mobile, else «+<digits>». */
export function displayWaPhone(phone: string): string {
  const m = /^9665(\d{8})$/.exec(phone);
  if (m) return `05${m[1].slice(0, 1)} ${m[1].slice(1, 4)} ${m[1].slice(4)}`;
  return `+${phone}`;
}

/** Group a conversation by Riyadh day (the date separators). */
export function riyadhDay(iso: string): string {
  return new Date(new Date(iso).getTime() + 3 * 3600_000).toISOString().slice(0, 10);
}

/** Message kinds with their own label (`inbox.kind_<kind>`); anything else reads as a message the system can't show. */
export const KIND_LABELS = ["image", "document", "audio", "video", "sticker", "location", "contacts", "reaction", "unsupported", "outside"] as const;
export const kindLabel = (kind: string | null | undefined) => ((KIND_LABELS as readonly string[]).includes(kind ?? "") ? (kind as string) : "unsupported");

/**
 * WhatsApp shows a reaction ON the message it reacts to, not as a message of its own: the latest
 * reaction per message wins, an empty one removes it. A reaction to a message the inbox doesn't
 * hold (sent before it was connected) stays its own line.
 */
export function foldReactions(rows: { msg: InboxMessage; waId: string | null; replyTo: string | null }[]): InboxMessage[] {
  const byWa = new Map(rows.filter((r) => r.waId && r.msg.kind !== "reaction").map((r) => [r.waId as string, r.msg.id]));
  const latest = new Map<string, string | null>();
  const kept: InboxMessage[] = [];
  for (const r of rows) {
    const target = r.msg.kind === "reaction" && r.replyTo ? byWa.get(r.replyTo) : undefined;
    if (r.msg.kind === "reaction" && target) {
      latest.set(target, r.msg.body?.trim() || null);
      continue;
    }
    kept.push(r.msg);
  }
  return kept.map((m) => (latest.has(m.id) ? { ...m, reaction: latest.get(m.id) ?? null } : m));
}
