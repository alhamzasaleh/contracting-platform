import { ContractView } from "@/components/contracts/contract-views";
import type { ContractDetail } from "@/lib/data/contracts";
import { previewNoop, previewShare } from "../../../preview-actions";
import { SAMPLE_CONTRACT } from "../../../sample-contracts";
import { SAMPLE_ORG } from "../../../sample-quotes";

/** A sent contract without a warranty (0 months): no warranty clause, obligation nor maintenance. */
const DATA: ContractDetail = { ...SAMPLE_CONTRACT, contract: { ...SAMPLE_CONTRACT.contract, warranty_months: 0 } };

export default function P() {
  return (
    <ContractView
      detail={DATA}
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
