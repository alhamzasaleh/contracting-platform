/**
 * The project file (owner, Dec 2026): one page per project from the first contract draft to the end of the
 * warranty. This module decides which tabs a viewer gets and what «يحتاج إجراء» lists — pure, unit-tested.
 *
 * Items are only those the viewer can act on, one per subject, ordered by group then oldest first:
 * 0 = site duty, 1 = waiting on us, 2 = money due, 3 = waiting on the client. The first item is the next step
 * (the phones' bottom bar). A cancelled contract lists nothing.
 */

import { addendumPaymentRows } from "@/lib/contracts";

export type FileTab = "now" | "execution" | "payments" | "contract" | "costs" | "warranty";

export type FileState = {
  /** an accepted items order with no subcontractor: the quote number where he is linked */
  orderNoSub?: string | null;
  /** «توريد فقط» (Dec 2026): one delivery & receipt — no site visits, «record the delivery» instead */
  supply?: boolean;
  /** made from a version priced without VAT before the company registered: can't be sent / signed */
  beforeVat?: boolean;
  /** the agreed start has come (no check-in asked for before it) */
  started?: boolean;
  status: "draft" | "sent" | "accepted" | "cancelled";
  /** the final stage was confirmed by the client */
  handedOver: boolean;
  /** false = a contract without a warranty (warranty_months 0): no warranty tab, no maintenance */
  warranty?: boolean;
  /** what the viewer may see / do */
  can: {
    /** projects.view on an accepted contract (the execution tab) */
    execution: boolean;
    /** projects.manage: check-in, stages, notes, maintenance */
    manageProject: boolean;
    /** quotes.view: the contract text, payments, addenda (the contract detail is loaded) */
    contract: boolean;
    /** quotes.manage: send the contract, links */
    manageContract: boolean;
    /** finance.view: received / left */
    money: boolean;
    /** finance.manage: record a payment, confirm a transfer receipt */
    finance: boolean;
    /** costs.view (the cost card exists) */
    costs: boolean;
    /** approvals.decide: approve additional works */
    decide?: boolean;
  };
  /** today the viewer checked in on this project / a stage is under way (site duty) */
  checkedInToday?: boolean;
  /** the viewer works on site (field supervisor / supervisor): only then is a visit «the next step» */
  onSite?: boolean;
  stageUnderWay?: boolean;
  /** the stage worked on got a progress update today (Riyadh day): the day's update is done */
  updatedToday?: boolean;
  newNotes?: number;
  openMaintenance?: number;
  transferWaiting?: number;
  /** requested payments left unpaid: the oldest one's days since the request */
  latePayments?: { count: number; days: number };
  /** payments staff can ask for now */
  requestable?: number;
  /** a stage sent to the client, waiting for his confirmation */
  stageWithClient?: boolean;
  /** measurement sheets waiting for the client / objected by him */
  sheetWithClient?: boolean;
  sheetObjected?: boolean;
  /** additional works sent, waiting for the client */
  addendumWithClient?: boolean;
  /** additional works waiting for the owner's approval / approved, not sent yet */
  addendumToDecide?: number;
  addendumToSend?: number;
  /** additional works priced without VAT before the registration: save again (draft) or cancel */
  addendumBeforeVat?: number;
  /** measurement sheets drafted, not sent yet */
  sheetDraft?: number;
};

export type NeedItem = {
  key: "linkSub" | "checkIn" | "updateStage" | "recordDelivery" | "awaitDelivery" | "sendContract" | "notes" | "sheetObjected" | "addendumDecide" | "addendumSend" | "addendumBeforeVat" | "sheetDraft" | "transfer" | "maintenance" | "late" | "request" | "awaitContract" | "awaitStage" | "awaitSheet" | "awaitAddendum";
  group: 0 | 1 | 2 | 3;
  tab: FileTab;
  /** where on the tab (an element id) */
  anchor?: string;
  count?: number;
  days?: number;
};

export function fileTabs(s: FileState): FileTab[] {
  const tabs: FileTab[] = ["now"];
  // a handed-over project opens on its warranty: second, before the rest
  if (s.status === "accepted" && s.handedOver && s.warranty !== false && s.can.execution) tabs.push("warranty");
  if (s.status === "accepted" && s.can.execution) tabs.push("execution");
  if (s.can.contract) tabs.push("payments", "contract");
  if (s.status === "accepted" && s.can.costs) tabs.push("costs");
  return tabs;
}

