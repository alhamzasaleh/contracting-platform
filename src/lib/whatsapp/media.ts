import "server-only";
import { downloadMedia, whatsappConfigured } from "@/lib/notifications/whatsapp";
import { createAdminClient } from "@/lib/supabase/admin";
import { mediaExt, safeMediaType } from "@/lib/whatsapp/webhook";

const MAX_MEDIA = 16 * 1024 * 1024;

/**
 * Copies clients' photos / files / voice notes from Meta into the private bucket. Driven by the
 * database (every message with a Meta file and no stored copy, reserved by wa_claim_media), so a
 * dropped delivery or a failed download is fetched again by the next run (≤ 5 tries, backing off).
 */
export async function fetchPendingMedia(limit = 10): Promise<void> {
  if (!whatsappConfigured()) return;
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("wa_claim_media", { p_limit: limit });
    if (error) {
      console.error("[whatsapp] media not claimed", { code: error.code });
      return;
    }
    for (const m of data ?? []) {
      if (!m.media_id) continue;
      const file = await downloadMedia(m.media_id, MAX_MEDIA);
      if (!file) continue;
      const type = safeMediaType(file.mime || m.media_mime || undefined);
      const path = `${m.organization_id}/${m.thread_id}/${crypto.randomUUID()}.${mediaExt(file.mime || m.media_mime || undefined, m.media_name ?? undefined)}`;
      // only kinds a browser shows safely keep their type; anything else is served as a download
      const { error: up } = await admin.storage.from("wa-media").upload(path, file.bytes, { contentType: type, upsert: false });
      if (up) {
        console.error("[whatsapp] media not stored", { message: up.message });
        continue;
      }
      const { error: e } = await admin.from("wa_messages").update({ media_path: path, media_size: file.bytes.length, media_mime: type }).eq("id", m.id);
      if (e) console.error("[whatsapp] media not linked", { code: e.code });
    }
  } catch {
    console.error("[whatsapp] media fetch failed");
  }
}
