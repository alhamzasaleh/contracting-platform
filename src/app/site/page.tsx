import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteView } from "@/components/site/site-view";
import { publicIdentity } from "@/lib/org";
import { siteWhatsApp } from "@/lib/site";
import { loadSiteProfile } from "@/lib/site-server";
import { submitServiceRequest } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const [t, profile] = await Promise.all([getTranslations("site"), loadSiteProfile()]);
  const name = profile?.name ?? (await getTranslations("app"))("name");
  return { title: { absolute: `${name} — ${t("metaTitle")}` }, description: t("metaDescription") };
}

/** lastcoat.sa for visitors (the proxy shows this page at "/" to anyone not signed in). */
export default async function SitePage() {
  const [t, profile, identity] = await Promise.all([getTranslations("site"), loadSiteProfile(), publicIdentity()]);
  const tApp = await getTranslations("app");
  return (
    <SiteView
      name={identity?.name ?? profile?.name ?? tApp("name")}
      logoUrl={identity?.logoUrl ?? null}
      services={profile?.services ?? []}
      whatsappHref={siteWhatsApp(profile, t("waHello"))}
      followHref={siteWhatsApp(profile, t("waFollow"))}
      onSubmit={submitServiceRequest}
    />
  );
}
