import { ContractView } from "@/components/contracts/contract-views";
import type { ContractDetail } from "@/lib/data/contracts";
import { previewNoop, previewShare } from "../../../preview-actions";
import { SAMPLE_CONTRACT } from "../../../sample-contracts";
import { SAMPLE_ORG } from "../../../sample-quotes";

/** Sent before the company registered for VAT (owner, Dec 2026): never sent nor reminded — cancel and make a new one. */
const SENT: ContractDetail = {
  ...SAMPLE_CONTRACT,
  contract: { ...SAMPLE_CONTRACT.contract, status: "sent" },
  payments: SAMPLE_CONTRACT.payments.map((p) => ({ ...p, id: `pay-${p.seq}`, status: "pending", paid_amount: 0, requestable: false })),
  addenda: [],
  receipts: [],
  // a view-only link given to the client's engineer
  beforeVat: true,
  shareLink: { expires_at: "2027-12-31T21:00:00Z", open_count: 2, last_opened_at: "2026-12-05T10:00:00Z" },
};

export default function P() {
  return (
    <ContractView
      detail={SENT}
      org={SAMPLE_ORG}
      base="/dev/preview"
      actions={{ send: previewNoop, revoke: previewNoop, cancel: previewNoop, share: previewShare, revokeShare: previewNoop }}
      addendaActions={{ save: previewNoop, send: previewNoop, cancel: previewNoop, decide: previewNoop, paid: previewNoop }}
      termsSave={previewNoop}
      requestPayment={previewNoop}
    />
  );
}
