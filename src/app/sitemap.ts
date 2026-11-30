import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/** One public page: the company site at the address itself. */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  return site ? [{ url: `${site}/`, changeFrequency: "monthly", priority: 1 }] : [];
}
