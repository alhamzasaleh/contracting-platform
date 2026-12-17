import { FinanceTabs } from "@/components/finance/finance-tabs";
import { SAMPLE_SHELL } from "@/app/dev/preview/sample";
import { ReportsView } from "@/components/finance/reports-view";
import type { TransferProofItem } from "@/lib/transfers";
import { previewNoop } from "../../preview-actions";
import { SAMPLE_FINANCE } from "../../sample-finance";
import { SAMPLE_INPUT_VAT } from "../../sample-input-vat";

/** a transfer receipt the client sent for the late payment — the AI read another beneficiary */
const PROOFS: TransferProofItem[] = [
  {
    id: "tp2", target: "p2", amount: 9000, date: "2026-11-29", reference: "RJ-88410023", flags: ["iban_differs"], status: "pending", reason: null,
    created_at: "2026-11-29T20:05:00Z", file_type: "application/pdf",
    read: { amount: 9000, date: "2026-11-29", reference: "RJ-88410023", beneficiary_iban: "SA44**************891234", beneficiary_name: "مؤسسة لاست كوت" },
  },
];

/** ?tab=vat opens «ضريبة المشتريات» as the real page does */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return (
    <>
    <FinanceTabs permissions={SAMPLE_SHELL.permissions} owner basePath="/dev/preview" vat={tab === "vat"} />
    <ReportsView
      key={tab ?? "collect"}
      initialTab={tab === "vat" || tab === "profit" ? tab : "collect"}
      f={SAMPLE_FINANCE}
      base="/dev/preview"
      proofs={PROOFS}
      hasBank
      inputVat={SAMPLE_INPUT_VAT}
      actions={{ record: previewNoop, recordProof: previewNoop, expected: previewNoop, request: previewNoop, transfer: { confirm: previewNoop, reject: previewNoop }, vat: { close: previewNoop, reopen: previewNoop } }}
    />
    </>
  );
}
