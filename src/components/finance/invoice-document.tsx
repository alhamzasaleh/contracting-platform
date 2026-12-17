"use client";
import { Paper } from "@/components/documents/paper";
import { formatIban } from "@/lib/validation/iban";
import { IbanQr } from "@/components/documents/iban-qr";
import { useLocale, useTranslations } from "next-intl";
import { isArabicOrdinal } from "@/lib/contracts";
import { BrandLogo } from "@/components/brand-logo";
import { useFormatter } from "@/components/formatter-provider";
import { invoiceLine, invoiceRemaining, type InvoiceDoc, type InvoicePayment } from "@/lib/invoices";
import { amountInWords } from "@/lib/tafqeet";
import { useListSep } from "@/components/forms/form-kit";
import { iso } from "@/lib/utils";

/** Invoice (فاتورة / فاتورة ضريبية) — print-grade and branded; "tax" only when issued with a VAT number. */
/** a Saudi unified number (7…, since 2023) is printed as such, an older CR as «س.ت» */
const unifiedNo = (n: string) => /^7\d{9}$/.test(n.trim());

export function InvoiceDocument({
  data,
  logoUrl,
  qr,
  credit,
  bank,
}: {
  data: InvoiceDoc;
  logoUrl?: string | null;
  qr?: string | null;
  credit?: { invoice: string };
  /** the company's account for transfers (shown while something is left to pay; never on a credit note) */
  bank?: { bank_name?: string | null; bank_account_name?: string | null; bank_iban?: string | null } | null;
}) {
  const sep = useListSep();
  const t = useTranslations("invoice");
  const locale = useLocale() as "ar" | "en";
  const { fmt } = useFormatter();
  const s = data.seller;
  const b = data.buyer;
  const seller = s.legal_name ?? s.name ?? "";
  const tax = data.kind === "tax";
  // ours to a subcontractor (4هـ-3): settled by deduction from his dues — no paid / remaining, no bank
  const offset = data.party === "subcontractor";
  return (
    <Paper>
      <article className="relative mx-auto grid min-w-0 max-w-[820px] gap-6 overflow-hidden rounded-3xl border border-border bg-white text-[14px] leading-7 text-basalt print:rounded-none print:border-0 print:px-0 print:pb-0 print:pt-10 p-10">
      <span aria-hidden className="absolute end-0 top-0 size-10 bg-clay [clip-path:polygon(0_0,100%_0,100%_100%)] rtl:[clip-path:polygon(0_0,100%_0,0_100%)] print:size-8" />
      <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-primary pb-4">
        <div className="grid justify-items-start gap-3" data-testid="doc-company">
          {logoUrl && <BrandLogo src={logoUrl} label={s.name ?? ""} className="text-basalt" fit="h-auto w-[190px] max-h-16" />}
          <div className="text-[12px] leading-6 text-doc-muted">
            <p className="text-[14px] font-extrabold text-basalt">{seller}</p>
            {s.cr_number && <p>{t(unifiedNo(s.cr_number) ? "unified" : "cr", { n: s.cr_number })}</p>}
            {s.vat_number && <p>{t("vat", { n: s.vat_number })}</p>}
            {(s.city || s.address) && <p>{[s.address, s.city].filter(Boolean).join(sep)}</p>}
          </div>
        </div>
        <div className="text-end">
          <p className="text-[26px] font-extrabold text-primary">{credit ? (tax ? t("creditTaxTitle") : t("creditTitle")) : tax ? t("taxTitle") : t("title")}</p>
          {tax && <p className="font-latin text-[12px] text-doc-muted">{credit ? "Tax Credit Note" : "Tax Invoice"}</p>}
          <p className="font-latin text-[13px]"><bdi dir="ltr" className="whitespace-nowrap">{data.number}</bdi></p>
          {qr && (
            // eslint-disable-next-line @next/next/no-img-element -- a small server-made data URL
            <img src={qr} alt={t("qrAlt")} width={96} height={96} className="ms-auto mt-2 size-24" />
          )}
        </div>
      </header>

      <section className="grid gap-4 grid-cols-2">
        <dl className="grid gap-1 rounded-2xl bg-gypsum p-4 text-[13px]">
          <dt className="font-bold">{t(offset ? "billToSub" : "billTo")}</dt>
          <dd className="font-semibold" dir="auto">{b.name}</dd>
          {b.vat_number && <dd className="text-doc-muted" data-testid="doc-buyer-vat">{t("vat", { n: b.vat_number })}</dd>}
          {b.cr_number && <dd className="text-doc-muted">{t(unifiedNo(b.cr_number) ? "unified" : "cr", { n: b.cr_number })}</dd>}
          {b.address && <dd className="text-doc-muted" dir="auto" data-testid="doc-buyer-address">{b.address}</dd>}
          {b.id_number && <dd className="text-doc-muted">{t("idNumber", { n: b.id_number })}</dd>}
          {b.phone && <dd className="text-doc-muted"><bdi dir="ltr" className="font-latin">{b.phone.startsWith("966") ? `0${b.phone.slice(3)}` : b.phone}</bdi></dd>}
          {(b.city || b.district) && <dd className="text-doc-muted">{[b.district, b.city].filter(Boolean).join(sep)}</dd>}
        </dl>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-2xl border border-sand p-4 text-[13px]">
          <dt className="text-doc-muted">{t("issueDate")}</dt><dd className="font-semibold">{fmt.date(data.issue_date)}</dd>
          {credit ? (
            <>
              <dt className="text-doc-muted">{t("againstInvoice")}</dt><dd className="font-semibold"><bdi dir="ltr" className="font-latin whitespace-nowrap">{credit.invoice}</bdi></dd>
            </>
          ) : offset ? null : (
            <>
              <dt className="text-doc-muted">{t("dueDate")}</dt><dd className="font-semibold">{fmt.date(data.due_date)}</dd>
            </>
          )}
          {/* his copy never says «العقد»: he'd read it as his own contract with us (Sara) — the project names it */}
          {!offset && <><dt className="text-doc-muted">{t(data.service === "items" ? "order" : "contract")}</dt><dd className="font-semibold"><bdi dir="ltr" className="font-latin whitespace-nowrap">{data.contract}</bdi></dd></>}
          {data.project && <><dt className="text-doc-muted">{t("project")}</dt><dd className="font-semibold" data-testid="doc-project">{data.project}</dd></>}
        </dl>
      </section>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-sand text-doc-muted">
              <th className="w-[45%] py-2 text-start font-semibold">{t("item")}</th>
              <th className="py-2 ps-[12px] text-end font-semibold">{tax ? t("amountBeforeVat") : t("amount")}</th>
              {tax && <th className="py-2 ps-[12px] text-end font-semibold">{t("vatCol", { p: fmt.number(data.vat_percent) })}</th>}
              <th className="py-2 ps-[12px] text-end font-semibold">{t("lineTotal")}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-sand/60">
              <td className="py-3"><ItemText data={data} /></td>
              <td className="py-3 ps-[12px] text-end whitespace-nowrap tabular-nums">{fmt.money(data.subtotal)}</td>
              {tax && <td className="py-3 ps-[12px] text-end whitespace-nowrap tabular-nums">{fmt.money(data.vat)}</td>}
              <td className="py-3 ps-[12px] text-end font-semibold whitespace-nowrap tabular-nums">{fmt.money(data.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <section className="grid gap-4 grid-cols-[1fr_auto]">
        <p className="self-end text-[13px] font-semibold">{amountInWords(data.total, locale)}</p>
        <dl className="grid min-w-[16rem] grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-[13px]">
          {tax && (
            <>
              <dt className="text-doc-muted">{t("subtotal")}</dt><dd className="text-end tabular-nums">{fmt.money(data.subtotal)}</dd>
              <dt className="text-doc-muted">{t("vatTotal", { p: fmt.number(data.vat_percent) })}</dt><dd className="text-end tabular-nums">{fmt.money(data.vat)}</dd>
            </>
          )}
          <dt className="border-t border-sand pt-1.5 font-bold">{t(credit || offset ? "totalPlain" : "total")}</dt><dd className="border-t border-sand pt-1.5 text-end text-[16px] font-extrabold tabular-nums">{fmt.money(data.total)}</dd>
          {!credit && !offset && (
            <>
              <dt className="text-doc-muted">{t("paid")}</dt><dd className="text-end tabular-nums">{fmt.money(data.paid)}</dd>
              {!!data.credited && (
                <>
                  <dt className="text-doc-muted">{t("credited")}</dt><dd className="text-end tabular-nums">{fmt.money(data.credited)}</dd>
                </>
              )}
              <dt className="font-bold">{t("remaining")}</dt><dd className="text-end font-bold tabular-nums">{fmt.money(invoiceRemaining(data))}</dd>
            </>
          )}
        </dl>
      </section>

      {!credit && offset && (
        <p className="rounded-xl border border-sand p-3 text-[13px]" data-testid="invoice-offset">
          <span className="font-bold text-basalt">{t("payMethod")}: </span>{t("offsetPay")}
        </p>
      )}

      {!credit && !offset && bank?.bank_name && bank.bank_account_name && bank.bank_iban && invoiceRemaining(data) > 0 && (
        <section className="flex items-center gap-4 rounded-xl border border-sand p-3 text-[13px]" data-testid="invoice-bank">
          <div className="flex-1">
            <p className="font-bold text-basalt">{t("bankTitle")}</p>
            <p className="mt-1">
              {bank.bank_name} · {bank.bank_account_name} ·{" "}
              <bdi dir="ltr" className="font-latin whitespace-nowrap font-semibold">
                {formatIban(bank.bank_iban)}
              </bdi>
            </p>
          </div>
          <IbanQr iban={bank.bank_iban} />
        </section>
      )}

      <footer className="border-t border-sand pt-4 text-[12px] text-doc-muted">
        {credit ? t(offset ? "noteCreditSub" : "noteCredit") : tax ? t(offset ? "noteTaxSub" : "noteTax") : t("noteSimple")}
      </footer>
    </article>
    </Paper>
  );
}

/** The invoice's line in the user's language: { title, sub, line } — the payment as the contract's schedule says it, else the description. */
export function useInvoiceLine(service?: string | null) {
  const english = useLocale() === "en";
  const t = useTranslations("invoice");
  const tc = useTranslations("contract");
  const ti = useTranslations("items");
  return (doc: { description: string; payment?: InvoicePayment | null }) =>
    doc.payment
      ? invoiceLine({ ...doc.payment, service: doc.payment.service ?? service, label: english && isArabicOrdinal(doc.payment.label) ? "" : doc.payment.label }, {
          payment: (n, count) => (count ? t("itemPayment", { n, count }) : t("itemPaymentNo", { n })),
          measurement: t("itemMeasurement"),
          eventName: (e) => tc(`event_${e}` as "event_signing"),
          eventDue: (e, svc) => (svc === "items" ? ti(`on_${e}` as "on_signing") : tc(`due_${e}` as "due_signing")),
          due: (when) => t("dueWhen", { when }),
          stageDue: (stage) => tc("due_stage", { stage: iso(stage) }),
        })
      : { title: doc.description, sub: null, line: doc.description };
}

function ItemText({ data }: { data: InvoiceDoc }) {
  const l = useInvoiceLine()(data);
  if (!l.sub) return <>{l.title}</>;
  return (
    <span className="grid">
      <span className="font-semibold">{l.title}</span>
      <span className="text-[12px] text-doc-muted">{l.sub}</span>
    </span>
  );
}
