import { CompanyForm } from "@/components/settings/company-form";
import { SiteServicesCard } from "@/components/settings/site-services";
import { previewNoop } from "../../preview-actions";
import { SAMPLE_SITE_SERVICES } from "../../sample-requests";
import { SAMPLE_ORG } from "../../sample";

export default function PreviewCompany() {
  return (
    <div className="grid gap-5">
      <CompanyForm canEdit values={SAMPLE_ORG} />
      <SiteServicesCard canEdit onSave={previewNoop} services={SAMPLE_SITE_SERVICES.map((s) => ({ ...s, show_on_site: s.code !== "tiling" }))} />
    </div>
  );
}
