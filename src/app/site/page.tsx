import type { Metadata } from "next";
import { updatePreferences } from "@/app/actions/preferences";
import { getLocale, getTranslations } from "next-intl/server";
import { SiteView } from "@/components/site/site-view";
import { publicIdentity } from "@/lib/org";
import { META_DOMAIN_CODE, siteCompany, siteUrl, siteWhatsApp } from "@/lib/site";
import { loadSiteBooking, loadSiteProfile } from "@/lib/site-server";
import { DEFAULT_BOOKING } from "@/lib/site";
import { cityCenter, submitServiceRequest } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  // the brand (Last Coat) is the public name; the establishment's legal name stays on documents
  const [t, tApp, locale] = await Promise.all([getTranslations("site"), getTranslations("app"), getLocale()]);
  const name = tApp("name");
  const site = siteUrl();
  // the only page search engines may index (the app's root layout says noindex for everything else)
  return {
    ...(site ? { metadataBase: new URL(site) } : {}),
    title: { absolute: `${name} — ${t("metaTitle")}` },
    description: t("metaDescription"),
    robots: { index: true, follow: true },
    alternates: { canonical: "/" },
    // Meta's domain verification (the same code as public/<code>.html)
    other: { "facebook-domain-verification": META_DOMAIN_CODE },
    openGraph: { title: `${name} — ${t("metaTitle")}`, description: t("metaDescription"), type: "website", url: "/", locale: locale === "en" ? "en_US" : "ar_SA" },
  };
}

/** lastcoat.sa for visitors (the proxy shows this page at "/" to anyone not signed in). */
export default async function SitePage() {
  const [t, profile, identity] = await Promise.all([getTranslations("site"), loadSiteProfile(), publicIdentity()]);
  const tApp = await getTranslations("app");
  const booking = profile ? await loadSiteBooking(profile.id) : { ...DEFAULT_BOOKING, busy: [] };
  return (
    <SiteView
      name={tApp("name")}
      logoUrl={identity?.logoUrl ?? null}
      services={profile?.services ?? []}
      booking={booking}
      whatsappHref={siteWhatsApp(profile, t("waHello"))}
      followHref={siteWhatsApp(profile, t("waFollow"))}
      company={siteCompany(profile)}
      onSubmit={submitServiceRequest}
      onLanguage={updatePreferences}
      onCityCenter={cityCenter}
    />
  );
}
