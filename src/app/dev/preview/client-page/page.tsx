import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { ClientPageView } from "@/components/portal/client-page";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_LOGO } from "../sample-logo";
import { SAMPLE_CLIENT_PAGE } from "../sample-clients";

/** The client's own page with sample data (same view as /c/<CL>/<token>). */
export default function PreviewClientPage() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_CLIENT_PAGE.org.brand.primary} accent={SAMPLE_CLIENT_PAGE.org.brand.accent} />
      <ClientPageView data={SAMPLE_CLIENT_PAGE} logoUrl={SAMPLE_LOGO} token="previewtoken0001" previewHrefs={{ quote: "/dev/preview/portal/quote", contract: "/dev/preview/portal" }} />
    </>
  );
}
