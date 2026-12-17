import { addendumBeforeVat } from "@/lib/quotes/before-vat";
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
  measurements: readonly { status: string; number?: string }[];
  /** the contract offers options and the client hasn't picked one yet */
  optionsOpen?: boolean;
  addenda: readonly { status: string; vat_percent?: number; amount?: number }[];
  /** the company has its VAT number: an addendum priced without VAT is being updated, nothing to answer (Dec 2026) */
  registered?: boolean;
  bankDue: readonly { amount: number; target?: string }[];
  /** payments the client already sent a transfer receipt for (waiting for finance) */
  proofTargets?: readonly string[];
  maintenance: readonly { status: string }[];
};

export type PortalNow =
  | { key: "sign" | "choose" | "measure" | "addendum" | "maintenance"; href: string; more?: number }
  | { key: "confirm"; href: string; stage: string; more?: number }
  | { key: "pay"; href: string; amount: number; more?: number }
  | { key: "working" | "withClient"; stage: string }
  | { key: "proofWaiting" | "preparing" }
  /** «توريد فقط»: his remark on the delivery reached us — the deadline is held (Sara, round 2) */
  | { key: "remarked" }
  | { key: "starts" | "handed"; date: string }
  | { key: "waitingSign" | "thanks" };

/**
 * The one line at the top of the client page (owner, Dec 2026): what the client has to do now, else
 * where the project is. Before acceptance: pick an option, then sign. After it, the most pressing
 * first (Sara, Dec 2026): a stage to confirm (taken as received after two working days) → a
 * measurement sheet → additional works → a payment → a repair to close; `more` = how many other
 * answers wait, and the link goes to the item itself.
 */
export function portalNow(d: PortalNowInput): PortalNow {
  const act = !d.readOnly;
  if (!d.accepted && d.status === "sent") {
    if (!act) return { key: "waitingSign" };
    return d.optionsOpen ? { key: "choose", href: "#options-title" } : { key: "sign", href: "#accept" };
  }
  const stages = [...d.stages].sort((a, b) => a.seq - b.seq);
  if (act) {
    const todo: PortalNow[] = [];
    const confirm = stages.find((s) => s.status === "awaiting_client" && !clientConfirmsAfter(stages, s));
    const sheets: PortalNow[] = d.measurements.filter((x) => x.status === "sent").map((m) => ({ key: "measure", href: m.number ? `#sheet-${m.number}` : "#measurements" }));
    // the final handover is refused while a sheet waits for him (portal_confirm_stage): the sheet first
    const sheetFirst = !!confirm?.is_final && sheets.length > 0;
    if (sheetFirst) todo.push(...sheets);
    if (confirm) todo.push({ key: "confirm", href: `#stage-${confirm.id}`, stage: confirm.name });
    if (!sheetFirst) todo.push(...sheets);
    d.addenda.filter((a) => a.status === "sent" && !addendumBeforeVat(!!d.registered, { status: a.status, vat_percent: a.vat_percent ?? null, amount: a.amount ?? null })).forEach(() => todo.push({ key: "addendum", href: "#addenda" }));
    const sent = new Set(d.proofTargets ?? []);
    const due = d.bankDue.filter((x) => !x.target || !sent.has(x.target)).reduce((s, x) => s + x.amount, 0);
    if (due > 0) todo.push({ key: "pay", href: "#bank", amount: Math.round(due * 100) / 100 });
    d.maintenance.filter((m) => m.status === "resolved").forEach(() => todo.push({ key: "maintenance", href: "#warranty" }));
    if (todo.length) return todo.length > 1 ? { ...todo[0], more: todo.length - 1 } as PortalNow : todo[0];
    if (d.bankDue.length > 0) return { key: "proofWaiting" };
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
