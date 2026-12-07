import { notFound } from "next/navigation";
import { BrandStyle } from "@/components/brand-style";
import { AddendumDocument } from "@/components/contracts/addendum-document";
import { PrintButton } from "@/components/quotes/print-button";
import { isDesignPreviewEnabled } from "@/env";
import { SAMPLE_ORG as BRAND } from "../../../sample";
import { SAMPLE_CONTRACT } from "../../../sample-contracts";
import { SAMPLE_LOGO } from "../../../sample-logo";

/** Additional-works addendum with sample data (same page as /print/addenda/<number>). */
export default async function PreviewAddendum({ params }: { params: Promise<{ number: string }> }) {
  if (!isDesignPreviewEnabled()) notFound();
  const { number } = await params;
  const a = SAMPLE_CONTRACT.addenda.find((x) => x.number === decodeURIComponent(number)) ?? SAMPLE_CONTRACT.addenda[0];
  return (
    <main className="min-h-dvh bg-background py-6">
      <BrandStyle primary={BRAND.brand.primary} accent={BRAND.brand.accent} />
      <div className="mx-auto mb-4 flex max-w-[820px] justify-end px-4 print:hidden">
        <PrintButton />
      </div>
      <AddendumDocument
        data={{
          org: { name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", bank_name: BRAND.bank_name, bank_account_name: BRAND.bank_account_name, bank_iban: BRAND.bank_iban, logoUrl: SAMPLE_LOGO },
          client: { name: SAMPLE_CONTRACT.client.name },
          contract: { number: SAMPLE_CONTRACT.contract.number, title: "فيلا النرجس" },
          addendum: { ...a, vat_percent: 0, accepted_signature: null },
        }}
      />
    </main>
  );
}
