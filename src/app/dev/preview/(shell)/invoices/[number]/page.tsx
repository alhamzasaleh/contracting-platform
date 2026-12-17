import { InvoiceDocument } from "@/components/finance/invoice-document";
import { InvoiceLinks } from "@/components/finance/invoices-view";
import { invoiceQr } from "@/lib/qr";
import { SAMPLE_LOGO } from "../../../sample-logo";
import { SAMPLE_INVOICES } from "../../../sample-invoices";
import { SAMPLE_ORG } from "../../../sample";

/** An invoice of the sample list by its number (the list's and the maintenance card's links), else the first. */
export default async function PreviewInvoiceByNumber({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const inv = SAMPLE_INVOICES.invoices.find((i) => i.number === decodeURIComponent(number)) ?? SAMPLE_INVOICES.invoices[0];
  const sub = inv.party === "subcontractor";
  return (
    <div className="grid gap-4">
      <InvoiceLinks contract={inv.contract} canViewContract base="/dev/preview" receipts={[]} creditNotes={inv.creditNotes}
        sub={sub ? { name: "ورشة اللمسة للدهانات", href: "/projects/subcontractors/SC-2026-009" } : null}
        request={sub ? { number: inv.number === "INV-2026-007" ? "MR-2026-010" : "MR-2026-011", href: `/maintenance?r=${inv.number === "INV-2026-007" ? "MR-2026-010" : "MR-2026-011"}&tax=taxed` } : null} />
      <InvoiceDocument data={inv} logoUrl={SAMPLE_LOGO} bank={sub ? null : SAMPLE_ORG} qr={await invoiceQr(inv)} />
    </div>
  );
}
