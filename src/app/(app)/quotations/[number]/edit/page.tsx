import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ItemsEditorView } from "@/components/items/items-editor";
import { QuoteEditorView } from "@/components/quotes/quote-views";
import { PageHeader } from "@/components/shell/app-shell";
import { requirePermission } from "@/lib/auth/session";
import { loadItemsEditor } from "@/lib/data/items";
import { loadQuoteEditor } from "@/lib/data/quotes";
import { createClient } from "@/lib/supabase/server";
import { saveQuoteVersion } from "../../actions";
import { readItemsQuoteAi, saveItemsQuoteVersion } from "../../items-actions";

export default async function EditQuotePage({ params }: { params: Promise<{ number: string }> }) {
  const { number: raw } = await params;
  const number = decodeURIComponent(raw);
  const session = await requirePermission("quotes.manage");
  await requirePermission("costs.view");
  const t = await getTranslations("quotes");
  const supabase = await createClient();
  const { data: q } = await supabase.from("quotes").select("service").eq("organization_id", session.organization.id).eq("number", number).maybeSingle();
  if (!q) notFound();
  if (q.service === "items") {
    const d = await loadItemsEditor(session, { quoteNumber: number });
    return (
      <div>
        <PageHeader title={t("newVersionOf", { number: d.quote!.number })} description={d.service.name} />
        <ItemsEditorView {...d} onSave={saveItemsQuoteVersion} onRead={readItemsQuoteAi} />
      </div>
    );
  }
  const d = await loadQuoteEditor(session, { quoteNumber: number });
  return (
    <div>
      <PageHeader title={t("newVersionOf", { number: d.quote!.number })} description={t(`service_${d.kind}`)} />
      <QuoteEditorView {...d} quote={d.quote} onSave={saveQuoteVersion} />
    </div>
  );
}
