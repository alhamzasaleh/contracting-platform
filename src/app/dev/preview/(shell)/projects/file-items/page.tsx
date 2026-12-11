import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide } from "../../../project-file-props";
import { SAMPLE_ITEMS_CONTRACT } from "../../../sample-items-contract";
import { SAMPLE_PROJECT as BASE } from "../../../sample-projects";

/** A supply-and-install order (cameras) in the project file: no measurement sheets, no additional works, no bill of quantities. */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const c = SAMPLE_ITEMS_CONTRACT;
  const project = {
    ...BASE,
    contract: { ...BASE.contract, number: c.contract.number, service: "items" as const, title: c.quote.title ?? null, warranty_months: c.contract.warranty_months },
    client: { ...BASE.client, name: c.client.name, number: c.client.number },
    measure: undefined,
    // an order takes no additional works and its own subcontractor
    addenda: [],
    dates: BASE.dates && { ...BASE.dates, extraDays: 0 },
    subcontractors: [],
    stages: [
      { ...BASE.stages[0], id: "i1", seq: 1, name: "توريد الأجهزة", status: "confirmed" as const, progress: 100 },
      { ...BASE.stages[0], id: "i2", seq: 2, name: "التمديد والتركيب", status: "in_progress" as const, progress: 40 },
      { ...BASE.stages[0], id: "i3", seq: 3, name: "التسليم", status: "pending" as const, progress: 0, is_final: true, payment_event: "handover" },
    ],
  };
  return <ProjectFile onSite={false} base="/dev/preview" tab={tab ?? null} today="2026-12-11" contract={contractSide(c)} project={projectSide(project)} />;
}
