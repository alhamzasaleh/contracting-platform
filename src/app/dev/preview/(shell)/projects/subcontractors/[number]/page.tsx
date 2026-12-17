import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { PageHeader } from "@/components/shell/app-shell";
import { previewFindSubPhone, previewNoop, previewExtendSubLink, previewSubLink } from "../../../../preview-actions";
import { subsWithPhones, withBackchargeTax, withLinkState, withNoted, withOffsetStory, withPayState } from "../../../../sample-subs";

/** A subcontractor's page with the sample data (any SC- number of the sample; any other number shows the first — the layout check opens it with a sample number). */
/** `?phone=none`: SC-2026-005 without a phone, SC-2026-007 with an old landline (piece 4a). `?link=soon|lastday|expired`: his page link in that state (4b). `?pay=mixed|today`: late and the next payday together, and on that Thursday (Sara, 4d). `?noted=1`: SC-2026-014 with his note CN-0042 recorded on F-1207 (Munira, 5ج-2 round 2). `?tax=1`: SC-2026-009 VAT-registered, his repair deductions with our tax invoices (4هـ-3); `&story=ab`: the deduction on the majlis settling his villa's work by offset (stage B). */
export default async function P({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ phone?: string; link?: string; pay?: string; noted?: string; tax?: string; story?: string }> }) {
  const { number } = await params;
  const sp = await searchParams;
  const base = subsWithPhones(sp.phone);
  const found = base.subs.find((s) => s.number === number) ?? base.subs[0];
  const SAMPLE_SUBS = withOffsetStory(withBackchargeTax(withNoted(withPayState(withLinkState(base, sp.link, found.id), sp.pay, found.id), sp.noted === "1"), sp.tax === "1"), sp.tax === "1" && sp.story === "ab");
  const sub = SAMPLE_SUBS.subs.find((x) => x.id === found.id) ?? found;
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
        actions={{ saveSub: previewNoop as never, findPhone: previewFindSubPhone, saveAgreement: previewNoop, answerVat: previewNoop, setAgreementStatus: previewNoop, addWork: previewNoop, deleteWork: previewNoop, addPayment: previewNoop, addPaymentProof: previewNoop, cancelPayment: previewNoop, addReceipt: previewNoop, addReceiptProof: previewNoop, cancelReceipt: previewNoop, recordCredit: previewNoop, recordCreditFile: previewNoop, removeCredit: previewNoop, setInvoice: previewNoop, setInvoiceFile: previewNoop, issueLink: previewSubLink, extendLink: previewExtendSubLink, revokeLinks: previewNoop, sendAgreement: previewNoop as never, withdrawAgreement: previewNoop }}
      />
    </div>
  );
}
