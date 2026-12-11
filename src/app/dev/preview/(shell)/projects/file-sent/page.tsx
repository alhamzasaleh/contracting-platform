import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, notSigned } from "../../../project-file-props";
import { SAMPLE_CONTRACT } from "../../../sample-contracts";

/** A contract with the client, not opened yet since it was sent: «ينتظر موافقة العميل» says so (owner, Dec 2026). */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string; warranty?: string }> }) {
  const { tab, warranty } = await searchParams;
  // ?warranty=0: a contract without a warranty (its clause editor offers no warranty value)
  const base = notSigned(SAMPLE_CONTRACT, "sent");
  const sent = warranty === "0" ? { ...base, contract: { ...base.contract, warranty_months: 0 } } : base;
  return (
    <ProjectFile onSite={false}
      base="/dev/preview"
      tab={tab ?? null}
      today="2026-11-30"
      contract={contractSide({ ...sent, link: { ...SAMPLE_CONTRACT.link, active: true, first_seen_at: null } })}
    />
  );
}
