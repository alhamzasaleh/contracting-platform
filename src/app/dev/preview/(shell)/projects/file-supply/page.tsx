import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide } from "../../../project-file-props";
import { SUPPLY_STATES, supplyContract, supplyProject, type SupplyState } from "../../../sample-supply";

/**
 * «توريد فقط» in the project file (Saleh, 17 Dec 2026): no site visits, no schedule — one step,
 * recording the delivery with a photo. ?state=waiting|delivered|remarked|received|deemed, ?tab=.
 */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string; state?: string }> }) {
  const { tab, state } = await searchParams;
  const s: SupplyState = SUPPLY_STATES.includes(state as SupplyState) ? (state as SupplyState) : "waiting";
  return <ProjectFile onSite={false} base="/dev/preview" tab={tab ?? null} today="2026-12-17" contract={contractSide(supplyContract(s))} project={projectSide(supplyProject(s))} />;
}
