import "server-only";
import { templateCreateBody, WA_TEMPLATES, type WaTemplateName } from "@/lib/whatsapp/templates";

/**
 * Creates on Meta every template defined in WA_TEMPLATES that the company's WhatsApp account
 * doesn't have yet (owner, Dec 2026: new templates go up by themselves). Production server only,
 * with WHATSAPP_TOKEN; the account = WHATSAPP_WABA_ID, else the company's (1448652187294294).
 * Existing templates (any state) are never changed. Checked once per server instance until every
 * name exists. Never throws; never logs a secret.
 */
const DEFAULT_WABA = "1448652187294294";
let done = false;

/** Names of WA_TEMPLATES not in `existing`. Pure — tested. */
export function missingTemplates(existing: readonly string[]): WaTemplateName[] {
  const have = new Set(existing);
  return (Object.keys(WA_TEMPLATES) as WaTemplateName[]).filter((n) => !have.has(n));
}

/** Meta's answer when a template of that name and language exists already. Pure — tested. */
export function alreadyExists(err: { error_subcode?: number; message?: string } | undefined): boolean {
  return !!err && (err.error_subcode === 2388023 || err.error_subcode === 2388024 || /already exists/i.test(err.message ?? ""));
}

export async function ensureWaTemplates(): Promise<void> {
  const token = process.env.WHATSAPP_TOKEN;
  const waba = process.env.WHATSAPP_WABA_ID || DEFAULT_WABA;
  if (done || !token || !/^\d{5,30}$/.test(waba) || process.env.VERCEL_ENV !== "production") return;
  try {
    const base = `https://graph.facebook.com/v21.0/${waba}/message_templates`;
    const headers = { Authorization: `Bearer ${token}` };
    const names: string[] = [];
    let url: string | null = `${base}?fields=name&limit=200`;
    for (let page = 0; url && page < 10; page++) {
      const j: { data?: { name?: string }[]; paging?: { next?: string } } | null = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (!j) {
        console.error("[whatsapp] templates check failed");
        return;
      }
      for (const t of j.data ?? []) if (t.name) names.push(t.name);
      url = j.paging?.next ?? null;
    }
    let ok = true;
    for (const name of missingTemplates(names)) {
      const res = await fetch(base, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(templateCreateBody(name)),
        signal: AbortSignal.timeout(15_000),
      }).catch(() => null);
      if (res?.ok) {
        console.info("[whatsapp] template created", { name });
        continue;
      }
      const err = await res?.json().then((j: { error?: { code?: number; error_subcode?: number; message?: string } }) => j?.error).catch(() => undefined);
      // created meanwhile (another server instance / the daily job at the same moment) = in place
      if (alreadyExists(err)) continue;
      ok = false;
      console.error("[whatsapp] template not created", { name, status: res?.status, code: err?.code, subcode: err?.error_subcode });
    }
    done = ok;
  } catch {
    console.error("[whatsapp] templates setup failed");
  }
}
