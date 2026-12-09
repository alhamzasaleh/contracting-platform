import { revokeShareLink, shareProjectLink } from "../../quotations/actions";
import { getTranslations } from "next-intl/server";
import { ContractView } from "@/components/contracts/contract-views";
import { PageHeader } from "@/components/shell/app-shell";
import { requirePermission } from "@/lib/auth/session";
import { contractIssued, documentBank } from "@/lib/bank";
import { loadContract } from "@/lib/data/contracts";
import { orgLogoUrl } from "@/lib/org";
import { recordMeasurementRefund } from "../../projects/actions";
import { confirmTransferProof, recordPayment, recordPaymentProof, rejectTransferProof } from "../../reports/actions";
import { cancelAddendum, cancelContract, decideAddendum, recordAddendumPayment, requestPayment, saveAddendumCost, revokeLinks, saveAddendum, saveContractTerms, sendAddendum, sendContract } from "../actions";

export default async function ContractPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await requirePermission("quotes.view");
  const t = await getTranslations("contract");
  const [detail, logoUrl] = await Promise.all([loadContract(session, decodeURIComponent(number)), orgLogoUrl(session.organization)]);
  const o = session.organization;
  return (
    <div>
      <PageHeader title={t("title")} />
      <ContractView
        detail={detail}
        org={{ name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, vat_number: o.vat_number, phone: o.phone, city: o.city, address: o.address, signatory_name: o.signatory_name, signatory_title: o.signatory_title, ...documentBank(contractIssued(detail.contract.status, detail.contract.bank), detail.contract.bank, o), logoUrl }}
        actions={{ send: sendContract, revoke: revokeLinks, cancel: cancelContract, share: shareProjectLink, revokeShare: revokeShareLink }}
        addendaActions={{ save: saveAddendum, send: sendAddendum, cancel: cancelAddendum, decide: decideAddendum, paid: recordAddendumPayment, saveCost: saveAddendumCost }}
        termsSave={saveContractTerms}
        requestPayment={requestPayment}
        recordPayment={recordPayment}
        recordProof={recordPaymentProof}
        refundMeasurement={recordMeasurementRefund}
        transferActions={{ confirm: confirmTransferProof, reject: rejectTransferProof }}
        hasTransferAccount={!!o.bank_iban}
      />
    </div>
  );
}
