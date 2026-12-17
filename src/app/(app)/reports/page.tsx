import { FinanceTabs } from "@/components/finance/finance-tabs";
import { ReportsView } from "@/components/finance/reports-view";
import { redirect } from "next/navigation";
import { can, getSession } from "@/lib/auth/session";
import { loadOwnerFinance } from "@/lib/data/finance";
import { loadTransferProofs } from "@/lib/data/transfers";
import { loadInputVat } from "@/lib/data/input-vat";
import { loadOwnerAccount } from "@/lib/data/owner-account";
import { OwnerAccountView } from "@/components/finance/owner-account-view";
import { createClient } from "@/lib/supabase/server";
import { cancelOwnerMovement, closeInputVat, confirmTransferProof, recordOwnerMovement, recordPayment, recordPaymentProof, rejectTransferProof, reopenInputVat, requestPayment, setExpectedDate } from "./actions";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const session = await getSession();
  if (!can(session, "finance.view")) redirect(can(session, "marketers.manage") ? "/partners" : "/dashboard?denied=1");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  // «جاري المالك» (piece 5د-1): the owner's own money, the owner alone — anyone else opening the link lands on /reports
  if (tab === "owner") {
    if (session.role !== "owner") redirect("/reports");
    const owner = await loadOwnerAccount(session, today);
    return (
      <div className="min-w-0">
        <FinanceTabs permissions={session.permissions} owner ownerTab />
        {owner && <OwnerAccountView data={owner} actions={{ record: recordOwnerMovement, cancel: cancelOwnerMovement }} />}
      </div>
    );
  }
  // transfer receipts the clients sent from their pages, waiting for finance (RLS: finance.view + projects)
  const [finance, proofs, inputVat] = await Promise.all([loadOwnerFinance(session, today), createClient().then((s) => loadTransferProofs(s, session.organization.id)), loadInputVat(session, today)]);
  return (
    <div className="min-w-0">
      <FinanceTabs permissions={session.permissions} owner={session.role === "owner"} vat={tab === "vat" && !!inputVat} />
      <ReportsView
        key={tab ?? "collect"}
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
