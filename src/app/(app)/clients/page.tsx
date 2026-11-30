import { Inbox } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { ClientsView } from "@/components/clients/clients-view";
import { PageHeader } from "@/components/shell/app-shell";
import { can, requirePermission } from "@/lib/auth/session";
import { loadClients } from "@/lib/data/clients";
import { loadMarketerChoices } from "@/lib/data/marketers";
import { countNewRequests } from "@/lib/data/requests";
import { getFormatter } from "@/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { readMapLink, readPlace, findClientByPhone, saveClient } from "./actions";

export default async function ClientsPage() {
  const session = await requirePermission("clients.view");
  const [t, tr, fmt] = await Promise.all([getTranslations("clients"), getTranslations("requests"), getFormatter()]);
  const [clients, marketers, newRequests] = await Promise.all([loadClients(session), loadMarketerChoices(await createClient(), session.organization.id), countNewRequests(session)]);
  return (
    <div>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button asChild variant={newRequests ? "soft" : "secondary"}>
            <Link href="/clients/requests">
              <Inbox /> {tr("open")}
              {newRequests > 0 && <span className="rounded-full bg-primary px-2 font-latin text-[12px] leading-5 text-primary-foreground">{fmt.number(newRequests)}</span>}
            </Link>
          </Button>
        }
      />
      <ClientsView clients={clients} canManage={can(session, "clients.manage")} onSave={saveClient} onReadLink={readMapLink} onReadPlace={readPlace} onFindPhone={findClientByPhone} marketers={marketers} />
    </div>
  );
}
