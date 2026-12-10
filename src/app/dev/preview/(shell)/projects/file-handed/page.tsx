import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide } from "../../../project-file-props";
import { SAMPLE_CONTRACT_ACCEPTED } from "../../../sample-contracts";
import { SAMPLE_PROJECT as BASE } from "../../../sample-projects";

// the same project on both sides of the sample
const SAMPLE_PROJECT = { ...BASE, contract: { ...BASE.contract, number: SAMPLE_CONTRACT_ACCEPTED.contract.number, service: BASE.contract.service, title: SAMPLE_CONTRACT_ACCEPTED.quote.title ?? BASE.contract.title }, client: { ...BASE.client, name: SAMPLE_CONTRACT_ACCEPTED.client.name, number: SAMPLE_CONTRACT_ACCEPTED.client.number } };

/** Handed over, in warranty: the warranty tab and one open maintenance request. */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const stages = SAMPLE_PROJECT.stages.map((s) => ({ ...s, status: "confirmed" as const, progress: 100, confirmed_at: "2026-11-28T10:00:00Z", confirmed_name: "خالد", signed: s.is_final }));
  return (
    <ProjectFile
      base="/dev/preview"
      tab={tab ?? null}
      today="2026-11-30"
      contract={contractSide({ ...SAMPLE_CONTRACT_ACCEPTED, contract: { ...SAMPLE_CONTRACT_ACCEPTED.contract, service: BASE.contract.service }, warrantyEnd: "2027-05-28", payments: SAMPLE_CONTRACT_ACCEPTED.payments.map((p) => ({ ...p, status: "paid", paid_amount: p.amount, late_days: null, requestable: false })), transferProofs: [] })}
      project={projectSide({ ...SAMPLE_PROJECT, stages, openMaintenance: 1, maintenance: [{ number: "MR-2026-004", status: "open", body: "تشقق خفيف في زاوية السقف بالمجلس قرب فتحة التكييف.", created_at: "2026-12-06T09:30:00Z" }, { number: "MR-2026-002", status: "closed", body: "بقعة رطوبة على جدار الحمام العلوي.", created_at: "2026-11-30T15:00:00Z" }], dates: SAMPLE_PROJECT.dates && { ...SAMPLE_PROJECT.dates, warrantyEnd: "2027-05-28" } })}
    />
  );
}
