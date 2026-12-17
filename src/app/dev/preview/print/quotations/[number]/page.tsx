import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { PrintButton } from "@/components/quotes/print-button";
import { QuoteDocument } from "@/components/quotes/quote-document";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_LOGO } from "../../../sample-logo";
import { SAMPLE_ITEMS_QUOTE, SAMPLE_SUPPLY_QUOTE } from "../../../sample-items";

/** The printed items quote (same page as /print/quotations/<number>): Q-2026-012 = supply only, else supply + install. */
export default async function P({ params }: { params: Promise<{ number: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  const detail = decodeURIComponent(number) === "Q-2026-012" ? SAMPLE_SUPPLY_QUOTE : SAMPLE_ITEMS_QUOTE;
  if (!detail.current) notFound();
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <QuoteDocument
        org={{ name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", vat_number: "311111111111113", phone: "0551234567", city: "الرياض", logoUrl: SAMPLE_LOGO }}
        number={detail.quote.number}
        version={detail.current.version}
        date={detail.current.created_at}
        validUntil={detail.quote.valid_until}
        client={detail.client}
        view={detail.current.clientView}
        notes={detail.current.notes}
        warrantyMonths={detail.contract?.warranty_months ?? 0}
        project={detail.quote.title}
      />
    </main>
  );
}
