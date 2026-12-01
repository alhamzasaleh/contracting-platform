import type { InboxData, InboxMessage, InboxThread } from "@/lib/inbox";

/** Sample conversations for /dev/preview/inbox (no real client data). */
export const SAMPLE_THREADS: InboxThread[] = [
  { id: "a0000000-0000-4000-8000-000000000001", phone: "966500007777", name: "عبدالله الأحمد", profileName: "أبو محمد", client: { number: "CL-2026-004", href: "/dev/preview/clients/detail" }, lastAt: "2026-12-01T09:12:00Z", lastIn: "2026-12-01T09:12:00Z", preview: "طيب متى يجي الفني؟", lastDirection: "in", lastKind: "text", unread: 2 },
  { id: "a0000000-0000-4000-8000-000000000002", phone: "966551112222", name: "سعد العتيبي", profileName: "Saad", client: { number: "CL-2026-007", href: "/dev/preview/clients/detail" }, lastAt: "2026-11-30T15:40:00Z", lastIn: "2026-11-29T10:00:00Z", preview: "عزيزنا سعد، تم استلام دفعتك…", lastDirection: "out", lastKind: "template", unread: 0 },
  { id: "a0000000-0000-4000-8000-000000000003", phone: "966532223333", name: "أم فهد", profileName: "أم فهد", client: null, lastAt: "2026-11-28T18:05:00Z", lastIn: "2026-11-28T18:05:00Z", preview: null, lastDirection: "in", lastKind: "image", unread: 0 },
  { id: "a0000000-0000-4000-8000-000000000004", phone: "966544445555", name: "ناصر القحطاني", profileName: null, client: { number: "CL-2026-009", href: "/dev/preview/clients/detail" }, lastAt: "2026-11-27T09:00:00Z", lastIn: "2026-11-26T09:00:00Z", preview: null, lastDirection: "out", lastKind: "outside", unread: 0 },
];

const msg = (over: Partial<InboxMessage> & Pick<InboxMessage, "id" | "direction" | "at">): InboxMessage => ({
  kind: "text", body: null, auto: false, mediaUrl: null, mediaMime: null, mediaName: null, hasMedia: false, latitude: null, longitude: null,
  status: over.direction === "in" ? "received" : "read", error: null, by: null, ...over,
});

export const SAMPLE_MESSAGES: InboxMessage[] = [
  msg({ id: "m1", direction: "out", at: "2026-11-30T08:00:00Z", kind: "template", auto: true, body: "عزيزنا عبدالله، أرسلنا لك مرحلة «تقفيل الألواح» في العقد C-2026-003 للاستلام. تُعتبر مستلمة بعد يومي عمل إذا ما وصلتنا ملاحظات.\n[صفحة مشروعك]" }),
  msg({ id: "m2", direction: "in", at: "2026-11-30T17:20:00Z", body: "السلام عليكم، فيه شق بسيط عند الشباك" }),
  msg({ id: "m3", direction: "in", at: "2026-11-30T17:21:00Z", kind: "image", hasMedia: true, body: "هذا هو" }),
  msg({ id: "m4", direction: "out", at: "2026-12-01T06:30:00Z", body: "وعليكم السلام، أبشر — نرسل الفني يعالجه قبل الدهان.", by: "سالم · مشرف", reaction: "👍" }),
  msg({ id: "m4b", direction: "out", at: "2026-12-01T07:10:00Z", kind: "outside", status: "read" }),
  msg({ id: "m5", direction: "in", at: "2026-12-01T09:10:00Z", kind: "location", latitude: 26.2794, longitude: 50.2083, body: "البيت" }),
  msg({ id: "m6", direction: "in", at: "2026-12-01T09:12:00Z", body: "طيب متى يجي الفني؟" }),
  msg({ id: "m7", direction: "out", at: "2026-12-01T09:20:00Z", body: "الثلاثاء الساعة 10 الصبح إن شاء الله.", status: "failed", error: "131026 Message undeliverable", by: "سالم · مشرف" }),
];

export function sampleInbox(picked: string | null, opts: { closed?: boolean } = {}): InboxData {
  const thread = SAMPLE_THREADS.find((t) => t.id === picked) ?? null;
  return {
    threads: SAMPLE_THREADS,
    connected: true,
    today: "2026-12-01",
    selected: thread
      ? { thread, messages: thread.id === SAMPLE_THREADS[0].id ? SAMPLE_MESSAGES : SAMPLE_MESSAGES.slice(0, 1), windowEnds: opts.closed || thread.id === SAMPLE_THREADS[1].id ? null : "2026-12-02T09:12:00Z" }
      : null,
  };
}
