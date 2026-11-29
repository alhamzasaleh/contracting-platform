import { SiteView } from "@/components/site/site-view";
import { updatePreferences } from "@/app/actions/preferences";
import { waHref } from "@/lib/whatsapp-link";
import { previewCityCenter, previewSiteRequest } from "../../preview-actions";
import { SAMPLE_BOOKING, SAMPLE_SITE_SERVICES } from "../../sample-requests";
import { SAMPLE_LOGO } from "../../sample-logo";

/** The public site without service cities in the settings: the visitor types his city (preview). */
export default function PreviewSiteFreeCity() {
  return (
    <SiteView
      base="/dev/preview"
      name="Last Coat"
      logoUrl={SAMPLE_LOGO}
      company={{ name: "مؤسسة لاست كوت", cr: "7012345678", vat: null }}
      services={SAMPLE_SITE_SERVICES}
      booking={{ ...SAMPLE_BOOKING, cities: [] }}
      whatsappHref={waHref("966552972200", "السلام عليكم، أبي أستفسر عن خدماتكم")}
      followHref={waHref("966552972200", "السلام عليكم، أبي رابط متابعة مشروعي")}
      onSubmit={previewSiteRequest}
      onLanguage={updatePreferences}
      onCityCenter={previewCityCenter}
    />
  );
}
