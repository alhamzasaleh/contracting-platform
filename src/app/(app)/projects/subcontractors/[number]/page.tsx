import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { PageHeader } from "@/components/shell/app-shell";
import { can, requirePermission } from "@/lib/auth/session";
import { loadSubcontractors } from "@/lib/data/subcontractors";
import { SUB_NUMBER_RE } from "@/lib/subcontractors/statement";
import { addSubPayment, addSubPaymentProof, cancelSubPayment, addSubReceipt, addSubReceiptProof, cancelSubReceipt, recordSubCreditNote, recordSubCreditNoteFile, removeSubCreditNote, setSubInvoice, setSubInvoiceFile, addSubWork, deleteSubWork, issueSubLink, extendSubLink, revokeSubLinks, saveAgreement, sendSubAgreement, withdrawSubAgreement, answerAgreementVat, saveSubcontractor, findSubByPhone, setAgreementStatus } from "../../../purchases/actions";

/** One subcontractor's page (piece 3, Dec 2026): his account, agreements by project, vouchers, his link. */
export default async function SubcontractorPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await requirePermission("purchases.view");
  if (!can(session, "costs.view")) redirect("/projects");
  if (!SUB_NUMBER_RE.test(number)) notFound();
  const data = await loadSubcontractors(session);
  const sub = data.subs.find((s) => s.number === number);
  if (!sub) notFound();
  const t = await getTranslations("subs");
  return (
    <div className="min-w-0">
      <Link href="/projects/subcontractors" className="mb-2 inline-flex min-h-11 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground" data-testid="sub-back">
        <ChevronRight className="size-4 ltr:rotate-180" aria-hidden /> {t("backToList")}
      </Link>
      <PageHeader title={sub.name} />
      <SubcontractorsView
        single
        data={{ ...data, subs: [sub], agreements: data.agreements.filter((g) => g.subcontractor_id === sub.id), links: (data.links ?? []).filter((l) => l.subcontractor_id === sub.id) }}
        orgName={session.organization.name}
        actions={{ saveSub: saveSubcontractor, findPhone: findSubByPhone, saveAgreement, answerVat: answerAgreementVat, setAgreementStatus, addWork: addSubWork, deleteWork: deleteSubWork, addPayment: addSubPayment, addPaymentProof: addSubPaymentProof, cancelPayment: cancelSubPayment, addReceipt: addSubReceipt, addReceiptProof: addSubReceiptProof, cancelReceipt: cancelSubReceipt, recordCredit: recordSubCreditNote, recordCreditFile: recordSubCreditNoteFile, removeCredit: removeSubCreditNote, setInvoice: setSubInvoice, setInvoiceFile: setSubInvoiceFile, issueLink: issueSubLink, extendLink: extendSubLink, revokeLinks: revokeSubLinks, sendAgreement: sendSubAgreement, withdrawAgreement: withdrawSubAgreement }}
      />
    </div>
  );
}
