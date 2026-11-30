import { SiteView } from "@/components/site/site-view";
import { getTranslations } from "next-intl/server";
import { updatePreferences } from "@/app/actions/preferences";
import { waHref } from "@/lib/whatsapp-link";
import { previewCityCenter, previewSiteRequest } from "../../preview-actions";
import { SAMPLE_BOOKING, SAMPLE_SITE_SERVICES } from "../../sample-requests";
import { SAMPLE_LOGO } from "../../sample-logo";

/** The public site without service cities in the settings: the visitor types his city (preview). */
export default async function PreviewSiteFreeCity() {
  const t = await getTranslations("site");
  return (
    <SiteView
      base="/dev/preview"
      name="Last Coat"
      logoUrl={SAMPLE_LOGO}
      company={{ name: "مؤسسة لاست كوت", nameEn: "Last Coat Establishment", cr: "7012345678", vat: null }}
      services={SAMPLE_SITE_SERVICES}
      booking={{ ...SAMPLE_BOOKING, cities: [] }}
      whatsappHref={waHref("966552972200", t("waHello"))}
      followHref={waHref("966552972200", t("waFollow"))}
      onSubmit={previewSiteRequest}
      onLanguage={updatePreferences}
      onCityCenter={previewCityCenter}
    />
  );
}
