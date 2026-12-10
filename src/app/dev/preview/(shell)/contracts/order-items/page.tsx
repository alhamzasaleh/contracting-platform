import { ContractView } from "@/components/contracts/contract-views";
import type { ContractDetail } from "@/lib/data/contracts";
import type { ClientView } from "@/lib/quotes";
import { previewNoop, previewShare } from "../../../preview-actions";
import { SAMPLE_CONTRACT } from "../../../sample-contracts";
import { SAMPLE_ITEMS_ORDER, SAMPLE_ITEMS_VIEW } from "../../../sample-items";
import { SAMPLE_ORG } from "../../../sample-quotes";

/** An items order (cameras): made when the client accepted the quote — no contract text. */
const ORDER: ContractDetail = {
  ...SAMPLE_CONTRACT,
  contract: { ...SAMPLE_CONTRACT.contract, number: "C-2026-012", service: "items", status: "accepted", total: SAMPLE_ITEMS_VIEW.total, start_date: "2026-12-10", duration_days: 3, warranty_months: 12, accepted_at: "2026-12-09T18:40:00Z", accepted_name: SAMPLE_CONTRACT.client.name, accepted_ip: "188.48.10.20", accepted_user_agent: "Mozilla/5.0 (iPhone)", signed: false },
  quote: { ...SAMPLE_CONTRACT.quote, title: "كاميرات فيلا الملقا", number: "Q-2026-011", version: 1, view: SAMPLE_ITEMS_VIEW as unknown as ClientView, notes: null },
  payments: SAMPLE_ITEMS_ORDER.payments.map((p, i) => ({ ...p, due_event: p.due_event as ContractDetail["payments"][number]["due_event"], id: `pay-${p.seq}`, paid_amount: 0, requestable: false, late_days: i === 0 ? 1 : null })),
  addenda: [], receipts: [], invoices: [], transferProofs: [], measurements: undefined, creditNotes: [], materialCost: null,
};

export default function P() {
  return (
    <ContractView
      detail={ORDER}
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
