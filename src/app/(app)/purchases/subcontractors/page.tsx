import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { can, requirePermission } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { loadSubcontractors } from "@/lib/data/subcontractors";
import { addSubPayment, addSubPaymentProof, cancelSubPayment, addSubWork, deleteSubWork, issueSubLink, revokeSubLinks, saveAgreement, saveSubcontractor, setAgreementStatus } from "../actions";

export default async function SubcontractorsPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const session = await requirePermission("purchases.view");
  // agreements, work and payments are amounts: costs.view (owner, Dec 2026). A field supervisor sees his
  // projects' subcontractors, scope and progress in the project file.
  if (!can(session, "costs.view")) redirect("/purchases");
  const { s } = await searchParams;
  return (
    <SubcontractorsView
      data={await loadSubcontractors(session)}
      orgName={session.organization.name}
      highlight={typeof s === "string" ? s : null}
      actions={{ saveSub: saveSubcontractor, saveAgreement, setAgreementStatus, addWork: addSubWork, deleteWork: deleteSubWork, addPayment: addSubPayment, addPaymentProof: addSubPaymentProof, cancelPayment: cancelSubPayment, issueLink: issueSubLink, revokeLinks: revokeSubLinks }}
    />
  );
}
