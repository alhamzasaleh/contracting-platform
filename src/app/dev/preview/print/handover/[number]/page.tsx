import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { HandoverCertificate } from "@/components/projects/handover-certificate";
import { PrintButton } from "@/components/quotes/print-button";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_LOGO } from "../../../sample-logo";
import { SAMPLE_SUPPLY_VIEW } from "../../../sample-items";

/** Final handover certificate with sample data (same page as /print/handover/<number>). */
export default async function PreviewHandover({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ deemed?: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  const { deemed } = await searchParams;
  // «توريد فقط» (C-2026-013): the delivery & receipt record — signed, or ?deemed=1 taken as received
  const supply = decodeURIComponent(number) === "C-2026-013";
  return (
    <main className="min-h-dvh bg-background py-6 print:bg-white print:py-0">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <HandoverCertificate
        data={{
          org: { name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", logoUrl: SAMPLE_LOGO },
          client: supply ? { name: "عبدالله المانع", id_number: "1000000008" } : { name: "أبو محمد العتيبي", id_number: "1000000008" },
          contract: supply
            ? { number: "C-2026-013", service: "items", warranty_months: 0, title: "شبكة فيلا الملقا", accepted_at: "2026-12-14T09:10:00Z" }
            : { number: decodeURIComponent(number), service: "gypsum", warranty_months: 6, title: "مجلس السهلي" },
          final: supply
            ? deemed ? { confirmed_at: "2026-12-16T08:00:00Z", confirmed_name: null, signature: null, sent_at: "2026-12-14T08:00:00Z" } : { confirmed_at: "2026-12-16T13:20:00Z", confirmed_name: "عبدالله المانع", signature: null }
            : { confirmed_at: "2026-11-20T10:30:00Z", confirmed_name: "أبو محمد العتيبي", signature: null },
          supply: supply ? { items: SAMPLE_SUPPLY_VIEW.items } : null,
        }}
      />
    </main>
  );
}
