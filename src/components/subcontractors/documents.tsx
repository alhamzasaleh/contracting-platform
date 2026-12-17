"use client";
import { m2Digits } from "@/lib/subcontractors/portal";
import { Paper } from "@/components/documents/paper";
import { useLocale, useTranslations } from "next-intl";
import { keepTime } from "@/lib/subcontractors/receipt";
import { BrandLogo } from "@/components/brand-logo";
import { useFormatter } from "@/components/formatter-provider";
import { useListSep } from "@/components/forms/form-kit";
import type { SubReceiptDoc, SubStatementDoc, SubVoucherDoc } from "@/lib/data/subcontractors";
import { amountInWords } from "@/lib/tafqeet";
import { cn, iso, ltr } from "@/lib/utils";
import { formatIban } from "@/lib/validation/iban";

const r2 = (x: number) => Math.round(x * 100) / 100;
import { useSubDueWhen } from "@/components/subcontractors/sub-dues";

export type DocOrg = { name: string; legal_name: string | null; cr_number?: string | null; vat_number?: string | null; city?: string | null; address?: string | null; signatory_name?: string | null; signatory_title?: string | null; logoUrl?: string | null };

export function Header({ org, title, number, date }: { org: DocOrg; title: string; number: string; date?: string }) {
  const sep = useListSep();
  const t = useTranslations("voucher");
  const { fmt } = useFormatter();
  const name = org.legal_name ?? org.name;
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-primary pb-4">
      <div className="grid justify-items-start gap-3" data-testid="doc-company">
        {org.logoUrl && <BrandLogo src={org.logoUrl} label={org.name} className="text-basalt" fit="h-auto w-[190px] max-h-16" />}
        <div className="text-[12px] leading-6 text-doc-muted">
          <p className="text-[14px] font-extrabold text-basalt">{name}</p>
          {org.cr_number && <p>{t("cr", { n: org.cr_number })}</p>}
          {org.vat_number && <p>{t("orgVat", { n: org.vat_number })}</p>}
          {(org.city || org.address) && <p>{[org.address, org.city].filter(Boolean).join(sep)}</p>}
        </div>
      </div>
      <div className="text-end">
        <p className="font-extrabold text-primary text-[24px]" data-testid="doc-title">{title}</p>
        <p className="font-latin text-[13px]">
          <bdi dir="ltr" className="whitespace-nowrap">{number}</bdi>
        </p>
        {date && <p className="text-[12px] text-doc-muted">{fmt.date(date)}</p>}
      </div>
    </header>
  );
}

export const Corner = () => <span aria-hidden className="absolute end-0 top-0 size-10 bg-clay [clip-path:polygon(0_0,100%_0,100%_100%)] rtl:[clip-path:polygon(0_0,100%_0,0_100%)] print:size-8" />;
export const ARTICLE = "relative mx-auto grid min-w-0 max-w-[820px] gap-6 overflow-hidden rounded-3xl border border-border bg-white text-[14px] leading-7 text-basalt print:rounded-none print:border-0 print:px-0 print:pb-0 print:pt-10 p-10";

