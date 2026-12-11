import { ProjectFile } from "@/components/projects/project-file";
import { projectSide } from "../../../project-file-props";
import { SAMPLE_PROJECT } from "../../../sample-projects";

/** The field supervisor (owner, Dec 2026): execution only, no amount anywhere. */
// ?visited=1: he checked in this morning, so the next step is updating the stage (Sara, Dec 2026)
export default async function P({ searchParams }: { searchParams: Promise<{ tab?: string; visited?: string }> }) {
  const { tab, visited } = await searchParams;
  const visits = visited ? [{ ...SAMPLE_PROJECT.visits[0], id: "v0", checked_in_at: "2026-11-30T05:40:00Z" }, ...SAMPLE_PROJECT.visits] : SAMPLE_PROJECT.visits;
  return (
    <ProjectFile canBook={false} onSite
      base="/dev/preview"
      tab={tab ?? null}
      today="2026-11-30"
      project={projectSide({
        ...SAMPLE_PROJECT,
        visits,
        canSeePrices: false, canSeeQuantities: true, canViewContract: false, canSeeMoney: false, cost: null, canRefund: false, canOpenClient: false, canOpenCosts: false,
        payments: [], transferWaiting: 0, surveyHref: null,
        addenda: (SAMPLE_PROJECT.addenda ?? []).map((a) => ({ ...a, total: 0, paid_amount: 0 })),
        measure: SAMPLE_PROJECT.measure && {
          basis: null, owed: 0,
          sheets: SAMPLE_PROJECT.measure.sheets.filter((m) => m.status !== "draft").map((m) => ({ ...m, diff_subtotal: 0, diff_vat: 0, diff_total: 0, credit_amount: 0, lines: m.lines.map((l) => ({ ...l, price_per_m2: 0, diff_amount: 0 })) })),
        },
        subcontractors: (SAMPLE_PROJECT.subcontractors ?? []).map((x) => ({ ...x, agreed: 0, earned: 0, paid: 0, progress: { done: 42, of: 120, unit: "m2" as const } })),
      })}
    />
  );
}
