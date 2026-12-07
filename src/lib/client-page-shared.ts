import type { Brand } from "@/lib/supabase/database.types";

/** The client's own page (/c/<CL-…>/<token>): shared by the server loader and the page (no I/O). */
export const CLIENT_NUMBER_RE = /^CL-\d{4}-\d{3,6}$/;

export type ClientPageProject = {
  number: string;
  kind: "quote" | "contract";
  title: string | null;
  service: "gypsum" | "interior" | "exterior";
  status: string;
  decision: "accepted" | "changes_requested" | "rejected" | null;
  /** the quote's validity (quotes only) */
  valid_until?: string | null;
  date: string | null;
  handover_at: string | null;
  warranty_end: string | null;
};
export type ClientPageData = {
  org: { name: string; legal_name: string | null; phone: string | null; whatsapp: string | null; brand: Brand };
  client: { number: string; name: string };
  expires_at: string;
  projects: ClientPageProject[];
};

/** The client's own page address; the token is shown once and never stored. */
export const clientPageHref = (base: string, number: string, token: string) => `${base}/c/${number}/${token}`;

export type ProjectStep = "quote" | "quoteRevising" | "quoteChanges" | "quoteExpired" | "quoteAccepted" | "quoteDeclined" | "contract" | "work" | "warranty" | "done";

/** Where a project stands, in one word for the client (pure; the page translates it) — the same as its own page says. */
export function projectStep(p: Pick<ClientPageProject, "kind" | "status" | "decision" | "handover_at" | "warranty_end"> & { valid_until?: string | null }, today = new Date()): ProjectStep {
  if (p.kind === "quote") {
    if (p.decision === "accepted") return "quoteAccepted";
    if (p.decision === "rejected" || p.status === "rejected") return "quoteDeclined";
    // a new version being prepared (back to draft / waiting for approval): his page shows nothing to answer yet
    if (p.status === "draft" || p.status === "pending_approval") return "quoteRevising";
    if (p.decision === "changes_requested") return "quoteChanges";
    const riyadh = new Date(today.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
    if (p.valid_until && p.valid_until < riyadh) return "quoteExpired";
    return "quote";
  }
  if (p.status !== "accepted") return "contract";
  if (!p.handover_at) return "work";
  return p.warranty_end && new Date(`${p.warranty_end}T23:59:59+03:00`) >= today ? "warranty" : "done";
}
