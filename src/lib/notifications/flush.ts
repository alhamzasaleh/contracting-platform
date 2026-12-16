import "server-only";
import { whatsappText } from "@/lib/notifications";
import { clientTemplate, paydayPassed, visitPassed } from "@/lib/whatsapp/client-messages";
import { sendTemplate, sendWhatsApp, whatsappConfigured } from "@/lib/notifications/whatsapp";
import { createAdminClient } from "@/lib/supabase/admin";
import { drainQueue, RetryLater } from "@/lib/notifications/drain";
import { retryPlan } from "@/lib/whatsapp/retry";
import { noteSentElsewhere, recordOutgoing } from "@/lib/whatsapp/record";
import type { ClientMessageRow, NotificationDeliveryRow, NotificationKind } from "@/lib/supabase/database.types";
import { clientMessageWithProject, clientMessageWithSubLink, paramsWithProject } from "./project";

/**
 * Send queued WhatsApp notifications now (called with `after()` right after an
 * event, so the user never waits). The daily job retries anything left over.
 */
export async function flushWhatsApp(limit = 20): Promise<void> {
  if (!whatsappConfigured()) return;
  try {
    const admin = createAdminClient();
    const save = async (table: "notification_deliveries" | "client_messages", id: string, ok: boolean, attempts: number, error?: string) => {
      const retry = retryPlan(attempts, error);
      const { error: e } = await admin
        .from(table)
        .update(
          ok
            ? { status: "sent", sent_at: new Date().toISOString(), attempts: attempts + 1, claimed_until: null }
            : // the next try waits (claimed_until in the future): never five tries in one run
              { status: retry.failed ? "failed" : "queued", attempts: retry.attempts, last_error: error ?? "failed", claimed_until: retry.next },
        )
        .eq("id", id);
      if (e) console.error("[whatsapp] status not saved", { code: e.code });
    };
    // reserved for this sender only: another run at the same moment never sends the same message twice
    await drainQueue<NotificationDeliveryRow>({
      total: limit,
      claim: async (n) => (await admin.rpc("claim_deliveries", { p_channel: "whatsapp", p_limit: n })).data ?? null,
      release: async (ids) => {
        await admin.from("notification_deliveries").update({ claimed_until: null }).in("id", ids);
      },
      handle: async (d) => {
        const { data: n, error } = await admin.from("notifications").select("kind, params").eq("id", d.notification_id).maybeSingle();
        if (error) throw new RetryLater(); // a read that failed is tried again, never «failed»
        if (!n || !d.phone) return save("notification_deliveries", d.id, false, 4, "no message");
        const params = await paramsWithProject(admin, d.notification_id, (n.params ?? {}) as Record<string, unknown>);
        const r = await sendWhatsApp(d.phone, whatsappText(n.kind as NotificationKind, params));
        if (r.ok) await noteSentElsewhere(r.waId);
        await save("notification_deliveries", d.id, r.ok, d.attempts, r.ok ? undefined : r.error);
      },
    });
    // messages to clients, success partners and subcontractors: each kind is its own approved template
    await drainQueue<ClientMessageRow>({
      total: limit,
      claim: async (n) => (await admin.rpc("claim_client_messages", { p_limit: n })).data ?? null,
      release: async (ids) => {
        await admin.from("client_messages").update({ claimed_until: null }).in("id", ids);
      },
      handle: async (m) => {
        // a visit time that passed while the message waited (sending hours) is never sent
        if (m.kind === "survey_booked" && visitPassed((m.params ?? {}) as Record<string, unknown>)) {
          return save("client_messages", m.id, false, 4, "visit_passed");
        }
        // a subcontractor's payday that passed meanwhile is never sent as if still ahead (piece 4و)
        if (m.kind === "sub_due" && paydayPassed((m.params ?? {}) as Record<string, unknown>)) {
          return save("client_messages", m.id, false, 4, "payday_passed");
        }
        const withProject = await clientMessageWithProject(admin, m.id, (m.params ?? {}) as Record<string, unknown>);
        const t = clientTemplate(m.kind, await clientMessageWithSubLink(admin, m.kind, m.id, withProject));
        if (!t) return save("client_messages", m.id, false, 4, "unknown_kind");
        const r = await sendTemplate(m.phone, t.name, t.values);
        await save("client_messages", m.id, r.ok, m.attempts, r.ok ? undefined : r.error);
        if (r.ok) await recordOutgoing(m.organization_id, m.phone, r.waId, t.name, t.values, m.contract_id);
      },
    });
  } catch {
    console.error("[whatsapp] flush failed");
  }
}