/** سند صرف — a payment to a subcontractor (SP-), signed by him on receipt. */
export function SubVoucherDocument({ org, data }: { org: DocOrg; data: SubVoucherDoc }) {
  const t = useTranslations("voucher");
  const ts = useTranslations("subs");
  const locale = useLocale() as "ar" | "en";
  const { fmt } = useFormatter();
  const v = data.voucher;
  // his VAT in it — never on a cancelled copy (Sara / Munira: a void voucher shows no VAT as if it stood)
  const withVat = !v.cancelled && (v.vat ?? 0) > 0;
  const vat = v.vat ?? 0;
  // the part carrying VAT (older loaders without it: the whole amount)
  const taxable = v.taxable && v.taxable > 0 ? v.taxable : v.amount;
  const partTaxable = withVat && taxable < v.amount - 0.005;
  const vatLabel = v.rate ? t("vatIn", { rate: fmt.number(v.rate) }) : t("vatInPart");
  // no tax invoice of his yet: the VAT printed is our estimate
  const estimated = withVat && !v.invoice_number;
  return (
    <Paper>
      {/* one A4 sheet with its signatures, VAT lines included (Sara, round 2) */}
      <article className={cn(ARTICLE, "print:gap-3 print:leading-6")} data-testid="sub-voucher">
      <Corner />
      <Header org={org} title={t("title")} number={v.number} date={v.paid_on} />
      {v.cancelled && (
        <>
          {/* a stamp across the page — no one can take it for a valid voucher (Sara, Dec 2026) */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-[42%] z-10 mx-auto w-fit -rotate-[18deg] rounded-2xl border-[6px] border-danger/70 px-10 py-2 text-[72px] font-extrabold leading-none text-danger/70"
            data-testid="voucher-void-mark"
          >
            {t("voidStamp")}
          </span>
          <p className="rounded-2xl border-2 border-danger px-5 py-3 text-[14px] font-bold text-danger" data-testid="voucher-cancelled-stamp">
            {t("voidNotValid")} · {v.cancelled.reason ? ts("cancelledBy", { date: fmt.date(v.cancelled.on), reason: v.cancelled.reason }) : t("voidWhen", { date: fmt.date(v.cancelled.on) })}
          </p>
        </>
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-3 rounded-2xl bg-gypsum px-5 py-4 print:gap-2 print:py-2.5">
        <span className="text-doc-muted">{withVat ? t("amountWithVat") : t("amount")}</span>
        <span className={cn("text-[26px] font-extrabold", v.cancelled && "text-doc-muted line-through")}>{fmt.money(v.amount)}</span>
        <span className="w-full text-[13px] font-semibold">{amountInWords(v.amount, locale)}</span>
        {withVat && (
          // inside the amount's box: what it is made of (whole taxable → net + VAT; part of it → the rest apart)
          <dl className="grid w-full gap-0.5 border-t border-sand pt-2 text-[13px]" data-testid="voucher-vat">
            {partTaxable && (
              <div className="flex justify-between gap-3"><dt className="text-doc-muted">{t("notTaxable")}</dt><dd className="tabular-nums">{fmt.money(r2(v.amount - taxable))}</dd></div>
            )}
            <div className="flex justify-between gap-3"><dt className="text-doc-muted">{partTaxable ? t("taxableNet") : t("beforeVat")}</dt><dd className="tabular-nums">{fmt.money(r2(taxable - vat))}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-doc-muted">{estimated ? t("vatEstimated", { label: vatLabel }) : vatLabel}</dt><dd className="tabular-nums">{fmt.money(vat)}</dd></div>
            {/* before his tax invoice arrives the VAT is our estimate (Saleh, Dec 2026, Abdulaziz Q3) */}
            {estimated && <p className="text-[12px] text-doc-muted" data-testid="voucher-vat-estimated">{t("vatEstimatedNote")}</p>}
          </dl>
        )}
      </div>
      <dl>
        <Row label={t("paidTo")}>
          {data.sub.name} · <bdi dir="ltr" className="font-latin whitespace-nowrap">{data.sub.number}</bdi>
        </Row>
        {withVat && data.sub.vat_number && <Row label={t("subVatNumber")}><bdi dir="ltr" className="font-latin">{data.sub.vat_number}</bdi></Row>}
        {!v.cancelled && v.invoice_number && <Row label={t("subInvoice")}><bdi dir="ltr" className="font-latin">{v.invoice_number}</bdi></Row>}
        {!v.cancelled && v.invoice_number && v.invoice_date && <Row label={t("subInvoiceDate")}>{fmt.date(v.invoice_date)}</Row>}
        <Row label={t("for")}>
          {ts("voucherFor", { scope: iso(data.agreement.scope), client: iso(data.agreement.client) })} <bdi dir="ltr" className="font-latin whitespace-nowrap">{data.agreement.contract}</bdi>
        </Row>
        <Row label={t("method")}>{t(`m_${v.method}` as "m_cash")}</Row>
        {v.reference && <Row label={t("reference")}><bdi dir="ltr" className="font-latin">{v.reference}</bdi></Row>}
        {data.sub.iban && <Row label={t("iban")}><bdi dir="ltr" className="font-latin">{formatIban(data.sub.iban)}</bdi></Row>}
        {v.note && <Row label={t("note")}>{v.note}</Row>}
      </dl>
      {/* his account and the signatures move to a page together — never the signatures alone (Sara, round 3) */}
      <div className="grid gap-6 print:gap-3 print:break-inside-avoid">
      {!v.cancelled && v.earned_then != null && v.paid_before != null && <VoucherAccount earned={v.earned_then} before={v.paid_before} taken={v.taken_then ?? 0} amount={v.amount} stages={data.agreement.schedule === "stages"} withVat={withVat && v.earned_vat !== false} />}
      <footer className="grid gap-6 border-t border-sand pt-5 print:pt-3 print:break-inside-avoid grid-cols-2">
        {/* both signature lines at one height, whatever stands above them (Sara, 5أ) */}
        <div className="flex flex-col gap-1">
          <p className="font-bold">{t("payer")}</p>
          <p className="text-[13px]">{org.legal_name ?? org.name}</p>
          {org.signatory_name && <p className="text-[13px] text-doc-muted">{[org.signatory_name, org.signatory_title].filter(Boolean).join(" · ")}</p>}
          {/* the payer signs too (Sara, round 4) */}
          {!v.cancelled && <div className="mt-auto pt-6 print:pt-4"><p className="border-t border-dashed border-sand pt-1 text-[12px] text-doc-muted" data-testid="voucher-sign-payer">{t("signatureStamp")}</p></div>}
        </div>
        <div className="flex flex-col gap-1">
          <p className="font-bold">{t("receiver")}</p>
          <p className="text-[13px]">{data.sub.name}</p>
          {v.cancelled ? (
            <p className="mt-6 text-[12px] font-bold text-danger">{t("voidNotValid")}</p>
          ) : (
            <>
              {/* he confirmed it from his page (piece 5أ): his own testimony, in his box above his signature line (Sara) */}
              {v.received_at && <p className="mt-2 text-[12px] text-doc-muted" data-testid="voucher-received">{t("receivedOnline", { date: keepTime(fmt.dateTime(v.received_at)) })}</p>}
              <div className="mt-auto pt-6 print:pt-4"><p className="border-t border-dashed border-sand pt-1 text-[12px] text-doc-muted" data-testid="voucher-sign-receiver">{t("signature")}</p></div>
            </>
          )}
        </div>
      </footer>
      </div>
    </article>
    </Paper>
  );
}

/**
 * سند قبض (piece 5ج-1) — money the subcontractor gave back: what it settles, his account on its day, our
 * signature only (no line for him). No VAT on it: his credit note carries the VAT (5ج-2).
 */
export function SubReceiptDocument({ org, data }: { org: DocOrg; data: SubReceiptDoc }) {
  const t = useTranslations("subReceipt");
  const tv = useTranslations("voucher");
  const ts = useTranslations("subs");
  const locale = useLocale() as "ar" | "en";
  const { fmt } = useFormatter();
  const r = data.receipt;
  // his balance after it (> 0 we owe him, < 0 he still holds ours): earned − paid + received − taken
  const after = r2(r.earned_then - r.paid_before + r.received_before + r.amount - r.taken_then);
  return (
    <Paper>
      <article className={cn(ARTICLE, "print:gap-3 print:leading-6")} data-testid="sub-receipt">
        <Corner />
        <Header org={org} title={t("title")} number={r.number} date={r.received_on} />
        {r.cancelled && (
          <>
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-[42%] z-10 mx-auto w-fit -rotate-[18deg] rounded-2xl border-[6px] border-danger/70 px-10 py-2 text-[72px] font-extrabold leading-none text-danger/70" data-testid="receipt-void-mark">
              {tv("voidStamp")}
            </span>
            <p className="rounded-2xl border-2 border-danger px-5 py-3 text-[14px] font-bold text-danger">
              {r.cancelled.reason ? ts("cancelledBy", { date: fmt.date(r.cancelled.on), reason: r.cancelled.reason }) : tv("voidWhen", { date: fmt.date(r.cancelled.on) })}
            </p>
          </>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-3 rounded-2xl bg-gypsum px-5 py-4 print:gap-2 print:py-2.5">
          <span className="text-doc-muted">{t("amount")}</span>
          <span className={cn("text-[26px] font-extrabold", r.cancelled && "text-doc-muted line-through")} data-testid="receipt-amount">{fmt.money(r.amount)}</span>
          <span className="w-full text-[13px] font-semibold" data-testid="receipt-words">{amountInWords(r.amount, locale)}</span>
        </div>
        <dl>
          <Row label={t("from")}>
            {data.sub.name} · <bdi dir="ltr" className="font-latin whitespace-nowrap">{data.sub.number}</bdi>
          </Row>
          {data.sub.vat_number && <Row label={tv("subVatNumber")}><bdi dir="ltr" className="font-latin">{data.sub.vat_number}</bdi></Row>}
          <Row label={t("for")}><span data-testid="receipt-about">{t(r.about === "repair" ? "aboutRepair" : r.about === "mixed" ? "aboutMixed" : "aboutRefund")}</span></Row>
          <Row label={t("project")}>
            {ts("voucherFor", { scope: iso(data.agreement.scope), client: iso(data.agreement.client) })} <bdi dir="ltr" className="font-latin whitespace-nowrap">{data.agreement.contract}</bdi>
          </Row>
          <Row label={t("method")}>{tv(`m_${r.method}` as "m_cash")}</Row>
          {r.reference && <Row label={tv("reference")}><bdi dir="ltr" className="font-latin">{r.reference}</bdi></Row>}
        </dl>
        <div className="grid gap-6 print:gap-3 print:break-inside-avoid">
          {!r.cancelled && (
            <dl className="grid gap-1 rounded-2xl border border-sand px-5 py-3 text-[13px]" data-testid="receipt-account">
              <Row label={data.agreement.schedule === "stages" ? tv("earnedThenStages") : tv("earnedThen")}><span className="block text-end tabular-nums">{fmt.money(r.earned_then)}</span></Row>
              <Row label={t("paidBefore")}><span className="block text-end tabular-nums">{fmt.money(r.paid_before)}</span></Row>
              {r.received_before > 0.005 && <Row label={t("receivedBefore")}><span className="block text-end tabular-nums">{fmt.money(r.received_before)}</span></Row>}
              {r.taken_then > 0.005 && <Row label={tv("takenBefore")}><span className="block text-end tabular-nums">{fmt.money(r.taken_then)}</span></Row>}
              {/* the sum adds up on the paper: this receipt's own line (Sara) */}
              <Row label={t("thisReceipt")}><span className="block text-end tabular-nums" data-testid="receipt-this">{fmt.money(r.amount)}</span></Row>
              <Row label={after < -0.005 ? t("holdsAfter") : t("leftAfter")}><strong className="block text-end tabular-nums" data-testid="receipt-after">{fmt.money(Math.abs(after))}</strong></Row>
            </dl>
          )}
          {/* the receiver signs: us — no line for him (he paid) */}
          <footer className="grid gap-1 border-t border-sand pt-5 print:pt-3 print:break-inside-avoid">
            <p className="font-bold">{t("receivedBy")}</p>
            <p className="text-[13px]">{org.legal_name ?? org.name}</p>
            {org.signatory_name && <p className="text-[13px] text-doc-muted">{[org.signatory_name, org.signatory_title].filter(Boolean).join(" · ")}</p>}
            {r.cancelled ? (
              <p className="mt-6 text-[12px] font-bold text-danger">{t("voidNotValid")}</p>
            ) : (
              <div className="max-w-80 pt-8 print:pt-5"><p className="border-t border-dashed border-sand pt-1 text-[12px] text-doc-muted" data-testid="receipt-sign">{tv("signatureStamp")}</p></div>
            )}
          </footer>
        </div>
      </article>
    </Paper>
  );
}

/** Where his account on that project stood when the voucher was paid (fixed by the database). */
function VoucherAccount({ earned, before, taken, amount, stages, withVat }: { earned: number; before: number; taken: number; amount: number; stages: boolean; withVat: boolean }) {
  const t = useTranslations("voucher");
  const { fmt } = useFormatter();
  // repair costs taken off him by then count like a payment (piece 4هـ-2, bug-hunter)
  const left = Math.round((earned - before - taken - amount) * 100) / 100;
  return (
    <dl className="grid gap-1 rounded-2xl border border-sand px-5 py-3 text-[13px]" data-testid="voucher-account">
      <Row label={`${stages ? t("earnedThenStages") : t("earnedThen")}${withVat ? ` (${t("withVat")})` : ""}`}><span className="block text-end tabular-nums">{fmt.money(earned)}</span></Row>
      <Row label={t("paidBefore")}><span className="block text-end tabular-nums">{fmt.money(before)}</span></Row>
      {taken > 0 && <Row label={t("takenBefore")}><span className="block text-end tabular-nums" data-testid="voucher-taken">{fmt.money(taken)}</span></Row>}
      <Row label={left < 0 ? t("aheadAfter") : t("leftAfter")}><strong className="block text-end tabular-nums">{fmt.money(Math.abs(left))}</strong></Row>
    </dl>
  );
}

/** كشف حساب مقاول الباطن — every work and payment by date with a running balance, and per project. */
export function SubStatementDocument({ org, data }: { org: DocOrg; data: Pick<SubStatementDoc, "sub" | "statement" | "agreements" | "today"> }) {
  const t = useTranslations("subs");
  const dueWhen = useSubDueWhen();
  const { fmt } = useFormatter();
  const { rows, totals } = data.statement;
  const cell = "px-2 py-1.5";
  // a deduction on a project: its own column and the balance, so 4,500 − 3,500 − 300 = 700 reads on the line (Sara)
  const withTakenCol = data.agreements.some((a) => (a.taken ?? 0) > 0.005);
  // money he gave back (piece 5ج-1): its own column, «المدفوع» stays his vouchers (Sara)
  const withBackCol = data.agreements.some((a) => (a.back ?? 0) > 0.005);
  const withBalanceCol = withTakenCol || withBackCol;
  // his VAT (piece 2d): a column and the totals' VAT only when any line carries it — never a word on VAT otherwise
  const withVat = rows.some((r) => r.vat > 0 || r.kind === "credit");
  const withTaken = rows.some((r) => r.kind === "backcharge" || r.kind === "backcharge_void");
  const withBack = rows.some((r) => r.kind === "receipt" || r.kind === "receipt_void");
  return (
    <Paper>
      <article className={ARTICLE} data-testid="sub-statement">
      <Corner />
      <Header org={org} title={t("statementTitle")} number={data.sub.number} date={data.today} />
      <p className="font-bold">
        {data.sub.name}
        {data.sub.vat_number && (
          <span className="block text-[12px] font-normal text-doc-muted" data-testid="statement-sub-vat">
            {t("subVatOf", { n: ltr(data.sub.vat_number) })}
          </span>
        )}
      </p>
      <div className={`grid gap-3 rounded-2xl bg-gypsum p-4 text-[13px] ${["grid-cols-3", "grid-cols-4", "grid-cols-5"][(totals.taken > 0 ? 1 : 0) + ((totals.back ?? 0) > 0 ? 1 : 0)]}`}>
        <Total label={t("earned")} value={fmt.money(totals.earned)} note={withVat && (totals.earnedVat ?? 0) > 0 ? t("ofVat", { vat: fmt.money(totals.earnedVat ?? 0) }) : undefined} />
        <Total
          label={t("paid")}
          value={fmt.money(totals.paid)}
          note={withVat && (totals.paidVat ?? 0) > 0 ? [t("ofVat", { vat: fmt.money(totals.paidVat ?? 0) }), (totals.estimatedVat ?? 0) > 0 ? t("ofEstimated", { vat: fmt.money(totals.estimatedVat ?? 0) }) : null, (totals.creditVat ?? 0) > 0 ? t("ofCredited", { vat: fmt.money(totals.creditVat ?? 0) }) : null].filter(Boolean).join(" · ") : undefined}
        />
        {(totals.back ?? 0) > 0 && <Total label={t("backTotal")} value={fmt.money(totals.back ?? 0)} />}
        {totals.taken > 0 && (
          <Total label={t("bcTaken")} value={fmt.money(totals.taken)}
            note={withVat && (totals.offsetSettled ?? 0) > 0 ? t("offsetUnderHis", { amount: fmt.money(totals.offsetSettled ?? 0), vat: fmt.money(totals.offsetVat ?? 0) }) : undefined} />
        )}
        <Total label={totals.balance < 0 ? t(totals.paid - (totals.back ?? 0) <= totals.earned ? "owedToUs" : "paidAhead") : t("due")} value={fmt.money(Math.abs(totals.balance))} strong />
      </div>
      {data.agreements.length > 0 && (
        <div className="-mx-1 overflow-x-auto px-1 print:mx-0 print:overflow-visible print:px-0">
          <table className="w-full min-w-[480px] text-[12px] print:min-w-0">
            <thead className="text-doc-muted">
              <tr className="border-b border-sand">
                <th className={`${cell} text-start font-semibold`}>{t("project")}</th>
                <th className={`${cell} text-end font-semibold`}>{t("agreed")}</th>
                <th className={`${cell} text-end font-semibold`}>{t("earned")}</th>
                <th className={`${cell} text-end font-semibold`}>{t("paid")}</th>
                {withBackCol && <th className={`${cell} text-end font-semibold`}>{t("backColumn")}</th>}
                {withTakenCol && <th className={`${cell} text-end font-semibold`}>{t("bcTaken")}</th>}
                {withBalanceCol && <th className={`${cell} text-end font-semibold`}>{t("balanceCol")}</th>}
              </tr>
            </thead>
            <tbody className="font-latin tabular-nums">
              {data.agreements.map((a, i) => (
                <tr key={`${a.contract}-${i}`} className="border-b border-sand/60">
                  <td className={`${cell} font-sans`}>
                    <bdi dir="ltr" className="whitespace-nowrap">{a.contract}</bdi> · {a.client} · {a.scope}
                  </td>
                  <td className={`${cell} text-end`}>
                    {fmt.money(a.agreed)}
                    {a.vat && <span className="block font-sans text-[11px] text-doc-muted">{t(a.vat === "mixed" ? "vatIncludedMixed" : "vatIncluded")}</span>}
                  </td>
                  <td className={`${cell} text-end`}>{fmt.money(a.earned)}</td>
                  <td className={`${cell} text-end`}>{fmt.money(a.paid)}</td>
                  {withBackCol && <td className={`${cell} text-end`} data-testid="statement-project-back">{fmt.money(a.back ?? 0)}</td>}
                  {withTakenCol && <td className={`${cell} text-end`} data-testid="statement-project-taken">{fmt.money(a.taken ?? 0)}</td>}
                  {withBalanceCol && <td className={`${cell} text-end`}>{fmt.money(Math.round((a.earned - a.paid + (a.back ?? 0) - (a.taken ?? 0)) * 100) / 100)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="-mx-1 overflow-x-auto px-1 print:mx-0 print:overflow-visible print:px-0">
        <table className="w-full min-w-[560px] text-[12px] print:min-w-0">
          <thead className="text-doc-muted">
            <tr className="border-b border-sand">
              <th className={`${cell} text-start font-semibold`}>{t("date")}</th>
              <th className={`${cell} text-start font-semibold`}>{t("entry")}</th>
              <th className={`${cell} text-end font-semibold`}>{t("earned")}</th>
              <th className={`${cell} text-end font-semibold`}>{t("paid")}</th>
              {/* repair costs taken off him: their own column, never with what he received (Sara, 4هـ-2) */}
              {withBack && <th className={`${cell} text-end font-semibold`}>{t("backColumn")}</th>}
              {withTaken && <th className={`${cell} text-end font-semibold`}>{t("bcColumn")}</th>}
              <th className={`${cell} text-end font-semibold`}>{t("balance")}</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.length === 0 && (
              <tr>
                <td colSpan={5 + (withTaken ? 1 : 0) + (withBack ? 1 : 0)} className={`${cell} text-doc-muted`}>{t("statementEmpty")}</td>
              </tr>
            )}
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-sand/60 align-top">
                <td className={`${cell} whitespace-nowrap font-latin`}>{fmt.date(r.date)}</td>
                <td className={cell}>
                  {r.kind === "work"
                    ? r.due
                      ? t("dueWork", { seq: r.due.seq, when: dueWhen(r.due) })
                      : r.stages
                        ? t("dueShare", { n: fmt.number(r.percent ?? 0, Number.isInteger(r.percent ?? 0) ? 0 : 2) })
                        : r.quantity_m2 != null
                      ? t("workM2", { n: fmt.number(r.quantity_m2, m2Digits(r.quantity_m2)) })
                      : t("workPct", { n: fmt.number(r.percent ?? 0, 0) })
                    : r.kind === "void"
                      ? t("voidLine")
                      : r.kind === "backcharge"
                        ? t("bcStatement")
                        : r.kind === "backcharge_void"
                          ? t("bcStatementVoid")
                          : r.kind === "receipt"
                            ? t("receiptLine")
                            : r.kind === "receipt_void"
                              ? t("receiptVoidLine")
                              : r.kind === "credit"
                                ? t("creditMove")
                                : r.kind === "offset"
                                  ? t("offsetStatement", { amount: fmt.money(r.settled ?? 0) })
                                  : t("paymentLine")}
                  {r.about && <span className="block text-doc-muted" data-testid="statement-backcharge-about">{t("bcAbout", { about: iso(r.about) })}</span>}
                  {/* piece 4هـ-3: our invoice (then the credit note that cancelled it) and our VAT in its text — never in his VAT column */}
                  {r.bc && (r.bc.invoice || r.bc.vat > 0) && (
                    <span className="block text-doc-muted" data-testid="statement-backcharge-invoice">
                      {/* each document on its own line, no separators to fall at a line's start in a narrow column (Sara) */}
                      {r.bc.invoice && <span className="block">{t.rich("bcOurInvoice", { number: () => <bdi dir="ltr" className="font-latin whitespace-nowrap">{r.bc!.invoice}</bdi> })}</span>}
                      {r.bc.credit_note && <span className="block">{t.rich("bcCreditNote", { number: () => <bdi dir="ltr" className="font-latin whitespace-nowrap">{r.bc!.credit_note}</bdi> })}</span>}
                      {/* a cancelled deduction moves nothing: no VAT of ours on it */}
                      {r.bc.vat > 0 && !r.bc.credit_note && <span className="block">{t("bcVatIn", { vat: fmt.money(r.bc.vat) })}</span>}
                    </span>
                  )}
                  {r.voucher && <> · <bdi dir="ltr" className="font-latin whitespace-nowrap">{r.voucher}</bdi></>}
                  {/* one project: its number and scope are in the table above (Sara, 2d) */}
                  {data.agreements.length > 1 && <span className="text-doc-muted"> · <bdi dir="ltr" className="font-latin whitespace-nowrap">{r.contract}</bdi> · {r.scope}</span>}
                  {(r.kind === "payment" || r.kind === "offset") && withVat && (r.invoice || r.estimated) && (
                    <span className="block text-doc-muted" data-testid="statement-invoice">
                      {r.invoice ? t("statementInvoice", { n: ltr(r.invoice) }) : t("statementAwaiting")}
                    </span>
                  )}
                  {/* his credit note moves no money: only the VAT under the paid column, and the invoice it lowers (piece 5ج-2) */}
                  {r.kind === "credit" && r.invoice && <span className="block text-doc-muted" data-testid="statement-credit">{t("creditOn", { invoice: ltr(r.invoice) })}</span>}
                  {r.kind === "payment" && r.received && <span className="block text-doc-muted" data-testid="statement-received">{t("statementReceived", { date: fmt.dayMonth(r.received) })}</span>}
                </td>
                <td className={`${cell} text-end font-latin`}>
                  {r.earned ? fmt.money(r.earned) : ""}
                  {r.kind === "work" && r.vat > 0 && <VatUnder vat={fmt.money(r.vat)} />}
                </td>
                <td className={`${cell} text-end font-latin`}>
                  {r.paid ? fmt.money(r.paid) : ""}
                  {r.kind === "payment" && r.vat > 0 && <VatUnder vat={fmt.money(r.vat)} estimated={r.estimated} />}
                  {/* named as the note's VAT, never read as less paid (Sara, 5ج-2) */}
                  {r.kind === "credit" && <VatUnder vat={`−\u00a0${fmt.money(-r.vat)}`} label="creditVatUnder" />}
                </td>
                {withBack && (
                  <td className={`${cell} text-end font-latin`}>
                    {(r.kind === "receipt" || r.kind === "receipt_void") && (
                      <span className={r.kind === "receipt_void" ? "text-doc-muted line-through" : undefined} data-testid={r.kind === "receipt" ? "statement-receipt" : "statement-receipt_void"}>{fmt.money(r.back)}</span>
                    )}
                  </td>
                )}
                {withTaken && (
                  <td className={`${cell} text-end font-latin`}>
                    {/* a cancelled one is struck in its own column (piece 4هـ-2) */}
                    {(r.kind === "backcharge" || r.kind === "backcharge_void") && (
                      <span className={r.kind === "backcharge_void" ? "text-doc-muted line-through" : undefined} data-testid={`statement-${r.kind}`}>{fmt.money(r.taken)}</span>
                    )}
                    {/* the offset's VAT with the deduction it came from, never under what he was paid (Sara) */}
                    {r.kind === "offset" && r.vat > 0 && <VatUnder vat={fmt.money(r.vat)} estimated={r.estimated} />}
                  </td>
                )}
                <td className={`${cell} text-end font-latin font-bold`}>{fmt.money(r.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* the formula names every column the balance runs on (Sara, 5ج-1 round 2: a receipt left it short) */}
      <p className="text-[12px] text-doc-muted" data-testid="statement-note">{t("statementNote", { back: withBack ? "yes" : "no", taken: withTaken ? "yes" : "no" })}</p>
      {rows.some((r) => r.estimated) && <p className="text-[12px] text-doc-muted" data-testid="statement-estimated">{t("estimatedNote")}</p>}
    </article>
    </Paper>
  );
}

/** the VAT within an amount, under it in its own column — work's under earned, a voucher's under paid (Sara, 2d) */
function VatUnder({ vat, estimated, label = "vatUnder" }: { vat: string; estimated?: boolean; label?: "vatUnder" | "creditVatUnder" }) {
  const t = useTranslations("subs");
  return (
    <span className="block whitespace-nowrap text-[12px] text-doc-muted" data-testid="statement-vat">
      {t(label, { vat })}
      {estimated && "*"}
    </span>
  );
}

function Total({ label, value, strong, note }: { label: string; value: string; strong?: boolean; note?: string }) {
  return (
    <div className="grid content-start gap-0.5">
      <span className="text-doc-muted">{label}</span>
      <span className={strong ? "font-latin text-[16px] font-extrabold" : "font-latin font-bold"}>{value}</span>
      {note && <span className="text-[12px] text-doc-muted">{note}</span>}
    </div>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(9rem,auto)_1fr] gap-3 border-b border-sand/70 py-2.5 last:border-0 print:py-1">
      <dt className="text-doc-muted">{label}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}
