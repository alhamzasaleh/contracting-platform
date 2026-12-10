import { ProjectFile } from "@/components/projects/project-file";
import { contractSide } from "../../../project-file-props";
import { SAMPLE_CONTRACT } from "../../../sample-contracts";

/** A contract with the client, not opened yet since it was sent: «ينتظر موافقة العميل» says so (owner, Dec 2026). */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return (
    <ProjectFile onSite={false}
      base="/dev/preview"
      tab={tab ?? null}
      today="2026-11-30"
      contract={contractSide({ ...SAMPLE_CONTRACT, contract: { ...SAMPLE_CONTRACT.contract, status: "sent" }, link: { ...SAMPLE_CONTRACT.link, active: true, first_seen_at: null } })}
    />
  );
}
