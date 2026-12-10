import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { displayWaPhone, filterThreads, foldReactions, riyadhDay, type InboxMessage, type InboxThread } from "@/lib/inbox";
import { renderTemplate } from "@/lib/whatsapp/templates";
import { mediaExt, parseWebhook, safeMediaType, verifyMetaSignature, windowEnds, windowOpen } from "@/lib/whatsapp/webhook";

const delivery = (value: Record<string, unknown>) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "1448652187294294", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "1508515459001827" }, ...value } }] }],
});

describe("Meta's signature", () => {
  const body = JSON.stringify({ a: 1 });
  const sig = "sha256=" + createHmac("sha256", "app-secret").update(body).digest("hex");
  it("accepts the right HMAC only", () => {
    expect(verifyMetaSignature(body, sig, "app-secret")).toBe(true);
    expect(verifyMetaSignature(body + " ", sig, "app-secret")).toBe(false);
    expect(verifyMetaSignature(body, sig, "other")).toBe(false);
    expect(verifyMetaSignature(body, null, "app-secret")).toBe(false);
    expect(verifyMetaSignature(body, "sha1=abc", "app-secret")).toBe(false);
    expect(verifyMetaSignature(body, sig, "")).toBe(false);
  });
});

describe("parseWebhook", () => {
  it("reads every kind of client message with its name and text", () => {
    const r = parseWebhook(
      delivery({
        contacts: [{ wa_id: "966500007777", profile: { name: "أبو محمد" } }],
        messages: [
          { from: "966500007777", id: "w1", timestamp: "1764590400", type: "text", text: { body: "السلام عليكم" } },
          { from: "966500007777", id: "w2", timestamp: "1764590401", type: "image", image: { id: "m1", mime_type: "image/jpeg", caption: "الشق هنا" }, context: { id: "out1" } },
          { from: "966500007777", id: "w3", type: "document", document: { id: "m2", mime_type: "application/pdf", filename: "حوالة.pdf" } },
          { from: "966500007777", id: "w4", type: "audio", audio: { id: "m3", mime_type: "audio/ogg; codecs=opus", voice: true } },
          { from: "966500007777", id: "w5", type: "location", location: { latitude: 26.28, longitude: 50.2, name: "البيت" } },
          { from: "966500007777", id: "w6", type: "button", button: { text: "افتح العرض", payload: "x" } },
          { from: "966500007777", id: "w7", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "b", title: "موافق" } } },
          { from: "966500007777", id: "w8", type: "reaction", reaction: { message_id: "out1", emoji: "👍" } },
          { from: "966500007777", id: "w9", type: "unsupported" },
          { from: "0500007777", id: "bad", type: "text", text: { body: "x" } },
        ],
      }),
    );
    expect(r.messages.map((m) => [m.waId, m.kind, m.body])).toEqual([
      ["w1", "text", "السلام عليكم"],
      ["w2", "image", "الشق هنا"],
      ["w3", "document", null],
      ["w4", "audio", null],
      ["w5", "location", "البيت"],
      ["w6", "button", "افتح العرض"],
      ["w7", "interactive", "موافق"],
      ["w8", "reaction", "👍"],
      ["w9", "unsupported", null],
    ]);
    expect(r.messages[0]).toMatchObject({ phoneId: "1508515459001827", from: "966500007777", name: "أبو محمد", at: "2025-12-01T12:00:00.000Z" });
    expect(r.messages[1]).toMatchObject({ media: { id: "m1", mime: "image/jpeg" }, replyTo: "out1" });
    expect(r.messages[2].media).toEqual({ id: "m2", mime: "application/pdf", filename: "حوالة.pdf" });
    expect(r.messages[4].media).toEqual({ latitude: 26.28, longitude: 50.2 });
    expect(r.messages[7].replyTo).toBe("out1");
  });

  it("reads our messages' states with Meta's error code", () => {
    const r = parseWebhook(delivery({ statuses: [{ id: "out1", status: "read", recipient_id: "966500007777", timestamp: "1764590400" }, { id: "out2", status: "failed", errors: [{ code: 131026, title: "Message undeliverable" }] }] }));
    expect(r.statuses).toEqual([
      { phoneId: "1508515459001827", waId: "out1", status: "read", error: null, recipient: "966500007777", at: "2025-12-01T12:00:00.000Z" },
      { phoneId: "1508515459001827", waId: "out2", status: "failed", error: "131026 Message undeliverable", recipient: null, at: null },
    ]);
  });

  it("ignores anything that isn't a WhatsApp delivery", () => {
    expect(parseWebhook(null)).toEqual({ messages: [], statuses: [] });
    expect(parseWebhook({ object: "page", entry: [] })).toEqual({ messages: [], statuses: [] });
    expect(parseWebhook({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "account_update", value: {} }] }] })).toEqual({ messages: [], statuses: [] });
  });
});

