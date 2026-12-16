import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { PageHeader } from "@/components/shell/app-shell";
import { previewFindSubPhone, previewNoop, previewSubLink } from "../../../../preview-actions";
import { subsWithPhones } from "../../../../sample-subs";

/** A subcontractor's page with the sample data (any SC- number of the sample; any other number shows the first — the layout check opens it with a sample number). */
/** `?phone=none`: SC-2026-005 without a phone, SC-2026-007 with an old landline (piece 4a). */
export default async function P({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ phone?: string }> }) {
  const { number } = await params;
  const SAMPLE_SUBS = subsWithPhones((await searchParams).phone);
  const sub = SAMPLE_SUBS.subs.find((s) => s.number === number) ?? SAMPLE_SUBS.subs[0];
  const t = await getTranslations("subs");
  return (
    <div className="min-w-0">
      <Link href="/dev/preview/projects/subcontractors" className="mb-2 inline-flex min-h-11 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground" data-testid="sub-back">
        <ChevronRight className="size-4 ltr:rotate-180" aria-hidden /> {t("backToList")}
      </Link>
      <PageHeader title={sub.name} />
      <SubcontractorsView
        single
        data={{ ...SAMPLE_SUBS, subs: [sub], agreements: SAMPLE_SUBS.agreements.filter((g) => g.subcontractor_id === sub.id), links: (SAMPLE_SUBS.links ?? []).filter((l) => l.subcontractor_id === sub.id) }}
        base="/dev/preview"
        orgName="مؤسسة لاست كوت"
        actions={{ saveSub: previewNoop as never, findPhone: previewFindSubPhone, saveAgreement: previewNoop, answerVat: previewNoop, setAgreementStatus: previewNoop, addWork: previewNoop, deleteWork: previewNoop, addPayment: previewNoop, addPaymentProof: previewNoop, cancelPayment: previewNoop, setInvoice: previewNoop, issueLink: previewSubLink, revokeLinks: previewNoop }}
      />
    </div>
  );
}
