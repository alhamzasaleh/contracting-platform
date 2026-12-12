import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide, sameMoney, sameProject } from "../../../project-file-props";
import { SAMPLE_CONTRACT_ACCEPTED } from "../../../sample-contracts";
import { SAMPLE_PROJECT as BASE } from "../../../sample-projects";

// one project on both sides: its own number, service, name and client (sameProject)
const ACC = sameProject(SAMPLE_CONTRACT_ACCEPTED, BASE);
// its money as its contract says (sameMoney)
const SAMPLE_PROJECT = sameMoney(BASE, ACC);
const ACCEPTED = ACC;

/** Handed over, in warranty: the warranty tab and one open maintenance request. `?warranty=0`: a contract without a warranty. */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string; warranty?: string }> }) {
  const { tab, warranty } = await searchParams;
  const months = warranty === "0" ? 0 : ACCEPTED.contract.warranty_months;
  const end = months ? "2027-05-28" : null;
  const stages = SAMPLE_PROJECT.stages.map((s) => ({ ...s, status: "confirmed" as const, progress: 100, confirmed_at: "2026-11-28T10:00:00Z", confirmed_name: "خالد", signed: s.is_final }));
  return (
    <ProjectFile onSite={false}
      base="/dev/preview"
      tab={tab ?? null}
      today="2026-11-30"
      contract={contractSide({ ...ACCEPTED, contract: { ...ACCEPTED.contract, warranty_months: months }, warrantyEnd: end, payments: ACCEPTED.payments.map((p) => ({ ...p, status: "paid", paid_amount: p.amount, late_days: null, requestable: false })), transferProofs: [], addenda: ACCEPTED.addenda.filter((a) => a.status === "accepted").map((a) => ({ ...a, payment_status: "paid" as const, paid_amount: a.total, late_days: null })) })}
      project={projectSide({ ...SAMPLE_PROJECT, stages, contract: { ...SAMPLE_PROJECT.contract, warranty_months: months },
        // handed over: every sheet signed, the reward due once everything is paid
        measure: SAMPLE_PROJECT.measure && { ...SAMPLE_PROJECT.measure, sheets: SAMPLE_PROJECT.measure.sheets.map((m) => ({ ...m, status: "approved" as const, client_note: null })) },
        cost: SAMPLE_PROJECT.cost && { ...SAMPLE_PROJECT.cost, reward: SAMPLE_PROJECT.cost.reward && { ...SAMPLE_PROJECT.cost.reward, status: "due" as const } },
        openMaintenance: months ? 1 : 0, maintenance: months ? [{ number: "MR-2026-005", status: "open", body: "ظهر شق بسيط في سقف المجلس جهة الشباك.", created_at: "2026-12-09T09:30:00Z" }, { number: "MR-2026-003", status: "closed", body: "صوت طقطقة في السقف المعلّق.", created_at: "2026-11-10T15:00:00Z" }] : [], dates: SAMPLE_PROJECT.dates && { ...SAMPLE_PROJECT.dates, warrantyEnd: end } })}
    />
  );
}
