import { ContractEditor } from "@/components/contracts/contract-views";
import { SAMPLE_CONTRACT_DRAFT, SAMPLE_CONTRACTS } from "../../../../sample-contracts";

/** Editing a sent contract: its saved schedule (signing + stage payments) opens in the stages' order (Sara, Dec 2026). */
export default async function P({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const c = SAMPLE_CONTRACTS.find((x) => x.number === decodeURIComponent(number)) ?? SAMPLE_CONTRACTS[0];
  return (
    <ContractEditor
      base="/dev/preview"
      draft={{
        ...SAMPLE_CONTRACT_DRAFT,
        contract: { id: c.id, number: c.number, start_date: c.start_date, duration_days: 9, warranty_months: 6, notes: null },
        payments: [
          { label: "عند توقيع العقد", percent: 40, due_event: "signing" },
          { label: "المعجون", percent: 30, due_event: "stage" },
          { label: "إزالة الحماية والتنظيف", percent: 30, due_event: "stage" },
        ],
      }}
    />
  );
}
