import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide } from "../../../project-file-props";
import { SAMPLE_ITEMS_CONTRACT } from "../../../sample-items-contract";
import { SAMPLE_PROJECT as BASE } from "../../../sample-projects";
import { SAMPLE_ITEMS_SELECTION, SAMPLE_ORDER_LINK } from "../../../sample-items";
import { deliveryDate } from "@/lib/contracts";

/** A supply-and-install order (cameras) in the project file: no measurement sheets, no additional works, no bill of quantities. */
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string; nosub?: string }> }) {
  const { tab, nosub } = await searchParams;
  // ?nosub=1: accepted before its subcontractor was linked (Q-2026-005) → «اربط مقاول التوريد والتركيب»
  const c = nosub ? { ...SAMPLE_ITEMS_CONTRACT, orderNoSub: SAMPLE_ITEMS_CONTRACT.quote.number, orderLink: { ...SAMPLE_ORDER_LINK, received: ["توريد الأجهزة"] } } : SAMPLE_ITEMS_CONTRACT;
  // its own money (Sara, Dec 2026: the costs tab showed the gypsum sample's): the subcontractor's supply +
  // install, 40 % earned so far, no materials of ours, no reward
  const subCost = SAMPLE_ITEMS_SELECTION.lines.reduce((s, l) => s + l.qty * l.cost, 0);
  const earned = Math.round(subCost * 0.4);
  const project = {
    ...BASE,
    contract: { ...BASE.contract, number: c.contract.number, service: "items" as const, title: c.quote.title ?? null, warranty_months: c.contract.warranty_months, start_date: c.contract.start_date, duration_days: c.contract.duration_days, accepted_at: c.contract.accepted_at },
    client: { ...BASE.client, name: c.client.name, number: c.client.number },
    measure: undefined,
    // an order takes no additional works and its own subcontractor
    addenda: [],
    dates: { start: c.contract.start_date, delivery: deliveryDate(c.contract.start_date, c.contract.duration_days, 0), extraDays: 0, warrantyEnd: null },
    cost: { estimated: subCost, materials: 0, actual: earned, revenue: c.contract.total, parts: { purchases: 0, petty: 0, subcontractors: earned, labour: 0, maintenance: 0, commission: 0 }, reward: null },
    visits: BASE.visits.map((v, i) => ({ ...v, checked_in_at: i === 0 ? "2026-12-10T06:30:00Z" : "2026-12-09T08:00:00Z" })).slice(0, 2),
    notes: [],
    subcontractors: [],
    stages: [
      { ...BASE.stages[0], id: "i1", seq: 1, name: "توريد الأجهزة", status: "confirmed" as const, progress: 100, confirmed_at: "2026-12-10T12:00:00Z", sent_at: "2026-12-10T09:00:00Z", updates: [] },
      { ...BASE.stages[0], id: "i2", seq: 2, name: "التمديد والتركيب", status: "in_progress" as const, progress: 40, confirmed_at: null, updates: [] },
      { ...BASE.stages[0], id: "i3", seq: 3, name: "البرمجة والتشغيل", status: "pending" as const, progress: 0, confirmed_at: null, updates: [] },
      { ...BASE.stages[0], id: "i4", seq: 4, name: "التسليم", status: "pending" as const, progress: 0, is_final: true, payment_event: "handover", confirmed_at: null, updates: [] },
    ],
  };
  return <ProjectFile onSite={false} base="/dev/preview" tab={tab ?? null} today="2026-12-11" contract={contractSide(c)} project={projectSide(project)} />;
}
