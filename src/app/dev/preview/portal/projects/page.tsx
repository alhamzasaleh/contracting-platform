import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { ProjectsListView } from "@/components/portal/client-page";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_PORTAL } from "../../sample-contracts";
import { SAMPLE_CLIENT_PROJECTS } from "../../sample-clients";

/** A client with several projects: his link lists them first (owner, Dec 2026). */
export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_PORTAL.org.brand.primary} accent={SAMPLE_PORTAL.org.brand.accent} />
      <ProjectsListView
        org={SAMPLE_PORTAL.org}
        clientName={SAMPLE_PORTAL.client.name}
        projects={SAMPLE_CLIENT_PROJECTS}
        token="preview"
        logoUrl={SAMPLE_LOGO}
        previewHrefs={{ quote: "/dev/preview/portal/quote", contract: "/dev/preview/portal/work" }}
      />
    </>
  );
}
