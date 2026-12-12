import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide, sameMoney, sameProject } from "../../../project-file-props";
import { SAMPLE_CONTRACT_ACCEPTED } from "../../../sample-contracts";
import { SAMPLE_PROJECT as BASE } from "../../../sample-projects";

// one project on both sides: its own number, service, name and client (sameProject)
const ACC = sameProject(SAMPLE_CONTRACT_ACCEPTED, BASE);
// its money as its contract says (sameMoney)
const SAMPLE_PROJECT = sameMoney(BASE, ACC);
const ACCEPTED = ACC;

/** A running project, seen by the owner: every tab. */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string; late?: string }> }) {
  const { tab, late } = await searchParams;
  // ?late=1: the same project three days past its delivery (8 Dec) · shows «متأخر» in the header
  return <ProjectFile onSite={false} base="/dev/preview" tab={tab ?? null} today={late ? "2026-12-11" : "2026-11-30"} contract={contractSide(ACCEPTED)} project={projectSide(SAMPLE_PROJECT)} />;
}
