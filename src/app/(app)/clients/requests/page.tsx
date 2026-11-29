import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { RequestsView } from "@/components/clients/requests-view";
import { PageHeader } from "@/components/shell/app-shell";
import { can, requirePermission } from "@/lib/auth/session";
import { loadServiceRequests } from "@/lib/data/requests";
import { findClientByPhone } from "../actions";
import { confirmServiceRequest, deleteServiceRequest, rejectServiceRequest } from "./actions";

export async function generateMetadata() {
  const t = await getTranslations("requests");
  return { title: t("title") };
}

/** «طلبات الموقع»: requests from the public site (clients.view; decisions need clients.manage). */
export default async function ServiceRequestsPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const session = await requirePermission("clients.view");
  const [{ r }, t, data, booking] = await Promise.all([
    searchParams,
    getTranslations("requests"),
    loadServiceRequests(session),
    (await createClient()).from("booking_settings").select("slot_minutes").eq("organization_id", session.organization.id).maybeSingle(),
  ]);
  const canManage = can(session, "clients.manage");
  return (
    <div>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          can(session, "settings.manage") ? (
            <Button asChild variant="secondary">
              <Link href="/settings/booking">
                <CalendarClock /> {t("bookingSettings")}
              </Link>
            </Button>
          ) : undefined
        }
      />
      <RequestsView
        rows={data.rows}
        serviceNames={data.serviceNames}
        canManage={canManage}
        canDelete={session.role === "owner"}
        focus={typeof r === "string" && /^R-\d{4}-\d{3,}$/.test(r) ? r : null}
        orgName={session.organization.name}
        onConfirm={canManage ? confirmServiceRequest : undefined}
        onFindPhone={canManage ? findClientByPhone : undefined}
        slotMinutes={booking.data?.slot_minutes ?? 90}
        onReject={canManage ? rejectServiceRequest : undefined}
        onDelete={session.role === "owner" ? deleteServiceRequest : undefined}
      />
    </div>
  );
}
