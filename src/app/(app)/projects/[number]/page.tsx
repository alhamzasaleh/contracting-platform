import { getTranslations } from "next-intl/server";
import { ProjectFile } from "@/components/projects/project-file";
import { PageHeader } from "@/components/shell/app-shell";
import { can, requireAnyPermission } from "@/lib/auth/session";
import { contractIssued, documentBank } from "@/lib/bank";
import { loadContract } from "@/lib/data/contracts";
import { loadProject } from "@/lib/data/projects";
import { orgLogoUrl } from "@/lib/org";
import { revokeShareLink, shareProjectLink } from "../../quotations/actions";
import { linkOrderSubcontractor } from "../../quotations/items-actions";
import { confirmTransferProof, recordPayment, recordPaymentProof, rejectTransferProof } from "../../reports/actions";
import { cancelAddendum, cancelContract, decideAddendum, recordAddendumPayment, requestPayment, revokeLinks, saveAddendum, saveAddendumCost, saveContractTerms, sendAddendum, sendContract } from "../../contracts/actions";
import { checkIn, deleteMeasurement, draftReport, readSiteLink, recordMeasurementRefund, resyncStages, saveMeasurement, saveProgress, saveProjectSite, sendMeasurement, updateNote, uploadPhoto } from "../actions";

/**
 * «ملف المشروع» (owner, Dec 2026): one page per project from the contract draft to the end of the warranty.
 * quotes.view loads the contract side (text, payments, addenda, documents); projects.view loads the execution
 * of an accepted contract — a field supervisor gets execution only, without any amount.
 */
export default async function ProjectPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ m?: string; tab?: string }> }) {
  const session = await requireAnyPermission(["projects.view", "quotes.view"]);
  const t = await getTranslations("projectFile");
  const { number: raw } = await params;
  const number = decodeURIComponent(raw);
  const { m, tab } = await searchParams;
  const [detail, logoUrl] = await Promise.all([can(session, "quotes.view") ? loadContract(session, number) : Promise.resolve(null), orgLogoUrl(session.organization)]);
  // the execution side exists once the client accepted (loadProject refuses anything else)
  const data = can(session, "projects.view") && (!detail || detail.contract.status === "accepted") ? await loadProject(session, number) : null;
  const o = session.organization;
  return (
    <div className="min-w-0">
      <PageHeader title={t("pageTitle")} />
      <ProjectFile
        // a measurement sheet link (?m=MS-…, notifications) opens the execution tab, where the sheets are
        tab={typeof m === "string" ? "execution" : typeof tab === "string" ? tab : null}
        focusMeasure={typeof m === "string" ? m : null}
        // a visit is the site people's next step; the owner checks in from the execution tab when he is there
        onSite={session.role === "field" || session.role === "supervisor"}
        canBook={can(session, "schedule.manage")}
        contract={detail ? {
          detail,
          org: { name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, vat_number: o.vat_number, phone: o.phone, city: o.city, address: o.address, signatory_name: o.signatory_name, signatory_title: o.signatory_title, ...documentBank(contractIssued(detail.contract.status, detail.contract.bank), detail.contract.bank, o), logoUrl },
          actions: { send: sendContract, revoke: revokeLinks, cancel: cancelContract, share: shareProjectLink, revokeShare: revokeShareLink, linkSub: linkOrderSubcontractor },
          addendaActions: { save: saveAddendum, send: sendAddendum, cancel: cancelAddendum, decide: decideAddendum, paid: recordAddendumPayment, saveCost: saveAddendumCost },
          termsSave: saveContractTerms,
          requestPayment,
          recordPayment,
          recordProof: recordPaymentProof,
          refundMeasurement: recordMeasurementRefund,
          transferActions: { confirm: confirmTransferProof, reject: rejectTransferProof },
          hasTransferAccount: !!o.bank_iban,
        } : undefined}
        project={data ? {
          data,
          actions: {
            checkIn, uploadPhoto, saveProgress, draftReport, updateNote, saveSite: saveProjectSite, readSiteLink, resyncStages,
            measure: { save: saveMeasurement, send: sendMeasurement, remove: deleteMeasurement, refund: recordMeasurementRefund },
          },
        } : undefined}
      />
    </div>
  );
}
