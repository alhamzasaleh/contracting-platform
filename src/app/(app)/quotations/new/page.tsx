import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ItemsEditorView } from "@/components/items/items-editor";
import { QuoteEditorView } from "@/components/quotes/quote-views";
import { PageHeader } from "@/components/shell/app-shell";
import { requirePermission } from "@/lib/auth/session";
import { loadItemsEditor } from "@/lib/data/items";
import { loadQuoteEditor } from "@/lib/data/quotes";
import { saveQuoteVersion } from "../actions";
import { readItemsQuoteAi, saveItemsQuoteVersion } from "../items-actions";

const AREA = ["gypsum", "interior", "exterior"];

export default async function NewQuotePage({ searchParams }: { searchParams: Promise<{ survey?: string; service?: string }> }) {
  const { survey, service } = await searchParams;
  if (!survey || !service || !/^[a-z0-9_-]{1,40}$/i.test(service)) notFound();
  const session = await requirePermission("quotes.manage");
  await requirePermission("costs.view");
  const t = await getTranslations("quotes");
  if (!AREA.includes(service)) {
    // a service priced by items (cameras, network…): its own editor
    const d = await loadItemsEditor(session, { surveyNumber: survey, serviceCode: service });
    return (
      <div>
        <PageHeader title={t("newQuote")} description={d.service.name} />
        <ItemsEditorView {...d} onSave={saveItemsQuoteVersion} onRead={readItemsQuoteAi} />
      </div>
    );
  }
  const d = await loadQuoteEditor(session, { surveyNumber: survey, service: service as "gypsum" | "interior" | "exterior" });
  return (
    <div>
      <PageHeader title={t("newQuote")} description={t(`service_${d.kind}`)} />
      <QuoteEditorView {...d} quote={null} onSave={saveQuoteVersion} />
    </div>
  );
}
