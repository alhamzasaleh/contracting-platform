import { ServiceDetailView } from "@/components/catalogue/service-detail-view";
import { can, getSession } from "@/lib/auth/session";
import { loadServiceDetail } from "@/lib/data/catalogue";
import {
  deleteRecipeLine,
  deleteServiceItem,
  deleteSpec,
  deleteStage,
  moveStage,
  saveRecipeLine,
  saveService,
  saveServiceItem,
  saveSpec,
  saveStage,
} from "../../actions";
import { applyServiceItems, readServiceItemsAi } from "../../items-read-actions";

export default async function ServicePage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ read?: string }> }) {
  const { code } = await params;
  const { read } = await searchParams;
  const session = await getSession();
  const d = await loadServiceDetail(session, decodeURIComponent(code));
  return (
    <ServiceDetailView
      {...d}
      canManage={can(session, "catalogue.manage")}
      canSeeCosts={can(session, "costs.view")}
      actions={{ saveService, saveStage, moveStage, deleteStage, saveSpec, deleteSpec, saveRecipeLine, deleteRecipeLine, saveServiceItem, deleteServiceItem, readServiceItems: readServiceItemsAi, applyServiceItems }}
      openRead={read === "1"}
    />
  );
}
