"use client";
/**
 * The owner's voucher (piece 5د-2, criterion 19): «سند صرف للمالك» for money out (drawing, advance),
 * «سند قبض من المالك» for money in (repayment, deposit) — the amount in figures and words, bank or box,
 * the day, reference and note, his signature. A cancelled one carries the «ملغى» stamp.
 */
import { useLocale, useTranslations } from "next-intl";
import { Paper } from "@/components/documents/paper";
import { useFormatter } from "@/components/formatter-provider";
import { ARTICLE, Corner, Header, Row, type DocOrg } from "@/components/subcontractors/documents";
import type { OwnerMove } from "@/lib/finance/owner-account";
import { amountInWords } from "@/lib/tafqeet";
import { cn } from "@/lib/utils";

export type OwnerVoucherDoc = Pick<OwnerMove, "number" | "kind" | "account" | "amount" | "moved_on" | "reference" | "note" | "due_on" | "status" | "cancel_reason"> & { cancelled_on: string | null };

export function OwnerVoucherDocument({ org, data: m }: { org: DocOrg; data: OwnerVoucherDoc }) {
  const t = useTranslations("ownerVoucher");
  const to = useTranslations("owner");
  const tv = useTranslations("voucher");
  const locale = useLocale() as "ar" | "en";
  const { fmt } = useFormatter();
  const out = m.kind === "drawing" || m.kind === "advance";
  const dead = m.status === "cancelled";
  return (
    <Paper>
      <article className={cn(ARTICLE, "print:gap-3 print:leading-6")} data-testid="owner-voucher">
        <Corner />
        <Header org={org} title={t(out ? "titleOut" : "titleIn")} number={m.number} date={m.moved_on} />
        {dead && (
          <p className="rounded-2xl border-2 border-danger px-5 py-3 text-[14px] font-bold text-danger">
            {t("cancelled", { date: m.cancelled_on ? fmt.date(m.cancelled_on) : "", reason: m.cancel_reason ?? "" })}
          </p>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-3 rounded-2xl bg-gypsum px-5 py-4 print:gap-2 print:py-2.5">
          <span className="text-doc-muted">{t("amount")}</span>
          <span className={cn("text-[26px] font-extrabold", dead && "text-doc-muted line-through")} data-testid="owner-voucher-amount">{fmt.money(m.amount)}</span>
          <span className="w-full text-[13px] font-semibold" data-testid="owner-voucher-words">{amountInWords(m.amount, locale)}</span>
        </div>
        {/* the stamp sits on the voucher's details, under the amount and the reason (Sara, 5د-1: in print it covered them) */}
        <div className="relative">
          <dl>
            <Row label={t("kind")}>{t(`kind_${m.kind}`)}</Row>
            <Row label={t(out ? "from" : "into")}>{to(`account_${m.account}`)}</Row>
            {m.kind === "advance" && m.due_on && <Row label={to("due")}>{fmt.date(m.due_on)}</Row>}
            {m.reference && <Row label={t("reference")}><bdi dir="ltr" className="font-latin">{m.reference}</bdi></Row>}
            {m.note && <Row label={to("note")}>{m.note}</Row>}
          </dl>
          {dead && (
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 z-10 mx-auto w-fit -rotate-[18deg] rounded-2xl border-[6px] border-danger/70 px-10 py-2 text-[72px] font-extrabold leading-none text-danger/70" data-testid="owner-void-mark">
              {tv("voidStamp")}
            </span>
          )}
        </div>
        <footer className="grid gap-1 border-t border-sand pt-5 print:pt-3 print:break-inside-avoid">
          <p className="font-bold">{t(out ? "receiver" : "payer")}</p>
          {/* the owner by name, else left for his hand (Abdulaziz: never the company receiving from itself) */}
          {org.signatory_name ? <p className="text-[13px]">{org.signatory_name}</p> : null}
          {dead ? (
            <p className="mt-6 text-[12px] font-bold text-danger">{t("voidNotValid")}</p>
          ) : (
            <div className="max-w-80 pt-8 print:pt-5"><p className="border-t border-dashed border-sand pt-1 text-[12px] text-doc-muted" data-testid="owner-voucher-sign">{t("signature")}</p></div>
          )}
        </footer>
      </article>
    </Paper>
  );
}
