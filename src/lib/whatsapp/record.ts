import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { keptInInbox, renderTemplate, type WaTemplateName } from "@/lib/whatsapp/templates";


/**
 * Keeps what the system sent a client (its template text) in his inbox conversation, so staff see
 * the whole exchange; `contract` = the project it was about (per-project access hides it from staff
 * outside that project). Best effort: a failure here never affects the message already sent.
 */
export async function recordOutgoing(org: string, phone: string, waId: string | null, name: WaTemplateName, values: readonly string[], contract: string | null = null): Promise<void> {
  if (!keptInInbox(name)) return;
  try {
    const { error } = await createAdminClient().rpc("wa_record_out", {
      p_org: org,
      p_phone: phone.replace(/\D/g, ""),
      p_wa_id: waId ?? "",
      p_body: renderTemplate(name, values),
      p_template: name,
      p_contract: contract,
    });
    if (error) console.error("[whatsapp] sent message not kept", { code: error.code });
  } catch {
    console.error("[whatsapp] sent message not kept");
  }
}
