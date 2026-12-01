import "server-only";
import type { SessionContext } from "@/lib/auth/session";
import { sendTemplate, whatsappConfigured } from "@/lib/notifications/whatsapp";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordOutgoing } from "@/lib/whatsapp/record";
import type { WaTemplateName } from "@/lib/whatsapp/templates";

/** A phone the API can take: international, no leading 0 (a stored «9660 5…» is malformed). */
export const waPhoneOk = (p: string | null | undefined): p is string => !!p && /^[1-9]\d{7,14}$/.test(p) && !p.startsWith("9660");

/**
 * Sends a template from the company's number now, when the company switched automatic messages on
 * (Settings → Company) and the number is connected. Used by the actions that issue a page link: the
 * token exists only at that moment (only its hash is stored), so these are sent here, not queued.
 * Waits for Meta's answer (≤ 15 s) and returns whether it really went out — the screen says so only
 * then; otherwise the ready «send from my WhatsApp» button is how it reaches him. A link sent this way
 * is stamped (`client_portal_links.wa_sent_at`, by its hash) so later reminders may say «the link we
 * sent you».
 */
export async function autoWhatsApp(
  session: Pick<SessionContext, "organization">,
  phone: string | null | undefined,
  name: WaTemplateName,
  values: string[],
  link?: { suffix: string; tokenHash?: string },
  /** the contract it is about (kept with the message in the inbox, for per-project access) */
  contract: string | null = null,
): Promise<boolean> {
  if (!session.organization.whatsapp_auto || !whatsappConfigured() || !waPhoneOk(phone)) return false;
  const r = await sendTemplate(phone, name, values, link?.suffix);
  // the template's name and Meta's error code only — never the number, the values or the link
  if (!r.ok) {
    console.error("[whatsapp] auto message not sent", { template: name, error: r.error });
    return false;
  }
  await recordOutgoing(session.organization.id, phone, r.waId, name, values, contract);
  if (link?.tokenHash) {
    const { error } = await createAdminClient().from("client_portal_links").update({ wa_sent_at: new Date().toISOString() }).eq("token_hash", link.tokenHash);
    if (error) console.error("[whatsapp] link not stamped", { code: error.code });
  }
  return true;
}
