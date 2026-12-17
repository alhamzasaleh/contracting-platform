import { SAMPLE_LOGO } from "../../sample-logo";
import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { QuoteStageView } from "@/components/portal/quote-stage";
import { isDesignPreviewEnabled } from "@/env";
import { previewNoop } from "../../preview-actions";
import { SAMPLE_SUPPLY_QUOTE_STAGE } from "../../sample-items";

/** The client page on a supply-only quote: accepting it is a simplified supply contract. */
export default function P() {
  if (!isDesignPreviewEnabled()) notFound();
  return (
    <>
      <BrandStyle primary={SAMPLE_SUPPLY_QUOTE_STAGE.org.brand.primary} accent={SAMPLE_SUPPLY_QUOTE_STAGE.org.brand.accent} />
      <QuoteStageView data={SAMPLE_SUPPLY_QUOTE_STAGE} logoUrl={SAMPLE_LOGO} number="Q-2026-012" token="preview" onAccept={previewNoop} onRequestChanges={previewNoop} onReject={previewNoop} />
    </>
  );
}
