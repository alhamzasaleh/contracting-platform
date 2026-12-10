import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide } from "../../../project-file-props";
import { SAMPLE_CONTRACT_ACCEPTED } from "../../../sample-contracts";
import { SAMPLE_PROJECT as BASE } from "../../../sample-projects";

// the same project on both sides of the sample
const SAMPLE_PROJECT = { ...BASE, contract: { ...BASE.contract, number: SAMPLE_CONTRACT_ACCEPTED.contract.number, service: BASE.contract.service, title: SAMPLE_CONTRACT_ACCEPTED.quote.title ?? BASE.contract.title }, client: { ...BASE.client, name: SAMPLE_CONTRACT_ACCEPTED.client.name, number: SAMPLE_CONTRACT_ACCEPTED.client.number } };

/** A running project, seen by the owner: every tab. */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return <ProjectFile onSite={false} base="/dev/preview" tab={tab ?? null} today="2026-11-30" contract={contractSide({ ...SAMPLE_CONTRACT_ACCEPTED, contract: { ...SAMPLE_CONTRACT_ACCEPTED.contract, service: BASE.contract.service } })} project={projectSide(SAMPLE_PROJECT)} />;
}
