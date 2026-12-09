import { getTranslations } from "next-intl/server";
import { ReportsView } from "@/components/finance/reports-view";
import { PageHeader } from "@/components/shell/app-shell";
import { requirePermission } from "@/lib/auth/session";
import { loadOwnerFinance } from "@/lib/data/finance";
import { loadTransferProofs } from "@/lib/data/transfers";
import { loadInputVat } from "@/lib/data/input-vat";
import { createClient } from "@/lib/supabase/server";
import { closeInputVat, confirmTransferProof, recordPayment, recordPaymentProof, rejectTransferProof, reopenInputVat, requestPayment, setExpectedDate } from "./actions";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const session = await requirePermission("finance.view");
  const t = await getTranslations("finance");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  // transfer receipts the clients sent from their pages, waiting for finance (RLS: finance.view + projects)
  const [finance, proofs, inputVat] = await Promise.all([loadOwnerFinance(session, today), createClient().then((s) => loadTransferProofs(s, session.organization.id)), loadInputVat(session, today)]);
  return (
    <div className="min-w-0">
      <PageHeader title={t("reportsTitle")} description={t("reportsSubtitle")} />
      <ReportsView
        f={finance}
        proofs={proofs}
        hasBank={!!session.organization.bank_iban}
        inputVat={inputVat}
        initialTab={tab === "vat" || tab === "profit" ? tab : "collect"}
        actions={{ record: recordPayment, recordProof: recordPaymentProof, expected: setExpectedDate, request: requestPayment, transfer: { confirm: confirmTransferProof, reject: rejectTransferProof }, vat: { close: closeInputVat, reopen: reopenInputVat } }}
      />
    </div>
  );
}
