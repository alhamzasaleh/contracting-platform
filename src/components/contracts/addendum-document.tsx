"use client";
import { useTranslations } from "next-intl";
import { formatIban } from "@/lib/validation/iban";
import { IbanQr } from "@/components/documents/iban-qr";
import { BrandLogo } from "@/components/brand-logo";
import { Paper } from "@/components/documents/paper";
import { useFormatter } from "@/components/formatter-provider";
import { ltr } from "@/lib/utils";

export type AddendumDoc = {
  org: {
    name: string;
    legal_name: string | null;
    cr_number: string | null;
    vat_number?: string | null;
    logoUrl?: string | null;
    /** the company's account for this addendum's own payment (Settings → Company) */
    bank_name?: string | null;
    bank_account_name?: string | null;
    bank_iban?: string | null;
  };
  client: { name: string };
  /** title = the project's name */
  contract: { number: string; title?: string | null };
  addendum: {
    number: string; title: string; description: string; amount: number; vat_percent: number; vat: number; total: number; extra_days: number;
    status: string; created_at: string | null; accepted_at: string | null; accepted_name: string | null; accepted_signature?: string | null;
  };
};

/** «ملحق أعمال إضافية» (§3.8) — print-ready, for staff (any status) and the client page (sent / accepted). */
export function AddendumDocument({ data }: { data: AddendumDoc }) {
  const t = useTranslations("addendumDoc");
  const { fmt } = useFormatter();
  const a = data.addendum;
  const org = data.org.legal_name ?? data.org.name;
  const draft = !["sent", "accepted"].includes(a.status);
  return (
    <Paper>
      <article className="relative mx-auto grid min-w-0 max-w-[820px] gap-5 overflow-hidden rounded-3xl border border-border bg-white p-10 text-[14px] leading-7 text-basalt print:border-0 print:p-0">
        {/* the brand's clay corner */}
        <span aria-hidden className="absolute end-0 top-0 size-10 bg-clay [clip-path:polygon(100%_0,0_0,100%_100%)] rtl:[clip-path:polygon(0_0,100%_0,0_100%)]" />
        <header className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-primary pb-4">
          <div className="grid justify-items-start gap-3" data-testid="doc-company">
            {data.org.logoUrl && <BrandLogo src={data.org.logoUrl} label={data.org.name} className="text-basalt" fit="h-auto w-[190px] max-h-16" />}
            <div className="text-[12px] leading-6 text-doc-muted">
              <p className="text-[14px] font-extrabold text-basalt">{org}</p>
              {data.org.cr_number && <p>{t("cr", { n: data.org.cr_number })}</p>}
              {data.org.vat_number && <p>{t("vatNo", { n: data.org.vat_number })}</p>}
            </div>
          </div>
          <p className="font-latin text-[13px]">
            <bdi dir="ltr" className="whitespace-nowrap">{a.number}</bdi>
          </p>
        </header>
        <p className="text-center text-[22px] font-extrabold text-primary">{t("title")}</p>
        {draft && <p className="rounded-xl bg-warning-soft px-4 py-2 text-center text-[13px] font-bold">{t("draft")}</p>}
        <dl className="grid grid-cols-3 gap-2 text-[13px]">
          <div>
            <dt className="text-doc-muted">{t("client")}</dt>
            <dd className="font-bold">{data.client.name}</dd>
          </div>
          <div>
            <dt className="text-doc-muted">{t("contract")}</dt>
            <dd className="font-bold">
              <bdi dir="ltr">{data.contract.number}</bdi>
            </dd>
          </div>
          {data.contract.title && (
            <div>
              <dt className="text-doc-muted">{t("project")}</dt>
              <dd className="font-bold" data-testid="doc-project">{data.contract.title}</dd>
            </div>
          )}
          <div>
            <dt className="text-doc-muted">{t("date")}</dt>
            <dd className="font-bold">{fmt.date(a.accepted_at ?? a.created_at ?? new Date().toISOString())}</dd>
          </div>
        </dl>
        <p>{t("intro", { org, client: data.client.name, contract: ltr(data.contract.number) })}</p>
        <section className="grid gap-1">
          <p className="font-bold">
            {t("works")}: {a.title}
          </p>
          <p className="whitespace-pre-line">{a.description}</p>
        </section>
        <table className="w-full border-collapse text-[13px]">
          <tbody>
            {a.vat > 0 && (
              <>
                <tr className="border-b border-sand">
                  <td className="py-2">{t("amount")}</td>
                  <td className="py-2 text-end font-latin tabular-nums">{fmt.money(a.amount)}</td>
                </tr>
                <tr className="border-b border-sand">
                  <td className="py-2">{t("vat", { p: fmt.number(a.vat_percent) })}</td>
                  <td className="py-2 text-end font-latin tabular-nums">{fmt.money(a.vat)}</td>
                </tr>
              </>
            )}
            <tr className="border-b-2 border-primary font-bold">
              <td className="py-2">{a.vat > 0 ? t("total") : t("value")}</td>
              <td className="py-2 text-end font-latin tabular-nums">{fmt.money(a.total)}</td>
            </tr>
          </tbody>
        </table>
        <ol className="grid list-decimal gap-1 ps-5">
          <li>{t("termDays", { n: a.extra_days })}</li>
          <li>{t("termPayment")}</li>
          {data.org.bank_name && data.org.bank_account_name && data.org.bank_iban && (
            <li>
              <span className="flex items-center gap-4">
                <span className="flex-1">{t("termBank", { bank: data.org.bank_name, holder: data.org.bank_account_name, iban: ltr(formatIban(data.org.bank_iban)) })}</span>
                <IbanQr iban={data.org.bank_iban} />
              </span>
            </li>
          )}
          <li>{t("termStart")}</li>
          <li>{t("termRest")}</li>
        </ol>
        <section className="grid gap-1 border-t border-sand pt-5 print:break-inside-avoid">
          <p className="font-bold">{t("clientSign")}</p>
          {a.status === "accepted" && a.accepted_at ? (
            <>
              <p className="text-[13px]">{t("acceptedBy", { name: a.accepted_name ?? data.client.name, date: fmt.dateTime(a.accepted_at) })}</p>
              {a.accepted_signature && (
                // eslint-disable-next-line @next/next/no-img-element -- the client's own PNG signature (data URL)
                <img src={a.accepted_signature} alt={t("clientSign")} className="h-20 w-auto self-start" />
              )}
            </>
          ) : (
            <p className="text-[13px] text-doc-muted">{t("notSigned")}</p>
          )}
        </section>
      </article>
    </Paper>
  );
}
