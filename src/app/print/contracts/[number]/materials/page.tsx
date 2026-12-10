import { MaterialsPrint } from "@/components/quotes/materials-print";
import { requireAnyPermission } from "@/lib/auth/session";
import { loadProjectMaterials } from "@/lib/data/materials";

/** Bill of quantities of a project (its contract's agreed version) with bought / still to buy — quantities only. */
export default async function PrintProjectMaterials({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  // the field supervisor too (projects.quantities): quantities, never a price
  const session = await requireAnyPermission(["quotes.view", "projects.quantities"]);
  const doc = await loadProjectMaterials(session, decodeURIComponent(number), false);
  return <MaterialsPrint session={session} doc={doc} path={`/print/contracts/${encodeURIComponent(doc.number)}/materials`} />;
}
