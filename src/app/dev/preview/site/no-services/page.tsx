import { SiteView } from "@/components/site/site-view";
import { getTranslations } from "next-intl/server";
import { updatePreferences } from "@/app/actions/preferences";
import { waHref } from "@/lib/whatsapp-link";
import { SAMPLE_BOOKING } from "../../sample-requests";
import { SAMPLE_LOGO } from "../../sample-logo";

/** The public site with every service hidden in the settings: no booking form, WhatsApp instead (preview). */
export default async function PreviewSiteNoServices() {
  const t = await getTranslations("site");
  return (
    <SiteView
      base="/dev/preview"
      name="Last Coat"
      logoUrl={SAMPLE_LOGO}
      onLanguage={updatePreferences}
      company={{ name: "مؤسسة لاست كوت", nameEn: "Last Coat Establishment", cr: "7012345678", vat: null }}
      services={[]}
      booking={SAMPLE_BOOKING}
      whatsappHref={waHref("966552972200", t("waHello"))}
      followHref={waHref("966552972200", t("waFollow"))}
    />
  );
}
