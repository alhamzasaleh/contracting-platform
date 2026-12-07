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

/** Where a project stands, in one word for the client (pure; the page translates it). */
export function projectStep(p: Pick<ClientPageProject, "kind" | "status" | "decision" | "handover_at" | "warranty_end">, today = new Date()): "quote" | "quoteAccepted" | "quoteDeclined" | "contract" | "work" | "warranty" | "done" {
  if (p.kind === "quote") return p.decision === "accepted" ? "quoteAccepted" : p.decision === "rejected" || p.status === "rejected" ? "quoteDeclined" : "quote";
  if (p.status !== "accepted") return "contract";
  if (!p.handover_at) return "work";
  return p.warranty_end && new Date(`${p.warranty_end}T23:59:59+03:00`) >= today ? "warranty" : "done";
}
