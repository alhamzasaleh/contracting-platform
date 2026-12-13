import { getTranslations } from "next-intl/server";
import { QuoteView } from "@/components/quotes/quote-views";
import { PageHeader } from "@/components/shell/app-shell";
import { requirePermission } from "@/lib/auth/session";
import { loadPricingSettings } from "@/lib/data/catalogue";
import { loadQuote } from "@/lib/data/quotes";
import { orgLogoUrl } from "@/lib/org";
import { decideApproval, deleteQuote, issueQuote, revokeQuoteLink, revokeShareLink, sendQuote, setQuoteOptions, shareProjectLink } from "../actions";
import { linkOrderSubcontractor } from "../items-actions";

export default async function QuotePage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const session = await requirePermission("quotes.view");
  const t = await getTranslations("quotes");
  const [detail, settings, logoUrl] = await Promise.all([
    loadQuote(session, decodeURIComponent(number)),
    loadPricingSettings(session),
    orgLogoUrl(session.organization),
  ]);
  const o = session.organization;
  return (
    <div>
      <PageHeader title={t("quote")} />
      <QuoteView
        detail={detail}
        org={{ name: o.name, legal_name: o.legal_name, cr_number: o.cr_number, vat_number: o.vat_number, phone: o.phone, city: o.city, logoUrl }}
        warrantyMonths={detail.contract?.warranty_months ?? Number(settings?.default_warranty_months ?? 6)}
        actions={{ issue: issueQuote, decide: decideApproval, options: setQuoteOptions, send: sendQuote, revokeLink: revokeQuoteLink, share: shareProjectLink, revokeShare: revokeShareLink, linkSub: linkOrderSubcontractor, ...(detail.canDelete ? { deleteQuote } : {}) }}
      />
    </div>
  );
}
