import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PortalView } from "@/components/portal/portal-view";
import { isDesignPreviewEnabled } from "@/env";
import type { PortalData } from "@/lib/portal";
import { SAMPLE_PORTAL_HANDED } from "../../sample-projects";
import { previewNoop, previewReadTransfer } from "../../preview-actions";

/**
 * A contract measured before Dec 2026, when a sheet with fewer m² still lowered the value: the ceilings came
 * out 2.88 m² under the contract after everything was paid, so a credit note reduced the first invoice and the
 * amount is owed back to the client (contracts measured since then are never lowered).
 */
const DATA: PortalData = {
  ...SAMPLE_PORTAL_HANDED,
  measurements: [
    {
      id: "mc1", number: "MS-2026-001", status: "approved", lines: [{ work_type: "ceilings", agreed_area: 155.38, measured_area: 152.5, diff_area: -2.88, price_per_m2: 32, diff_amount: -92.16 }],
      notes: null, photos: [], diff_subtotal: -92.16, diff_vat: 0, diff_total: -92.16, sent_at: "2026-12-09T10:00:00Z",
      client_decided_at: "2026-12-09T18:00:00Z", client_name: "أبو محمد", client_note: null, credit_amount: 92.16, refunded_at: null,
    },
  ],
  payments: SAMPLE_PORTAL_HANDED.payments.filter((p) => p.kind !== "measurement"),
  invoiceDocs: SAMPLE_PORTAL_HANDED.invoiceDocs!.filter((i) => i.payment?.kind !== "measurement"),
  receipts: SAMPLE_PORTAL_HANDED.receipts!.filter((r) => r.kind !== "measurement"),
  creditNotes: [{ number: "CN-2026-001", kind: "simple", issue_date: "2026-12-10", description: "MS-2026-001 — تسوية الأمتار", seller: { name: "مؤسسة لاست كوت" }, buyer: { name: "أبو محمد" }, subtotal: 92.16, vat_percent: 0, vat: 0, total: 92.16, invoice: "INV-2026-001", contract: "C-2026-004" }],
};

export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={DATA.org.brand.primary} accent={DATA.org.brand.accent} />
      <PortalView data={DATA} logoUrl={SAMPLE_LOGO} number="C-2026-004" token="preview" onAnswerMeasurement={previewNoop} transfer={{ read: previewReadTransfer, send: previewNoop }} />
    </>
  );
}
