/**
 * The client's projects on his own link (owner, Dec 2026, choice «ب»): a client with more than one
 * project sees them all first on the same link he already has; each opens with that link (pure, no I/O).
 */

export type ClientPageProject = {
  number: string;
  kind: "quote" | "contract";
  title: string | null;
  service: "gypsum" | "interior" | "exterior" | "items";
  status: string;
  decision: "accepted" | "changes_requested" | "rejected" | null;
  /** the quote's validity (quotes only) */
  valid_until?: string | null;
  date?: string | null;
  handover_at: string | null;
  warranty_end: string | null;
  /** priced without VAT before the company registered: «قيد التحديث» as on its own page (Dec 2026) */
  before_vat?: boolean;
};
/** A project on his list opens on the same link — a link always opens its own project. */
export const projectOnLink = (number: string, token: string) => `/p/${encodeURIComponent(number)}/${token}`;
/** «كل مشاريعك»: the list of his projects on the same link. */
export const projectsListHref = (number: string, token: string) => `/p/${encodeURIComponent(number)}/${token}?all=1`;
/**
 * The list shows only when asked for (`?all=1`) on his own link with two or more projects (owner, Dec 2026:
 * a WhatsApp message about a project opens that project, the list is one tap away) — never on a view-only link.
 */
export function opensProjectList(page: { shared?: boolean | null; projects?: readonly unknown[] | null } | null | undefined, all: string | undefined): boolean {
  return !!page && !page.shared && (page.projects?.length ?? 0) > 1 && all === "1";
}

export type ProjectStep = "quote" | "beforeVat" | "quoteRevising" | "quoteChanges" | "quoteExpired" | "quoteAccepted" | "quoteDeclined" | "contract" | "work" | "warranty" | "done";

/** Where a project stands, in one word for the client (pure; the page translates it) — the same as its own page says. */
export function projectStep(p: Pick<ClientPageProject, "kind" | "status" | "decision" | "handover_at" | "warranty_end" | "before_vat"> & { valid_until?: string | null }, today = new Date()): ProjectStep {
  if (p.before_vat) return "beforeVat";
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
