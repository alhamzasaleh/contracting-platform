import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Meta's WhatsApp webhook (the company's Cloud API number): what clients send us and the state of
 * what we sent. Pure — the route verifies, parses with these, then records through the database.
 */

/** `X-Hub-Signature-256: sha256=<hex>` = HMAC-SHA256 of the raw body with the app secret. */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !appSecret) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const given = Buffer.from(m[1], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type InboundMedia = { id?: string; mime?: string; filename?: string; latitude?: number; longitude?: number };

export type Inbound = {
  phoneId: string;
  from: string;
  name: string | null;
  waId: string;
  kind: string;
  body: string | null;
  media: InboundMedia | null;
  replyTo: string | null;
  at: string | null;
};

export type StatusUpdate = { phoneId: string; waId: string; status: string; error: string | null; recipient: string | null; at: string | null };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : typeof v === "number" ? String(v) : null);

/** The text a message carries, whatever its kind (a photo's caption, a button's title, a place's name…). */
function bodyOf(type: string, m: Obj): string | null {
  const part = obj(m[type]);
  switch (type) {
    case "text":
      return str(part.body);
    case "image":
    case "video":
    case "document":
      return str(part.caption);
    case "button":
      return str(part.text) ?? str(part.payload);
    case "interactive": {
      const r = obj(part.button_reply ?? part.list_reply);
      return str(r.title);
    }
    case "reaction":
      return str(part.emoji);
    case "location":
      return [str(part.name), str(part.address)].filter(Boolean).join(" — ") || null;
    case "contacts": {
      const c = obj(arr(m.contacts)[0]);
      const name = str(obj(c.name).formatted_name);
      const phone = str(obj(arr(c.phones)[0]).phone);
      return [name, phone].filter(Boolean).join(" ") || null;
    }
    default:
      return null;
  }
}

function mediaOf(type: string, m: Obj): InboundMedia | null {
  const part = obj(m[type]);
  if (["image", "document", "audio", "video", "sticker"].includes(type)) {
    const id = str(part.id);
    return id ? { id, mime: str(part.mime_type) ?? undefined, filename: str(part.filename) ?? undefined } : null;
  }
  if (type === "location") {
    const lat = Number(part.latitude);
    const lng = Number(part.longitude);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { latitude: lat, longitude: lng } : null;
  }
  return null;
}

/** Every message and status in one delivery (Meta may batch several). Unknown shapes are skipped. */
export function parseWebhook(payload: unknown): { messages: Inbound[]; statuses: StatusUpdate[] } {
  const messages: Inbound[] = [];
  const statuses: StatusUpdate[] = [];
  const root = obj(payload);
  if (root.object !== "whatsapp_business_account") return { messages, statuses };
  for (const entry of arr(root.entry)) {
    for (const change of arr(obj(entry).changes)) {
      const c = obj(change);
      if (c.field !== "messages") continue;
      const value = obj(c.value);
      const phoneId = str(obj(value.metadata).phone_number_id);
      if (!phoneId) continue;
      const names = new Map<string, string>();
      for (const contact of arr(value.contacts)) {
        const k = obj(contact);
        const wa = str(k.wa_id);
        const name = str(obj(k.profile).name);
        if (wa && name) names.set(wa, name);
      }
      for (const raw of arr(value.messages)) {
        const m = obj(raw);
        const from = str(m.from)?.replace(/\D/g, "") ?? "";
        const waId = str(m.id);
        const type = str(m.type) ?? "unsupported";
        if (!/^[1-9]\d{7,14}$/.test(from) || !waId) continue;
        const ts = Number(m.timestamp);
        messages.push({
          phoneId,
          from,
          name: names.get(from) ?? null,
          waId,
          kind: type,
          body: bodyOf(type, m)?.slice(0, 4096) ?? null,
          media: mediaOf(type, m),
          replyTo: str(obj(m.context).id) ?? (type === "reaction" ? str(obj(m.reaction).message_id) : null),
          at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : null,
        });
      }
      for (const raw of arr(value.statuses)) {
        const s = obj(raw);
        const waId = str(s.id);
        const status = str(s.status);
        if (!waId || !status) continue;
        const err = obj(arr(s.errors)[0]);
        const to = str(s.recipient_id)?.replace(/\D/g, "") ?? "";
        const ts = Number(s.timestamp);
        statuses.push({
          phoneId,
          waId,
          status,
          error: str(err.code) ? `${str(err.code)}${str(err.title) ? ` ${str(err.title)}` : ""}`.slice(0, 200) : null,
          recipient: /^[1-9]\d{7,14}$/.test(to) ? to : null,
          at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : null,
        });
      }
    }
  }
  return { messages, statuses };
}

/** File extension for a stored copy (mime first, else the client's file name). */
export function mediaExt(mime: string | undefined, filename?: string): string {
  const base = (mime ?? "").split(";")[0].trim().toLowerCase();
  const map: Record<string, string> = {
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/amr": "amr",
    "video/mp4": "mp4", "video/3gpp": "3gp", "application/pdf": "pdf", "text/plain": "txt",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/msword": "doc",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "application/vnd.ms-excel": "xls",
  };
  if (map[base]) return map[base];
  const fromName = /\.([a-z0-9]{1,5})$/i.exec(filename ?? "")?.[1]?.toLowerCase();
  return fromName ?? "bin";
}

/** WhatsApp lets us write freely only within 24 hours of the client's last message. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;
export function windowOpen(lastIn: string | null, now = Date.now()): boolean {
  if (!lastIn) return false;
  const t = Date.parse(lastIn);
  return Number.isFinite(t) && now - t < WINDOW_MS;
}
/** When the window closes (null = closed / never opened). */
export function windowEnds(lastIn: string | null, now = Date.now()): string | null {
  return windowOpen(lastIn, now) ? new Date(Date.parse(lastIn!) + WINDOW_MS).toISOString() : null;
}

/** The stored file's type: pictures, sound, video and PDF as they are; anything else (html, svg…) a plain download. */
export function safeMediaType(mime: string | undefined): string {
  const base = (mime ?? "").split(";")[0].trim().toLowerCase();
  if (/^(image\/(jpeg|png|webp|gif)|audio\/(ogg|mpeg|mp4|aac|amr)|video\/(mp4|3gpp)|application\/pdf)$/.test(base)) return base;
  return "application/octet-stream";
}
