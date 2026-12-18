"use client";
/**
 * «سند تحويل داخلي» (TR-, cash sheet piece 1): «سند سحب نقدي من البنك إلى الصندوق» or «سند إيداع نقدي من الصندوق في
 * البنك» — the amount in figures and words, the day, reason and bank reference, signed by the cashier and the
 * approver. A cancelled one carries the «ملغى» stamp.
 */
import { useLocale, useTranslations } from "next-intl";
import { Paper } from "@/components/documents/paper";
import { useFormatter } from "@/components/formatter-provider";
import { ARTICLE, Corner, Header, Row, type DocOrg } from "@/components/subcontractors/documents";
import type { CashTransfer } from "@/lib/finance/cash-transfer";
import { amountInWords } from "@/lib/tafqeet";
import { formatIban } from "@/lib/validation/iban";
import { cn } from "@/lib/utils";

export type CashTransferVoucherDoc = Pick<CashTransfer, "number" | "direction" | "amount" | "moved_on" | "reason" | "reference" | "status" | "cancel_reason"> & {
  cancelled_on: string | null;
  /** the company's account when it was recorded (Sara: name the account the cash left or entered) */
  bank?: { bank_name: string | null; account_name: string | null; iban: string } | null;
};

export function CashTransferVoucherDocument({ org, data: x }: { org: DocOrg; data: CashTransferVoucherDoc }) {
  const t = useTranslations("cashTransferVoucher");
  const tv = useTranslations("voucher");
  const locale = useLocale() as "ar" | "en";
  const { fmt } = useFormatter();
  const dead = x.status === "cancelled";
  const bankText = x.bank ? (
    <>
      {x.bank.bank_name ?? t("bank")} · <bdi dir="ltr" className="font-latin">{formatIban(x.bank.iban)}</bdi>
    </>
  ) : (
    t("bank")
  );
  return (
    <Paper>
      <article className={cn(ARTICLE, "print:gap-3 print:leading-6")} data-testid="cash-transfer-voucher">
        <Corner />
        <Header org={org} title={t(`title_${x.direction}`)} number={x.number} date={x.moved_on} />
        {dead && (
          <p className="rounded-2xl border-2 border-danger px-5 py-3 text-[14px] font-bold text-danger">
            {t("cancelled", { date: x.cancelled_on ? fmt.date(x.cancelled_on) : "", reason: x.cancel_reason ?? "" })}
          </p>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-3 rounded-2xl bg-gypsum px-5 py-4 print:gap-2 print:py-2.5">
          <span className="text-doc-muted">{t("amount")}</span>
          <span className={cn("text-[26px] font-extrabold", dead && "text-doc-muted line-through")} data-testid="cash-transfer-voucher-amount">{fmt.money(x.amount)}</span>
          <span className="w-full text-[13px] font-semibold" data-testid="cash-transfer-voucher-words">{amountInWords(x.amount, locale)}</span>
        </div>
        <div className="relative">
          <dl>
            <Row label={t("from")}>{x.direction === "to_cash" ? bankText : t("box")}</Row>
            <Row label={t("to")}>{x.direction === "to_cash" ? t("box") : bankText}</Row>
            <Row label={t("reason")}>{x.reason}</Row>
            {x.reference && <Row label={t("reference")}><bdi dir="ltr" className="font-latin">{x.reference}</bdi></Row>}
          </dl>
          {dead && (
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 z-10 mx-auto w-fit -translate-y-1/2 -rotate-[18deg] rounded-2xl border-[6px] border-danger/70 px-10 py-2 text-[72px] font-extrabold leading-none text-danger/70" data-testid="cash-transfer-void-mark">
              {tv("voidStamp")}
            </span>
          )}
        </div>
        <footer className="grid grid-cols-2 grid-rows-[auto_auto_auto] gap-x-6 gap-y-1 border-t border-sand pt-5 print:break-inside-avoid print:pt-3">
          {dead ? (
            <p className="col-span-2 mt-2 text-[12px] font-bold text-danger">{t("voidNotValid")}</p>
          ) : (
            (["cashier", "approver"] as const).map((k) => (
              <div key={k} className="row-span-3 grid grid-rows-subgrid">
                <p className="font-bold">{t(k)}</p>
                {/* a name line for both, empty when unknown, so both signature lines stand on one level (Sara) */}
                <p className="min-h-5 text-[13px]">{k === "approver" ? org.signatory_name ?? "" : ""}</p>
                <div className="self-end pt-8 print:pt-5"><p className="border-t border-dashed border-sand pt-1 text-[12px] text-doc-muted" data-testid={`cash-transfer-sign-${k}`}>{t("signature")}</p></div>
              </div>
            ))
          )}
        </footer>
      </article>
    </Paper>
  );
}
