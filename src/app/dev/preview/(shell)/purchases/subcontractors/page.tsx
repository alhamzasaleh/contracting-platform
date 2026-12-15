import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { previewNoop, previewSubLink } from "../../../preview-actions";
import { SAMPLE_SUBS } from "../../../sample-subs";

export default function P() {
  return (
    <SubcontractorsView
      data={SAMPLE_SUBS}
      base="/dev/preview"
      orgName="مؤسسة لاست كوت"
      actions={{ saveSub: previewNoop as never, saveAgreement: previewNoop, setAgreementStatus: previewNoop, addWork: previewNoop, deleteWork: previewNoop, addPayment: previewNoop, addPaymentProof: previewNoop, cancelPayment: previewNoop, issueLink: previewSubLink, revokeLinks: previewNoop }}
    />
  );
}
