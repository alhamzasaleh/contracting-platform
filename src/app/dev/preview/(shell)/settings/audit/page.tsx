import { AuditView } from "@/components/settings/audit-view";
import { SAMPLE_AUDIT } from "../../../sample";

/** `?limited=1`: a member who isn't the owner (the log shows what his permissions allow) */
export default async function PreviewAudit({ searchParams }: { searchParams: Promise<{ limited?: string }> }) {
  const { limited } = await searchParams;
  return <AuditView items={SAMPLE_AUDIT} limited={limited === "1"} />;
}
