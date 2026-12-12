import { clientConfirmsAfter, workingStage } from "@/lib/execution";

type Stage = { id: string; seq: number; name: string; status: "pending" | "in_progress" | "awaiting_client" | "confirmed"; progress: number; is_final: boolean; confirmed_at?: string | null };

export type PortalNowInput = {
  status: string;
  accepted: boolean;
  /** a view-only link: nothing to do, only where the project is */
  readOnly: boolean;
  start_date: string;
  /** today, Riyadh (YYYY-MM-DD) */
  today: string;
  stages: readonly Stage[];
  measurements: readonly { status: string }[];
  addenda: readonly { status: string }[];
  bankDue: readonly { amount: number; target?: string }[];
  /** payments the client already sent a transfer receipt for (waiting for finance) */
  proofTargets?: readonly string[];
  maintenance: readonly { status: string }[];
};

export type PortalNow =
  | { key: "sign" | "measure" | "addendum" | "maintenance"; href: string }
  | { key: "confirm"; href: string; stage: string }
  | { key: "pay"; href: string; amount: number }
  | { key: "working" | "withClient"; stage: string }
  | { key: "proofWaiting" | "preparing" }
  | { key: "starts" | "handed"; date: string }
  | { key: "waitingSign" | "thanks" };

/**
 * The one line at the top of the client page (owner, Dec 2026): what the client has to do now, in the
 * order it blocks the work (sign → measurement sheet → additional works → confirm a stage → pay →
 * close a repair), else where the project is.
 */
export function portalNow(d: PortalNowInput): PortalNow {
  const act = !d.readOnly;
  if (!d.accepted && d.status === "sent") return act ? { key: "sign", href: "#accept" } : { key: "waitingSign" };
  const stages = [...d.stages].sort((a, b) => a.seq - b.seq);
  if (act) {
    if (d.measurements.some((m) => m.status === "sent")) return { key: "measure", href: "#measurements" };
    if (d.addenda.some((a) => a.status === "sent")) return { key: "addendum", href: "#addenda" };
    const confirm = stages.find((s) => s.status === "awaiting_client" && !clientConfirmsAfter(stages, s));
    if (confirm) return { key: "confirm", href: "#work", stage: confirm.name };
    const sent = new Set(d.proofTargets ?? []);
    const due = d.bankDue.filter((x) => !x.target || !sent.has(x.target)).reduce((s, x) => s + x.amount, 0);
    if (due > 0) return { key: "pay", href: "#bank", amount: Math.round(due * 100) / 100 };
    if (d.bankDue.length > 0) return { key: "proofWaiting" };
    if (d.maintenance.some((m) => m.status === "resolved")) return { key: "maintenance", href: "#warranty" };
  }
  const final = stages.find((s) => s.is_final && s.status === "confirmed");
  if (final?.confirmed_at) return { key: "handed", date: final.confirmed_at };
  const started = stages.some((s) => s.status !== "pending" || s.progress > 0);
  if (!started && d.today < d.start_date) return { key: "starts", date: d.start_date };
  if (!started) return { key: "preparing" };
  const now = workingStage<Stage>(stages);
  if (now?.status === "awaiting_client") return { key: "withClient", stage: now.name };
  return now ? { key: "working", stage: now.name } : { key: "thanks" };
}
