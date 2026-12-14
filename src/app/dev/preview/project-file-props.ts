import type { ProjectFile } from "@/components/projects/project-file";
import type { ContractDetail } from "@/lib/data/contracts";
import type { ProjectDetail } from "@/lib/data/projects";
import { previewNoop, previewShare, previewStageReport } from "./preview-actions";
import { projectRevenue } from "@/lib/finance";
import { SAMPLE_ORG } from "./sample-quotes";

type Props = React.ComponentProps<typeof ProjectFile>;

/** The project file's preview props (owner, Dec 2026): the same actions as the real page, all no-ops. */
export function contractSide(detail: ContractDetail): NonNullable<Props["contract"]> {
  return {
    detail,
    org: SAMPLE_ORG,
    actions: { send: previewNoop, revoke: previewNoop, cancel: previewNoop, share: previewShare, revokeShare: previewNoop, linkSub: previewNoop },
    addendaActions: { save: previewNoop, send: previewNoop, cancel: previewNoop, decide: previewNoop, paid: previewNoop, saveCost: previewNoop },
    termsSave: previewNoop,
    requestPayment: previewNoop,
    recordPayment: previewNoop,
    recordProof: previewNoop,
    refundMeasurement: previewNoop,
    transferActions: { confirm: previewNoop, reject: previewNoop },
    hasTransferAccount: true,
  };
}

export function projectSide(data: ProjectDetail): NonNullable<Props["project"]> {
  return {
    data,
    actions: {
      checkIn: previewNoop, uploadPhoto: previewNoop as never, saveProgress: previewNoop, draftReport: previewStageReport, updateNote: previewNoop,
      saveSite: previewNoop, readSiteLink: previewNoop as never, resyncStages: previewNoop as never,
      measure: { save: previewNoop as never, send: previewNoop, remove: previewNoop, refund: previewNoop },
    },
  };
}

/**
 * One project on both sides of a file preview (Sara, Dec 2026: C-2026-004 read «جبس» here and «دهانات» on the
 * client's page): the contract side takes the project's own number, service, name and client.
 */
export function sameProject(c: ContractDetail, p: ProjectDetail): ContractDetail {
  return {
    ...c,
    contract: {
      ...c.contract, number: p.contract.number, service: p.contract.service,
      // its dates and acceptance are the project's (a stage is never confirmed before the contract was signed)
      start_date: p.contract.start_date, duration_days: p.contract.duration_days, warranty_months: p.contract.warranty_months,
      ...(c.contract.status === "accepted" ? { accepted_at: p.contract.accepted_at, accepted_name: p.client.name } : {}),
    },
    quote: { ...c.quote, title: p.contract.title },
    client: { ...c.client, name: p.client.name, number: p.client.number ?? c.client.number, phone: p.client.phone ?? c.client.phone, city: p.client.city, district: p.client.district },
    surveyHref: null,
    // the same measurement sheets on both sides; no credit note for a sheet this project doesn't have
    measurements: c.measurements && p.measure
      ? { ...c.measurements, sheets: c.measurements.sheets.map((s) => ({ ...s, status: p.measure!.sheets.find((m) => m.number === s.number)?.status ?? s.status })).filter((s) => p.measure!.sheets.some((m) => m.number === s.number)) }
      : c.measurements,
    creditNotes: (c.creditNotes ?? []).filter((n) => (p.measure?.sheets ?? []).some((m) => n.label.includes(m.number))),
    // a stage payment names a stage of THIS project (the contract sample is a paint job; the file's project is gypsum)
    payments: c.payments.map((x) => ((x.due_event as string) === "stage" && !p.stages.some((s) => s.name === x.label)
      ? { ...x, label: (p.stages.find((s) => s.payment_event === "board_closing") ?? p.stages[Math.floor(p.stages.length / 2)])?.name ?? x.label }
      : x)),
  };
}

/**
 * A contract the client hasn't signed: nothing asked, paid, invoiced or added yet (Sara, Dec 2026: the draft
 * and sent previews showed a late payment and accepted additional works).
 */
export function notSigned(c: ContractDetail, status: "draft" | "sent"): ContractDetail {
  return {
    ...c,
    contract: { ...c.contract, status, accepted_at: null, accepted_name: null, accepted_ip: null, accepted_user_agent: null, signed: false },
    payments: c.payments.filter((x) => x.kind !== "measurement").map((x) => ({ ...x, status: "pending", paid_amount: 0, late_days: null, requestable: false })),
    receipts: [],
    invoices: [],
    addenda: [],
    transferProofs: [],
    measurements: undefined,
    creditNotes: [],
    reward: c.reward && { ...c.reward, status: "expected", voucher: null },
    link: status === "draft" ? { ...c.link, active: false, first_seen_at: null, open_count: 0, last_opened_at: null } : c.link,
  };
}

/**
 * The project's money as its contract says (Sara, Dec 2026: the costs tab read «18,400» against an agreed
 * 18,392.46): the value before VAT = contract total − VAT + accepted additional works + signed sheets, by the
 * app's own rule, and the partner's reward on the contract's value.
 */
export function sameMoney(p: ProjectDetail, c: ContractDetail): ProjectDetail {
  if (!p.cost) return p;
  const vat = c.quote.view.vat ?? 0;
  const revenue = projectRevenue({
    total: c.contract.total, vat,
    addenda: (c.addenda ?? []).filter((a) => a.status === "accepted").reduce((s, a) => s + a.total, 0),
    measured: (c.measurements?.sheets ?? []).filter((m) => m.status === "approved").reduce((s, m) => s + m.diff_subtotal, 0),
  });
  const reward = p.cost.reward && { ...p.cost.reward, amount: Math.round((c.contract.total - vat) * p.cost.reward.percent) / 100 };
  return { ...p, cost: { ...p.cost, revenue, reward } };
}