describe("files and the 24-hour window", () => {
  it("stores a safe type only", () => {
    expect(safeMediaType("image/jpeg")).toBe("image/jpeg");
    expect(safeMediaType("audio/ogg; codecs=opus")).toBe("audio/ogg");
    expect(safeMediaType("text/html")).toBe("application/octet-stream");
    expect(safeMediaType("image/svg+xml")).toBe("application/octet-stream");
    expect(mediaExt("audio/ogg; codecs=opus")).toBe("ogg");
    expect(mediaExt("application/octet-stream", "مخطط.DWG")).toBe("dwg");
    expect(mediaExt(undefined)).toBe("bin");
  });
  it("is open for 24 hours after his last message", () => {
    const now = Date.parse("2026-12-01T12:00:00Z");
    expect(windowOpen("2026-11-30T12:30:00Z", now)).toBe(true);
    expect(windowOpen("2026-11-30T11:59:00Z", now)).toBe(false);
    expect(windowOpen(null, now)).toBe(false);
    expect(windowEnds("2026-11-30T12:30:00Z", now)).toBe("2026-12-01T12:30:00.000Z");
    expect(windowEnds(null, now)).toBeNull();
  });
});

describe("the inbox list", () => {
  const t = (over: Partial<InboxThread>): InboxThread => ({ id: "x", phone: "966500007777", name: null, profileName: null, client: null, lastAt: "", lastIn: null, preview: null, lastDirection: null, lastKind: null, unread: 0, ...over });
  const list = [t({ id: "a", name: "عبدالله الأحمد", unread: 2 }), t({ id: "b", phone: "966551112222", profileName: "Saad", client: { number: "CL-2026-004", href: null } })];
  it("finds by name (Arabic folded), number in any form, or client number", () => {
    expect(filterThreads(list, "عبدالله الاحمد", false).map((x) => x.id)).toEqual(["a"]);
    expect(filterThreads(list, "0551112222", false).map((x) => x.id)).toEqual(["b"]);
    expect(filterThreads(list, "٠٥٥١١١", false).map((x) => x.id)).toEqual(["b"]);
    expect(filterThreads(list, "saad", false).map((x) => x.id)).toEqual(["b"]);
    expect(filterThreads(list, "CL-2026-004", false).map((x) => x.id)).toEqual(["b"]);
    expect(filterThreads(list, "", true).map((x) => x.id)).toEqual(["a"]);
  });
  it("shows numbers the Saudi way and groups by Riyadh day", () => {
    expect(displayWaPhone("966500007777")).toBe("050 000 7777");
    expect(displayWaPhone("201001234567")).toBe("+201001234567");
    expect(riyadhDay("2026-11-30T21:30:00Z")).toBe("2026-12-01");
  });
});

describe("what the system sent is kept as the client saw it", () => {
  it("fills the template's values and names its button", () => {
    expect(renderTemplate("lcp_quote_link", ["محمد", "فلة النرجس"])).toMatch(/محمد[\s\S]*«فلة النرجس»[\s\S]*\n\[.+\]$/);
    expect(renderTemplate("lcp_receipt", ["محمد", "400.00 ر.س", "الأولى", "فلة النرجس", "RV-2026-001"])).not.toMatch(/\{\{/);
  });
});

describe("only clients' messages are copied into the inbox", () => {
  it("salaries, iqama reminders, partners' rewards and subcontractors' payments stay out", async () => {
    const { keptInInbox } = await import("@/lib/whatsapp/templates");
    for (const n of ["lc_salary_paid", "lc_document_expiry", "lcp_partner_paid", "lcp_partner_reward_due", "lcp_partner_account", "lcp_sub_paid", "lcp_sub_agreement", "lcp_sub_account", "lcp_staff_update"] as const) expect(keptInInbox(n), n).toBe(false);
    for (const n of ["lcp_receipt", "lcp_payment_due", "lcp_quote_link", "lcp_stage_done", "lcp_maintenance_done", "lcp_project_follow", "lcp_handover_final"] as const) expect(keptInInbox(n), n).toBe(true);
  });
});

describe("a client's reaction sits on the message it reacts to (as on his phone)", () => {
  const m = (id: string, over: Partial<InboxMessage> = {}): InboxMessage => ({ id, direction: "out", kind: "text", body: "اشكرك", auto: false, mediaUrl: null, mediaMime: null, mediaName: null, hasMedia: false, latitude: null, longitude: null, status: "read", error: null, at: "2026-12-01T13:54:00Z", by: null, ...over });
  it("attaches the latest one, drops removed ones, keeps a reaction to an unknown message as its own line", () => {
    const out = foldReactions([
      { msg: m("a"), waId: "w-a", replyTo: null },
      { msg: m("r1", { direction: "in", kind: "reaction", body: "❤️" }), waId: "w-r1", replyTo: "w-a" },
      { msg: m("r2", { direction: "in", kind: "reaction", body: "👍" }), waId: "w-r2", replyTo: "w-a" },
      { msg: m("b", { body: "وصل" }), waId: "w-b", replyTo: null },
      { msg: m("r3", { direction: "in", kind: "reaction", body: "😂" }), waId: "w-r3", replyTo: "w-b" },
      { msg: m("r4", { direction: "in", kind: "reaction", body: null }), waId: "w-r4", replyTo: "w-b" },
      { msg: m("r5", { direction: "in", kind: "reaction", body: "🙏" }), waId: "w-r5", replyTo: "w-old" },
    ]);
    expect(out.map((x) => [x.id, x.reaction ?? null])).toEqual([["a", "👍"], ["b", null], ["r5", null]]);
  });
});
