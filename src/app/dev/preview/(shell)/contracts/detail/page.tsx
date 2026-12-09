import { ContractView } from "@/components/contracts/contract-views";
import type { ContractDetail } from "@/lib/data/contracts";
import { previewNoop, previewShare } from "../../../preview-actions";
import { SAMPLE_CONTRACT, SAMPLE_PAYMENTS } from "../../../sample-contracts";
import { SAMPLE_ORG } from "../../../sample-quotes";

/** Accepted by the client: signing payment requested (9 days ago) and partly paid, material supply waiting for staff to request it. */
const ACCEPTED: ContractDetail = {
  ...SAMPLE_CONTRACT,
  contract: { ...SAMPLE_CONTRACT.contract, status: "accepted", accepted_at: "2026-11-23T10:15:00Z", accepted_name: SAMPLE_CONTRACT.client.name, accepted_ip: "188.48.10.20", accepted_user_agent: "Mozilla/5.0 (iPhone)", signed: true },
  payments: SAMPLE_PAYMENTS.map((p, i) => ({
    ...p,
    id: `pay-${p.seq}`,
    status: i === 0 ? "requested" : "pending",
    paid_amount: i === 0 ? Math.round(p.amount / 2) : 0,
    requestable: p.due_event === "material_supply",
    // requested 9 days ago: the WhatsApp reminder says it's late
    late_days: i === 0 ? 9 : null,
  })),
  // quantity settlement: one sheet signed by the client (+517.50), one still with him
  measurements: {
    sheets: [
      { number: "MS-2026-001", status: "approved", diff_subtotal: 450, diff_total: 517.5, credit_amount: 0, refunded_at: null },
      { number: "MS-2026-002", status: "sent", diff_subtotal: -190, diff_total: -218.5, credit_amount: 0, refunded_at: null },
    ],
    net: 450,
    total: 517.5,
    owed: 0,
  },
  creditNotes: [{ number: "CN-2026-001", label: "MS-2026-000 — تسوية الأمتار", amount: 109.25, paid_on: "2026-11-24" }],
  // the client uploaded a transfer receipt for the rest of the signing payment; the AI read another date
  transferProofs: [
    {
      id: "tp1", target: "pay-1", amount: SAMPLE_PAYMENTS[0].amount - Math.round(SAMPLE_PAYMENTS[0].amount / 2), date: "2026-11-29", reference: "FT26333K7Q",
      flags: ["date_differs"], status: "pending", reason: null, created_at: "2026-11-29T18:20:00Z", file_type: "image/jpeg",
      read: { amount: SAMPLE_PAYMENTS[0].amount - Math.round(SAMPLE_PAYMENTS[0].amount / 2), date: "2026-11-28", reference: "FT26333K7Q", beneficiary_iban: "SA03**************167519", beneficiary_name: "مؤسسة لاست كوت" },
    },
    // an earlier receipt finance confirmed: its file stays reachable from the payment
    {
      id: "tp-c", target: "pay-1", amount: Math.round(SAMPLE_PAYMENTS[0].amount / 2), date: "2026-11-20", reference: "FT26324A1B",
      flags: [], status: "confirmed", reason: null, recorded: true, created_at: "2026-11-20T09:10:00Z", decided_at: "2026-11-20T11:00:00Z", file_type: "application/pdf", read: null,
    },
    // a transfer finance recorded with the bank's proof attached (owner, Dec 2026)
    {
      id: "tp-s", target: "pay-1", amount: 1000, date: "2026-11-18", reference: "BANK-551", by_staff: true,
      flags: ["duplicate_reference"], status: "confirmed", reason: null, recorded: true, created_at: "2026-11-18T09:10:00Z", decided_at: "2026-11-18T09:10:00Z", file_type: "image/jpeg", read: null,
    },
    // an earlier one finance rejected this week: the client is told from the owner's WhatsApp
    { id: "tp0", target: "pay-1", amount: 5000, date: "2026-11-25", reference: null, flags: ["unreadable"], status: "rejected", reason: "الصورة ما تبيّن المبلغ — أرسل لقطة الإيصال كاملة", created_at: "2026-11-25T10:00:00Z", file_type: "image/jpeg", read: null },
  ],
};

export default function P() {
  return (
    <ContractView
      detail={ACCEPTED}
      org={SAMPLE_ORG}
      base="/dev/preview"
      actions={{ send: previewNoop, revoke: previewNoop, cancel: previewNoop, share: previewShare, revokeShare: previewNoop }}
      addendaActions={{ save: previewNoop, send: previewNoop, cancel: previewNoop, decide: previewNoop, paid: previewNoop, saveCost: previewNoop }}
      termsSave={previewNoop}
      requestPayment={previewNoop}
      recordPayment={previewNoop}
      recordProof={previewNoop}
      transferActions={{ confirm: previewNoop, reject: previewNoop }}
    />
  );
}