export function fileNeeds(s: FileState): NeedItem[] {
  if (s.status === "cancelled") return [];
  const items: NeedItem[] = [];
  const accepted = s.status === "accepted";
  // 0 — the site, today
  // a supply-only order: nobody works on site — the one step is recording the delivery (any day: items may come early)
  if (s.supply) {
    if (accepted && !s.handedOver && s.can.manageProject && s.stageUnderWay) items.push({ key: "recordDelivery", group: 0, tab: "execution", anchor: "stage-current" });
  }
  const onSiteDuty = !s.supply && accepted && !s.handedOver && s.started !== false && s.can.manageProject && s.stageUnderWay;
  if (onSiteDuty && s.onSite !== false && !s.checkedInToday) items.push({ key: "checkIn", group: 0, tab: "execution" });
  // on site, once checked in: the day's work is updating the stage (Sara, Dec 2026) · from the office it's no item
  else if (onSiteDuty && s.onSite === true && s.checkedInToday && !s.updatedToday) items.push({ key: "updateStage", group: 0, tab: "execution", anchor: "stage-current" });
  // 1 — waiting on us
  // an order the client accepted with no supply & install subcontractor: nobody is booked nor paid (owner, Dec 2026)
  if (accepted && s.orderNoSub && s.can.manageContract && s.can.costs) items.push({ key: "linkSub", group: 1, tab: "now" });
  // priced without VAT before the registration: nothing to send or remind of — cancel and make a new one (Dec 2026)
  if (s.status === "draft" && s.can.manageContract && !s.beforeVat) items.push({ key: "sendContract", group: 1, tab: "contract", anchor: "client-page" });
  // money arrived or late comes before ordinary remarks (Sara, Dec 2026): late keeps its «مستحق» group, sorted first
  if (s.can.finance && (s.transferWaiting ?? 0) > 0) items.push({ key: "transfer", group: 1, tab: "payments", anchor: "payments", count: s.transferWaiting });
  if (s.can.money && s.latePayments && s.latePayments.count > 0) items.push({ key: "late", group: 2, tab: "payments", anchor: "client-messages", count: s.latePayments.count, days: s.latePayments.days });
  if (accepted && s.can.manageProject && (s.newNotes ?? 0) > 0) items.push({ key: "notes", group: 1, tab: "execution", anchor: "client-notes", count: s.newNotes });
  if (accepted && s.can.manageProject && s.can.contract && s.sheetObjected) items.push({ key: "sheetObjected", group: 1, tab: "execution", anchor: "measurements" });
  // their buttons inside the tabs are outline (one clay button per screen): so they must be here (review, Dec 2026)
  if (accepted && s.can.contract && s.can.decide && (s.addendumToDecide ?? 0) > 0) items.push({ key: "addendumDecide", group: 1, tab: "payments", anchor: "addenda", count: s.addendumToDecide });
  // priced without VAT before the registration (approved from the home card, a draft…): fix or cancel it (review, Dec 2026)
  if (accepted && s.can.contract && s.can.manageContract && (s.addendumBeforeVat ?? 0) > 0) items.push({ key: "addendumBeforeVat", group: 1, tab: "payments", anchor: "addenda", count: s.addendumBeforeVat });
  if (accepted && s.can.contract && s.can.manageContract && (s.addendumToSend ?? 0) > 0) items.push({ key: "addendumSend", group: 1, tab: "payments", anchor: "addenda", count: s.addendumToSend });
  if (accepted && s.can.manageProject && s.can.contract && (s.sheetDraft ?? 0) > 0) items.push({ key: "sheetDraft", group: 1, tab: "execution", anchor: "measurements", count: s.sheetDraft });
  if (accepted && s.warranty !== false && s.can.manageProject && (s.openMaintenance ?? 0) > 0) items.push({ key: "maintenance", group: 1, tab: s.handedOver ? "warranty" : "execution", count: s.openMaintenance });
  // 2 — money due (late payments are listed above, before remarks; a payment whose receipt waits is the transfer item)
  if (s.can.contract && (s.requestable ?? 0) > 0) items.push({ key: "request", group: 2, tab: "payments", anchor: "payments", count: s.requestable });
  // 3 — waiting on the client
  // the reminder is the client-page card's WhatsApp: only who can send the link (integration review, Dec 2026)
  if (s.status === "sent" && s.can.contract && s.can.manageContract && !s.beforeVat) items.push({ key: "awaitContract", group: 3, tab: "contract", anchor: "client-page" });
  if (accepted && s.stageWithClient && s.can.execution) items.push({ key: s.supply ? "awaitDelivery" : "awaitStage", group: 3, tab: "execution" });
  if (accepted && s.sheetWithClient && s.can.execution) items.push({ key: "awaitSheet", group: 3, tab: "execution", anchor: "measurements" });
  if (accepted && s.addendumWithClient && s.can.contract) items.push({ key: "awaitAddendum", group: 3, tab: "payments", anchor: "addenda" });
  const rank = (i: NeedItem) => (i.key === "late" ? 1 : i.group);
  return items.sort((a, b) => rank(a) - rank(b));
}

