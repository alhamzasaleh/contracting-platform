import "server-only";
import { after } from "next/server";
import type { SessionContext } from "@/lib/auth/session";
import { sendTemplate, whatsappConfigured } from "@/lib/notifications/whatsapp";
import type { WaTemplateName } from "@/lib/whatsapp/templates";

/**
 * Sends a template from the company's number right after the response, when the company switched
 * automatic messages on (Settings → Company) and the number is connected. Used by the actions that
 * issue a page link: the token exists only at that moment (only its hash is stored), so these
 * messages are sent from here, never queued. Returns whether a message was sent off (the screen
 * says so); the ready «send from my WhatsApp» button stays either way.
 */
export function autoWhatsApp(session: Pick<SessionContext, "organization">, phone: string | null | undefined, name: WaTemplateName, values: string[], link?: string): boolean {
  if (!session.organization.whatsapp_auto || !whatsappConfigured() || !phone || !/^\d{8,15}$/.test(phone)) return false;
  after(async () => {
    const r = await sendTemplate(phone, name, values, link);
    // the template's name and Meta's error code only — never the number, the values or the link
    if (!r.ok) console.error("[whatsapp] auto message not sent", { template: name, error: r.error });
  });
  return true;
}
