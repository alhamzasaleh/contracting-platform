import { ServicesView } from "@/components/catalogue/services-view";
import { can, getSession } from "@/lib/auth/session";
import { loadServices } from "@/lib/data/catalogue";
import { loadSubcontractorChoices } from "@/lib/data/items";
import { saveService, seedCatalogue } from "./actions";

export default async function CataloguePage() {
  const session = await getSession();
  const canManage = can(session, "catalogue.manage");
  const [services, subcontractors] = await Promise.all([loadServices(session), canManage ? loadSubcontractorChoices(session.organization.id) : Promise.resolve([])]);
  return <ServicesView services={services} subcontractors={subcontractors} canManage={canManage} actions={{ seed: seedCatalogue, save: saveService }} />;
}