type LateIn = { id?: string | null; seq?: number; label?: string; kind?: string; amount: number; status: string; paid_amount?: number; late_days?: number | null; waits_for?: number | null };
type LateAddendum = { id: string; number: string; title: string; total: number; status: string; payment_status: string; paid_amount?: number; late_days?: number | null };

/**
 * Late money for «يحتاج إجراء»: requested contract payments and accepted additional works past their day with
 * something left, except those whose transfer receipt waits (that one is the transfer item — per payment, not
 * «any receipt hides every late payment», Sara, Dec 2026).
 */
export function lateRows(
  payments: readonly LateIn[], addenda: readonly LateAddendum[], proofs: readonly { target: string; status: string }[],
  /** only an accepted contract owes money: before the client signs nothing can be late (Sara, Dec 2026) */
  accepted: boolean,
) {
  if (!accepted) return [];
  const waiting = new Set(proofs.filter((x) => x.status === "pending").map((x) => x.target));
  return [...payments, ...addendumPaymentRows(addenda)]
    .map((x) => ({ ...x, left: x.status === "paid" ? 0 : Math.max(0, Math.round((x.amount - (x.paid_amount ?? 0)) * 100) / 100) }))
    // a payment waiting for an earlier one isn't late (it can't be paid yet)
    .filter((x) => x.status === "requested" && (x.late_days ?? 0) > 0 && x.left > 0 && !(x.id && waiting.has(x.id)) && !("waits_for" in x && x.waits_for));
}

/** ?tab= / #anchor → the tab to open (a tab the viewer doesn't have falls back to «now»). */
export function openTab(requested: string | null | undefined, tabs: FileTab[], hash?: string | null): FileTab {
  if (requested && (tabs as string[]).includes(requested)) return requested as FileTab;
  // links kept from the contract page (#payments) and to a section of the execution tab
  if (hash === "payments" && tabs.includes("payments")) return "payments";
  if ((hash === "measurements" || hash === "client-notes") && tabs.includes("execution")) return "execution";
  return "now";
}

type TodayInput = {
  id: string; status?: "draft" | "sent" | "accepted" | "cancelled"; start_date: string; done: boolean; lastVisit: string | null; late?: boolean;
  /** a supply-only order: nobody visits its site */
  supply?: boolean;
};

/**
 * «مشاريعي اليوم» on the field supervisor's home: accepted projects that have started and aren't handed over.
 * Late ones first, then those with no visit today (Riyadh day), then the rest.
 */
export function todayProjects<T extends TodayInput>(list: T[], today: string): (T & { visitedToday: boolean })[] {
  const day = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(iso));
  const rank = (x: { late?: boolean; visitedToday: boolean }) => (x.late ? 0 : x.visitedToday ? 2 : 1);
  return list
    .filter((p) => (p.status ?? "accepted") === "accepted" && !p.done && !p.supply && p.start_date <= today)
    .map((p) => ({ ...p, visitedToday: p.lastVisit != null && day(p.lastVisit) === today }))
    .sort((a, b) => rank(a) - rank(b));
}

/** The bill of quantities / framing plan exist only for measured work: a supply-and-install contract (items) has none. */
export const showsQuantities = (service: string, canSee: boolean) => canSee && service !== "items";

/** Days a running project is past its delivery day (0 when not late, handed over or not yet accepted). */
export function deliveryLate(p: { delivery: string; today: string; handedOver: boolean; status: string }): number {
  // the same rule as the projects list and map (projectLate): late once the delivery day has passed
  if (p.status !== "accepted" || p.handedOver || !(p.delivery < p.today)) return 0;
  return Math.round((Date.parse(`${p.today}T00:00:00Z`) - Date.parse(`${p.delivery}T00:00:00Z`)) / 86_400_000);
}

/**
 * The header's dates (owner, Dec 2026: «the warranty line follows the contract»): under way → start +
 * delivery; handed over → the handover day, and the warranty's end only when the contract has a warranty —
 * without one the warranty is never mentioned.
 */
export function headerDates(p: { handedOver: boolean; warranty: boolean }): ("start" | "delivery" | "handed" | "warrantyEnd")[] {
  if (!p.handedOver) return ["start", "delivery"];
  return p.warranty ? ["handed", "warrantyEnd"] : ["handed"];
}
