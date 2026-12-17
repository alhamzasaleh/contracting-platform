import type { ContractDetail } from "@/lib/data/contracts";
import type { ProjectDetail } from "@/lib/data/projects";
import type { PortalData, PortalStage } from "@/lib/portal";
import type { ClientView } from "@/lib/quotes";
import { deliveryDate } from "@/lib/contracts";
import { SAMPLE_ITEMS_CONTRACT } from "./sample-items-contract";
import { SAMPLE_ITEMS_ORDER, SAMPLE_SUPPLY_VIEW } from "./sample-items";
import { SAMPLE_PROJECT as BASE } from "./sample-projects";

/**
 * «توريد فقط», piece B (Saleh, 17 Dec 2026): one order told at every step — 4 cartons of Cat6 for
 * «شبكة فيلا الملقا» (Abdulaziz's example a: 2,875 = 862.50 on acceptance + 2,012.50 on receipt).
 * waiting = accepted, items not delivered yet · delivered = sent to the client with a photo, two
 * working days to confirm · remarked = he wrote a remark · received = he signed · deemed = taken as received.
 */
export type SupplyState = "waiting" | "delivered" | "remarked" | "received" | "deemed";
export const SUPPLY_STATES: SupplyState[] = ["waiting", "delivered", "remarked", "received", "deemed"];

const NUMBER = "C-2026-013";
const TITLE = "شبكة فيلا الملقا";
const ACCEPTED = "2026-12-14T09:10:00Z";
const START = "2026-12-14";
const PHOTO = "/brand/lastcoat-avatar-basalt.svg";
const view = SAMPLE_SUPPLY_VIEW as unknown as ClientView;
const total = SAMPLE_SUPPLY_VIEW.total;
const first = Math.round(total * 30) / 100;

function stage(state: SupplyState): { status: PortalStage["status"]; sent_at: string | null; deemed_at: string | null; confirmed_at: string | null; confirmed_name: string | null } {
  switch (state) {
    case "waiting": return { status: "pending", sent_at: null, deemed_at: null, confirmed_at: null, confirmed_name: null };
    // sent Thursday 11:00 Riyadh → the same hour on the second working day (Sunday; Friday is off)
    case "delivered": case "remarked": return { status: "awaiting_client", sent_at: "2026-12-17T08:00:00Z", deemed_at: "2026-12-20T08:00:00Z", confirmed_at: null, confirmed_name: null };
    case "received": return { status: "confirmed", sent_at: "2026-12-16T08:00:00Z", deemed_at: "2026-12-17T08:00:00Z", confirmed_at: "2026-12-16T13:20:00Z", confirmed_name: "عبدالله المانع" };
    case "deemed": return { status: "confirmed", sent_at: "2026-12-14T08:00:00Z", deemed_at: "2026-12-16T08:00:00Z", confirmed_at: "2026-12-16T08:00:00Z", confirmed_name: null };
  }
}
const received = (s: SupplyState) => s === "received" || s === "deemed";
const REMARK = { id: "n1", body: "كرتون واحد غلافه مفتوح، أبغى أتأكد إن الطول كامل", photos: [], status: "new" as const, reply: null, stage_id: "s1", created_at: "2026-12-17T12:30:00Z" };

export function supplyProject(state: SupplyState): ProjectDetail {
  const s = stage(state);
  return {
    ...BASE,
    contract: { ...BASE.contract, number: NUMBER, service: "items", title: TITLE, warranty_months: 0, start_date: START, duration_days: 3, accepted_at: ACCEPTED, supply: true, supplyItems: SAMPLE_SUPPLY_VIEW.items },
    client: { ...BASE.client, name: "عبدالله المانع" },
    measure: undefined, addenda: [], subcontractors: [], visits: [], maintenance: [], openMaintenance: 0,
    notes: state === "remarked" ? [REMARK] : [],
    payments: [
      { seq: 1, label: "دفعة مقدمة", amount: first, due_event: "signing", status: "paid", paid_amount: first },
      { seq: 2, label: "الدفعة الأخيرة", amount: Math.round((total - first) * 100) / 100, due_event: "handover", status: received(state) ? "requested" : "pending", paid_amount: 0 },
    ],
    dates: { start: START, delivery: deliveryDate(START, 3, 0), extraDays: 0, warrantyEnd: null },
    cost: null,
    stageSync: null,
    stages: [{
      ...BASE.stages[0], id: "s1", seq: 1, name: "التسليم والاستلام", is_final: true, payment_event: "handover", progress: s.status === "pending" ? 0 : 100,
      report: null, report_ai: false, report_sent_at: null, signed: state === "received", ...s,
      updates: s.sent_at ? [{ id: "u1", progress: 100, note: "وصلت 4 كراتين، مخزّنة في غرفة الخدمات", photos: [{ path: "p1", url: PHOTO }], created_at: s.sent_at, visible: true }] : [],
    }],
  };
}

export function supplyContract(state: SupplyState): ContractDetail {
  return {
    ...SAMPLE_ITEMS_CONTRACT,
    contract: { ...SAMPLE_ITEMS_CONTRACT.contract, number: NUMBER, total, start_date: START, duration_days: 3, warranty_months: 0, accepted_at: ACCEPTED, accepted_name: "عبدالله المانع" },
    client: { ...SAMPLE_ITEMS_CONTRACT.client, name: "عبدالله المانع" },
    quote: { ...SAMPLE_ITEMS_CONTRACT.quote, title: TITLE, number: "Q-2026-012", view },
    payments: [
      { ...SAMPLE_ITEMS_CONTRACT.payments[0], label: "دفعة مقدمة", percent: 30, amount: first, due_event: "signing", status: "paid", paid_amount: first, late_days: null },
      { ...SAMPLE_ITEMS_CONTRACT.payments[1], label: "الدفعة الأخيرة", percent: 70, amount: Math.round((total - first) * 100) / 100, due_event: "handover", status: received(state) ? "requested" : "pending", paid_amount: 0, late_days: null },
    ],
  };
}

export function supplyPortal(state: SupplyState): PortalData {
  const s = stage(state);
  return {
    ...SAMPLE_ITEMS_ORDER,
    project: TITLE,
    client: { ...SAMPLE_ITEMS_ORDER.client, name: "عبدالله المانع", id_number: "1000000008" },
    contract: { ...SAMPLE_ITEMS_ORDER.contract, number: NUMBER, total, start_date: START, duration_days: 3, warranty_months: 0, accepted_at: ACCEPTED, accepted_name: "عبدالله المانع" },
    quote: { ...SAMPLE_ITEMS_ORDER.quote, number: "Q-2026-012", client_view: view },
    payments: [
      { seq: 1, label: "دفعة مقدمة", percent: 30, amount: first, due_event: "signing", status: "paid" },
      { seq: 2, label: "الدفعة الأخيرة", percent: 70, amount: Math.round((total - first) * 100) / 100, due_event: "handover", status: received(state) ? "requested" : "pending" },
    ],
    bankDue: received(state) ? [{ label: "الدفعة الأخيرة", amount: Math.round((total - first) * 100) / 100, kind: "schedule", seq: 2, due_event: "handover", name: "الدفعة الأخيرة" }] : [],
    warranty: null,
    addenda: [], measurements: [], creditNotes: [], transferProofs: [],
    execution: {
      stages: [{ id: "s1", seq: 1, name: "التسليم والاستلام", is_final: true, progress: s.status === "pending" ? 0 : 100, report: null, photos: s.sent_at ? [PHOTO] : [], ...s }],
      notes: state === "remarked" ? [REMARK] : [],
    },
  };
}
