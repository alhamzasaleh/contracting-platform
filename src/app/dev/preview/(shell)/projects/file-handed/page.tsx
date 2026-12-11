import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide } from "../../../project-file-props";
import { SAMPLE_CONTRACT_ACCEPTED } from "../../../sample-contracts";
import { SAMPLE_PROJECT as BASE } from "../../../sample-projects";

// the same project on both sides of the sample
const SAMPLE_PROJECT = { ...BASE, contract: { ...BASE.contract, number: SAMPLE_CONTRACT_ACCEPTED.contract.number, service: BASE.contract.service, title: SAMPLE_CONTRACT_ACCEPTED.quote.title ?? BASE.contract.title }, client: { ...BASE.client, name: SAMPLE_CONTRACT_ACCEPTED.client.name, number: SAMPLE_CONTRACT_ACCEPTED.client.number } };

/** Handed over, in warranty: the warranty tab and one open maintenance request. `?warranty=0`: a contract without a warranty. */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string; warranty?: string }> }) {
  const { tab, warranty } = await searchParams;
  const months = warranty === "0" ? 0 : SAMPLE_CONTRACT_ACCEPTED.contract.warranty_months;
  const end = months ? "2027-05-28" : null;
  const stages = SAMPLE_PROJECT.stages.map((s) => ({ ...s, status: "confirmed" as const, progress: 100, confirmed_at: "2026-11-28T10:00:00Z", confirmed_name: "خالد", signed: s.is_final }));
  return (
    <ProjectFile onSite={false}
      base="/dev/preview"
      tab={tab ?? null}
      today="2026-11-30"
      contract={contractSide({ ...SAMPLE_CONTRACT_ACCEPTED, contract: { ...SAMPLE_CONTRACT_ACCEPTED.contract, service: BASE.contract.service, warranty_months: months }, warrantyEnd: end, payments: SAMPLE_CONTRACT_ACCEPTED.payments.map((p) => ({ ...p, status: "paid", paid_amount: p.amount, late_days: null, requestable: false })), transferProofs: [] })}
      project={projectSide({ ...SAMPLE_PROJECT, stages, contract: { ...SAMPLE_PROJECT.contract, warranty_months: months },
        // handed over: every sheet signed, the reward due once everything is paid
        measure: SAMPLE_PROJECT.measure && { ...SAMPLE_PROJECT.measure, sheets: SAMPLE_PROJECT.measure.sheets.map((m) => ({ ...m, status: "approved" as const, client_note: null })) },
        cost: SAMPLE_PROJECT.cost && { ...SAMPLE_PROJECT.cost, reward: SAMPLE_PROJECT.cost.reward && { ...SAMPLE_PROJECT.cost.reward, status: "due" as const } },
        openMaintenance: months ? 1 : 0, maintenance: months ? [{ number: "MR-2026-005", status: "open", body: "ظهر شق بسيط في سقف المجلس جهة الشباك.", created_at: "2026-12-09T09:30:00Z" }, { number: "MR-2026-003", status: "closed", body: "صوت طقطقة في السقف المعلّق.", created_at: "2026-11-10T15:00:00Z" }] : [], dates: SAMPLE_PROJECT.dates && { ...SAMPLE_PROJECT.dates, warrantyEnd: end } })}
    />
  );
}
