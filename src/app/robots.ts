import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/**
 * Search engines may read the public site only (the address itself, which shows /site to
 * visitors). Everything else — the app, client / partner / subcontractor pages, previews — is
 * private and also says noindex in its own metadata.
 */
export default function robots(): MetadataRoute.Robots {
  const site = siteUrl();
  return {
    rules: { userAgent: "*", allow: "/$", disallow: "/" },
    ...(site ? { sitemap: `${site}/sitemap.xml` } : {}),
  };
}
