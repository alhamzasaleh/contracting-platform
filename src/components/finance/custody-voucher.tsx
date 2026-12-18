"use client";
/**
 * Custody voucher (CU-, cash sheet piece 3, Abdulaziz): «سند صرف عهدة» for a top-up, «سند استرداد عهدة» for a
 * return — the holder, the amount in figures and words, from / to the box or the bank, his custody before and after
 * (frozen when recorded), the part reimbursing money he fronted, his pledge and three signatures. A cancelled one
 * carries the «ملغى» stamp, no balances and no signatures.
 */
import { useLocale, useTranslations } from "next-intl";
import { Paper } from "@/components/documents/paper";
import { useFormatter } from "@/components/formatter-provider";
import { ARTICLE, Corner, Header, Row, type DocOrg } from "@/components/subcontractors/documents";
import { custodyAfter, reimbursedPart } from "@/lib/finance/custody-voucher";
import { amountInWords } from "@/lib/tafqeet";
import { cn } from "@/lib/utils";

export type CustodyVoucherDoc = {
  number: string;
  kind: "topup" | "return";
  entry_date: string;
  amount: number;
  description: string;
  cash_side: "bank" | "cash" | null;
  balance_before: number | null;
  /** «name · job» of the holder */
  holder: string;
  cancelled: { on: string; reason: string } | null;
};

export function CustodyVoucherDocument({ org, data: x }: { org: DocOrg; data: CustodyVoucherDoc }) {
  const t = useTranslations("custodyVoucher");
  const tv = useTranslations("voucher");
  const locale = useLocale() as "ar" | "en";
  const { fmt } = useFormatter();
  const dead = !!x.cancelled;
  const name = x.holder.split(" · ")[0];
  const place = x.cash_side === "cash" ? t("box") : t("bank");
  const before = x.balance_before ?? 0;
  const after = custodyAfter(x.kind, before, x.amount);
  const part = reimbursedPart(x.kind, before, x.amount);
  const money = (v: number) => (v < 0 ? t("owed", { amount: fmt.money(-v) }) : fmt.money(v));
  const words = amountInWords(x.amount, locale);
  const pledge = x.kind === "topup"
    ? t("pledge_topup", { name, org: org.legal_name ?? org.name, amount: fmt.money(x.amount), words })
    : t(x.cash_side === "cash" ? "pledge_return_box" : "pledge_return_bank", { name, amount: fmt.money(x.amount), words });
  const signs = x.kind === "topup" ? (["receiver", "companyGave", "approver"] as const) : (["giver", "companyGot", "approver"] as const);
  return (
    <Paper>
      <article className={cn(ARTICLE, "print:gap-3 print:leading-6")} data-testid="custody-voucher">
        <Corner />
        <Header org={org} title={t(`title_${x.kind}`)} number={x.number} date={x.entry_date} />
        {dead && (
          <p className="rounded-2xl border-2 border-danger px-5 py-3 text-[14px] font-bold text-danger">
            {t("cancelled", { date: fmt.date(x.cancelled!.on), reason: x.cancelled!.reason })}
          </p>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-3 rounded-2xl bg-gypsum px-5 py-4 print:gap-2 print:py-2.5">
          <span className="text-doc-muted">{t("amount")}</span>
          <span className={cn("text-[26px] font-extrabold", dead && "text-doc-muted line-through")} data-testid="custody-voucher-amount">{fmt.money(x.amount)}</span>
          <span className="w-full text-[13px] font-semibold" data-testid="custody-voucher-words">{words}</span>
        </div>
        <div className="relative">
          <dl>
            <Row label={t("holder")}><bdi>{x.holder}</bdi></Row>
            <Row label={x.kind === "topup" ? t("from") : t("to")}>{place}</Row>
            <Row label={t("statement")}>{x.description}</Row>
            {!dead && (
              <Row label={t("before")}>
                <span data-testid="custody-voucher-balance">{money(before)} · {t("after")} {money(after)}</span>
              </Row>
            )}
          </dl>
          {!dead && part > 0 && (
            <p className="mt-2 text-[13px] font-semibold" data-testid="custody-voucher-reimbursed">
              {part >= x.amount ? t("reimbursedAll") : t("reimbursedPart", { part: fmt.money(part), rest: fmt.money(Math.round((x.amount - part) * 100) / 100) })}
            </p>
          )}
          {dead && (
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 z-10 mx-auto w-fit -translate-y-1/2 -rotate-[18deg] rounded-2xl border-[6px] border-danger/70 px-10 py-2 text-[72px] font-extrabold leading-none text-danger/70" data-testid="custody-void-mark">
              {tv("voidStamp")}
            </span>
          )}
        </div>
        {!dead && <p className="text-[14px] leading-7" data-testid="custody-voucher-pledge">{pledge}</p>}
        <footer className="grid grid-cols-3 grid-rows-[auto_auto_auto] gap-x-6 gap-y-1 border-t border-sand pt-5 print:break-inside-avoid print:pt-3">
          {dead ? (
            <p className="col-span-3 mt-2 text-[12px] font-bold text-danger">{t("voidNotValid")}</p>
          ) : (
            signs.map((k) => (
              <div key={k} className="row-span-3 grid grid-rows-subgrid">
                <p className="text-[13px] font-bold">{t(k)}</p>
                <p className="min-h-5 text-[13px]">{k === "receiver" || k === "giver" ? <bdi>{name}</bdi> : k === "approver" ? org.signatory_name ?? "" : ""}</p>
                <div className="self-end pt-8 print:pt-5"><p className="border-t border-dashed border-sand pt-1 text-[12px] text-doc-muted" data-testid={`custody-sign-${k}`}>{t("signature")}</p></div>
              </div>
            ))
          )}
        </footer>
      </article>
    </Paper>
  );
}
