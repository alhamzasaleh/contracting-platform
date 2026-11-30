import { getTranslations } from "next-intl/server";
import { ReportsView } from "@/components/finance/reports-view";
import { PageHeader } from "@/components/shell/app-shell";
import { requirePermission } from "@/lib/auth/session";
import { loadOwnerFinance } from "@/lib/data/finance";
import { loadTransferProofs } from "@/lib/data/transfers";
import { createClient } from "@/lib/supabase/server";
import { confirmTransferProof, recordPayment, rejectTransferProof, requestPayment, setExpectedDate } from "./actions";

export default async function ReportsPage() {
  const session = await requirePermission("finance.view");
  const t = await getTranslations("finance");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  // transfer receipts the clients sent from their pages, waiting for finance (RLS: finance.view + projects)
  const [finance, proofs] = await Promise.all([loadOwnerFinance(session, today), createClient().then((s) => loadTransferProofs(s, session.organization.id))]);
  return (
    <div className="min-w-0">
      <PageHeader title={t("reportsTitle")} description={t("reportsSubtitle")} />
      <ReportsView
        f={finance}
        proofs={proofs}
        hasBank={!!session.organization.bank_iban}
        actions={{ record: recordPayment, expected: setExpectedDate, request: requestPayment, transfer: { confirm: confirmTransferProof, reject: rejectTransferProof } }}
      />
    </div>
  );
}
