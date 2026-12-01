import { CompanyForm } from "@/components/settings/company-form";
import { SiteServicesCard } from "@/components/settings/site-services";
import { createClient } from "@/lib/supabase/server";
import { can, getSession } from "@/lib/auth/session";
import { WhatsAppAutoCard } from "@/components/settings/whatsapp-auto";
import { whatsappConfigured } from "@/lib/notifications/whatsapp";
import { saveSiteServices, saveWhatsappAuto, updateCompany } from "./actions";

export default async function CompanySettingsPage() {
  const session = await getSession();
  const o = session.organization;
  const { data: services, error: servicesError } = await (
    await createClient()
  )
    .from("services")
    .select("code, name_ar, name_en, show_on_site")
    .eq("organization_id", o.id)
    .eq("is_active", true)
    .order("sort_order");
  if (servicesError) throw new Error("services");
  const canEdit = can(session, "settings.manage");
  return (
    <div className="grid gap-5">
      <CompanyForm
        canEdit={can(session, "settings.manage")}
        onSave={updateCompany}
        values={{
          name: o.name,
          legal_name: o.legal_name,
          legal_name_en: o.legal_name_en ?? null,
          cr_number: o.cr_number,
          vat_number: o.vat_number,
          phone: o.phone,
          whatsapp: o.whatsapp ? `+${o.whatsapp}` : null,
          email: o.email,
          city: o.city,
          address: o.address,
          signatory_name: o.signatory_name,
          signatory_title: o.signatory_title,
          bank_name: o.bank_name,
          bank_account_name: o.bank_account_name,
          bank_iban: o.bank_iban,
        }}
      />
      <WhatsAppAutoCard on={o.whatsapp_auto === true} connected={whatsappConfigured()} canEdit={canEdit} onSave={canEdit ? saveWhatsappAuto : undefined} />
      {(services ?? []).length > 0 && (
        <SiteServicesCard
          services={(services ?? []).map((s) => ({
            ...s,
            show_on_site: s.show_on_site !== false,
          }))}
          canEdit={canEdit}
          onSave={canEdit ? saveSiteServices : undefined}
        />
      )}
    </div>
  );
}
