import { ContractView } from "@/components/contracts/contract-views";
import { previewNoop, previewShare } from "../../../preview-actions";
import { SAMPLE_ITEMS_CONTRACT as ORDER } from "../../../sample-items-contract";
import { SAMPLE_ORG } from "../../../sample-quotes";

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
