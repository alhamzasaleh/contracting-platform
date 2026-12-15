import { SiteView } from "@/components/site/site-view";
import { getTranslations } from "next-intl/server";
import { updatePreferences } from "@/app/actions/preferences";
import { waHref } from "@/lib/whatsapp-link";
import { previewCityCenter, previewSiteRequest } from "../preview-actions";
import { SAMPLE_BOOKING, SAMPLE_SITE_SERVICES } from "../sample-requests";
import { SAMPLE_LOGO } from "../sample-logo";

/** The public site at lastcoat.sa with sample services (preview). */
export default async function PreviewSite({ searchParams }: { searchParams: Promise<{ member?: string }> }) {
  // ?member=1: as a signed-in member sees it («لوحة التحكم» in the header)
  const { member } = await searchParams;
  const t = await getTranslations("site");
  return (
    <SiteView
      base="/dev/preview"
      name="Last Coat"
      logoUrl={SAMPLE_LOGO}
      company={{ name: "مؤسسة لاست كوت", nameEn: "Last Coat Establishment", cr: "7012345678", vat: null }}
      services={SAMPLE_SITE_SERVICES.filter((s) => s.code !== "tiling")}
      booking={SAMPLE_BOOKING}
      whatsappHref={waHref("966552972200", t("waHello"))}
      followHref={waHref("966552972200", t("waFollow"))}
      onSubmit={previewSiteRequest}
      onLanguage={updatePreferences}
      onCityCenter={previewCityCenter}
      signedIn={member === "1"}
    />
  );
}
