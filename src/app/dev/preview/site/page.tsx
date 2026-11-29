import { SiteView } from "@/components/site/site-view";
import { updatePreferences } from "@/app/actions/preferences";
import { waHref } from "@/lib/whatsapp-link";
import { previewCityCenter, previewSiteRequest } from "../preview-actions";
import { SAMPLE_BOOKING, SAMPLE_SITE_SERVICES } from "../sample-requests";
import { SAMPLE_LOGO } from "../sample-logo";

/** The public site at lastcoat.sa with sample services (preview). */
export default function PreviewSite() {
  return (
    <SiteView
      base="/dev/preview"
      name="Last Coat"
      logoUrl={SAMPLE_LOGO}
      company={{ name: "مؤسسة لاست كوت", cr: "7012345678", vat: null }}
      services={SAMPLE_SITE_SERVICES.filter((s) => s.code !== "tiling")}
      booking={SAMPLE_BOOKING}
      whatsappHref={waHref("966552972200", "السلام عليكم، أبي أستفسر عن خدماتكم")}
      followHref={waHref("966552972200", "السلام عليكم، أبي رابط متابعة مشروعي")}
      onSubmit={previewSiteRequest}
      onLanguage={updatePreferences}
      onCityCenter={previewCityCenter}
    />
  );
}
