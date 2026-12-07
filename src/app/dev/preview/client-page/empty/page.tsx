import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { ClientPageView } from "@/components/portal/client-page";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../../sample-logo";
import { SAMPLE_CLIENT_PAGE } from "../../sample-clients";

/** The client's own page before anything was sent to him. */
export default function PreviewClientPageEmpty() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_CLIENT_PAGE.org.brand.primary} accent={SAMPLE_CLIENT_PAGE.org.brand.accent} />
      <ClientPageView data={{ ...SAMPLE_CLIENT_PAGE, projects: [] }} logoUrl={SAMPLE_LOGO} token="previewtoken0001" />
    </>
  );
}
