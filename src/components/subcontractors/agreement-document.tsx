"use client";
import { useLocale, useTranslations } from "next-intl";
import { Paper } from "@/components/documents/paper";
import { useFormatter } from "@/components/formatter-provider";
import { useListSep } from "@/components/forms/form-kit";
import { ARTICLE, Corner, Header, type DocOrg } from "@/components/subcontractors/documents";
import { useSubDueWhen } from "@/components/subcontractors/sub-dues";
import type { AgreementTerms } from "@/lib/subcontractors/agreement";
import { m2Digits } from "@/lib/subcontractors/portal";
import { keepTime } from "@/lib/subcontractors/receipt";
import { cn, ltr } from "@/lib/utils";

/** the version the document prints: null = a draft from the live agreement (staff only) */
export type AgreementDocVersion = {
  version: number;
  status: "sent" | "signed" | "withdrawn";
  sent_at: string;
  signed_at: string | null;
  signed_name: string | null;
  /** his drawn signature (PNG data URL) */
  signature: string | null;
  /** his ID / iqama number when he had no unified number */
  id_number: string | null;
} | null;

/**
 * اتفاقية مقاولة من الباطن (piece 5ب, Abdulaziz's sheet ق4): built only from what the database froze into the
 * version he signs. The text is fixed; a project without a warranty never mentions it (Saleh's rule).
 */
export function SubAgreementDocument({ terms, version, logoUrl, natural = false }: {
  terms: AgreementTerms; version: AgreementDocVersion; logoUrl?: string | null;
  /** his phone (Sara, round 1): the text at its own size, one column — never a sheet scaled to 6 px he must sign */
  natural?: boolean;
}) {
  const t = useTranslations("subAgreement");
  const locale = useLocale();
  const { fmt } = useFormatter();
  const sep = useListSep();
  const when = useSubDueWhen();
  const org: DocOrg = { ...terms.org, logoUrl };
  const p = terms.project;
  const service = (locale === "en" ? p.service_name_en : p.service_name_ar) ?? p.service_name_ar ?? p.service_name_en ?? p.service;
  const place = [p.district, p.city].filter(Boolean).join(sep);
  const project = [p.client, p.title].filter(Boolean).join(" · ");
  const warranty = terms.warranty_months > 0;
  const inclusive = terms.price_includes_vat;
  const v = terms.value;
  // sections numbered as they stand: the warranty clause is left out without a warranty
  const sections = ["scope", "value", "pay", "time", "duties", ...(warranty ? ["warranty"] : []), "end", "law"] as const;
  const no = (s: (typeof sections)[number]) => sections.indexOf(s) + 1;
  const draft = version == null;
  const withdrawn = version?.status === "withdrawn";
  const signed = version?.status === "signed";

  const sheet = (
      <article className={cn(ARTICLE, "print:gap-3 print:leading-6", natural && "p-5 text-[15px] leading-7")} data-testid={natural ? "sub-agreement-text" : "sub-agreement"}>
        <Corner />
        <Header org={org} title={t("title")} number={terms.number} date={version?.sent_at} />
        {(draft || withdrawn) && (
          <p className={cn("rounded-2xl border-[3px] border-dashed px-5 py-3 text-center text-[18px] font-extrabold", withdrawn ? "border-danger text-danger" : "border-basalt text-basalt")} data-testid="agreement-doc-stamp">
            {draft ? t("draftStamp") : t("withdrawnStamp")}
          </p>
        )}
        <dl className="grid gap-1 rounded-2xl bg-gypsum px-5 py-4 text-[13px] print:py-2.5">
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-doc-muted">{t("project")}:</dt>
            <dd className="font-semibold">{[project, place].filter(Boolean).join(sep)}</dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-doc-muted">{t("contract")}:</dt>
            <dd className="font-latin font-semibold"><bdi dir="ltr" className="whitespace-nowrap">{p.contract}</bdi></dd>
          </div>
          {version && (
            <div className="flex flex-wrap gap-x-2 text-doc-muted">
              <dd>{t("version", { n: version.version })}</dd>
            </div>
          )}
        </dl>

        <section className={cn("grid gap-4", natural ? "grid-cols-1" : "grid-cols-2")} data-testid="agreement-parties">
          <Party title={t("partyFirst")}>
            <p className="font-bold">{org.legal_name ?? org.name}</p>
            {org.cr_number && <p>{t("cr", { n: ltr(org.cr_number) })}</p>}
            {org.vat_number && <p>{t("vat", { n: ltr(org.vat_number) })}</p>}
            {(org.address || org.city) && <p>{[org.address, org.city].filter(Boolean).join(sep)}</p>}
            {org.signatory_name && <p>{t("represented", { name: [org.signatory_name, org.signatory_title].filter(Boolean).join(sep) })}</p>}
          </Party>
          <Party title={t("partySecond")}>
            <p className="font-bold">{terms.sub.name} · <bdi dir="ltr" className="font-latin whitespace-nowrap">{terms.sub.number}</bdi></p>
            {terms.sub.cr_number ? <p>{t("cr", { n: ltr(terms.sub.cr_number) })}</p> : (version?.id_number ?? terms.sub.id_number) ? <p data-testid="agreement-id">{t("idNo", { n: ltr((version?.id_number ?? terms.sub.id_number)!) })}</p> : null}
            {terms.sub.vat_number && <p>{t("vat", { n: ltr(terms.sub.vat_number) })}</p>}
            {terms.sub.phone && <p>{t("phone", { n: ltr(terms.sub.phone) })}</p>}
          </Party>
        </section>

        <Clause title={t("s_scope", { n: no("scope") })}>
          <p>{t("scopeText", { scope: terms.scope })} {t("workKind", { service })}</p>
          <p data-testid="agreement-supplies">{t(terms.supplies === "sub" ? "supplies_sub" : "supplies_us")}</p>
        </Clause>

        <Clause title={t("s_value", { n: no("value") })}>
          <p data-testid="agreement-value">
            {terms.basis === "lump"
              ? t("lump", { amount: fmt.money(terms.rate) })
              : terms.quantity_m2 && v
                ? t("perM2", { rate: fmt.money(terms.rate), qty: fmt.number(terms.quantity_m2, m2Digits(terms.quantity_m2)), value: fmt.money(inclusive ? v.total : v.net) })
                : t("perM2NoQty", { rate: fmt.money(terms.rate) })}
          </p>
          <p data-testid="agreement-vat">
            {terms.registered
              ? inclusive
                ? v
                  ? t("vatIncluded", { rate: fmt.number(terms.vat_rate), net: fmt.money(v.net), vat: fmt.money(v.vat) })
                  : t("vatIncludedNoValue", { rate: fmt.number(terms.vat_rate) })
                : v
                  ? t("vatAdded", { rate: fmt.number(terms.vat_rate), vat: fmt.money(v.vat), total: fmt.money(v.total) })
                  : t("vatAddedNoValue", { rate: fmt.number(terms.vat_rate) })
              : t("vatNotRegistered", { inc: String(inclusive) })}
          </p>
          {terms.registered && <p>{t("vatInvoice")}</p>}
        </Clause>

        <Clause title={t("s_pay", { n: no("pay") })}>
          {terms.schedule === "stages" ? (
            <>
              <p>{t("payStages")}</p>
              {natural ? (
                // a phone (and a large font) reads one line per payment, never four columns side by side
                <ol className="grid gap-2" data-testid="agreement-dues">
                  {terms.dues.map((d) => (
                    <li key={d.seq} className="grid gap-0.5 rounded-xl border border-sand px-3 py-2">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-semibold">{t("dueSeq")} {d.seq} · {fmt.number(d.percent)}%</span>
                        <span className="whitespace-nowrap font-semibold tabular-nums">{fmt.money(d.amount)}</span>
                      </span>
                      <span className="text-doc-muted">{when({ event: d.event === "signing" ? "signing" : "stage", stage: d.stage })}</span>
                    </li>
                  ))}
                </ol>
              ) : (
              <table className="w-full border-collapse text-[13px]" data-testid="agreement-dues">
                <thead>
                  <tr className="border-b border-sand text-start text-doc-muted">
                    <th className="py-1.5 pe-[10px] text-start font-semibold">{t("dueSeq")}</th>
                    <th className="py-1.5 pe-[10px] text-start font-semibold">{t("duePercent")}</th>
                    <th className="py-1.5 pe-[10px] text-start font-semibold">{t("dueAmount")}</th>
                    <th className="py-1.5 pe-[10px] text-start font-semibold">{t("dueWhen")}</th>
                  </tr>
                </thead>
                <tbody>
                  {terms.dues.map((d) => (
                    <tr key={d.seq} className="border-b border-sand/70 last:border-0 print:break-inside-avoid">
                      <td className="py-1.5 pe-[10px] tabular-nums">{d.seq}</td>
                      <td className="py-1.5 pe-[10px] tabular-nums">{fmt.number(d.percent)}%</td>
                      <td className="py-1.5 pe-[10px] whitespace-nowrap tabular-nums">{fmt.money(d.amount)}</td>
                      <td className="py-1.5">{when({ event: d.event === "signing" ? "signing" : "stage", stage: d.stage })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              )}
              <p>{t("stageMoved")}</p>
            </>
          ) : (
            <p>
              {t("payWeekly", { day: String(terms.payday) })}
              {terms.schedule === "progress" && <> {t("payProgress")}</>}
            </p>
          )}
          <p>{t("payHow")}</p>
        </Clause>

        <Clause title={t("s_time", { n: no("time") })}>
          <p data-testid="agreement-dates">{t("timeText", { start: fmt.date(terms.starts_on), end: fmt.date(terms.ends_on) })}</p>
        </Clause>

        <Clause title={t("s_duties", { n: no("duties") })}>
          <ul className="list-disc ps-5">
            <li>{t("duty1")}</li>
            <li>{t("duty2")}</li>
            <li>{t("duty3")}</li>
          </ul>
        </Clause>

        {warranty && (
          <Clause title={t("s_warranty", { n: no("warranty") })}>
            <p data-testid="agreement-warranty">{t("warranty1", { months: terms.warranty_months })}</p>
            <p>{t("warranty2")}</p>
            <p>{t("warranty3")}</p>
          </Clause>
        )}

        <Clause title={t("s_end", { n: no("end") })}>
          <p>{t("end1")}</p>
          <p>{t("end2")}</p>
          {p.items && <p>{t("endItems")}</p>}
        </Clause>

        <Clause title={t("s_law", { n: no("law") })}>
          <p>{t("law")}</p>
        </Clause>

        {/* both signatures on one page, as the voucher's */}
        <footer className={cn("grid gap-6 border-t border-sand pt-5 print:break-inside-avoid print:pt-3", natural ? "grid-cols-1" : "grid-cols-2")} data-testid="agreement-signatures">
          <div className="flex flex-col gap-1">
            <p className="font-bold">{t("partyFirst")}</p>
            <p className="text-[13px]">{org.legal_name ?? org.name}</p>
            {org.signatory_name && <p className="text-[13px] text-doc-muted">{[org.signatory_name, org.signatory_title].filter(Boolean).join(sep)}</p>}
            {version && <p className="mt-auto pt-4 text-[12px] text-doc-muted">{t("issuedOn", { date: keepTime(fmt.dateTime(version.sent_at)) })}</p>}
          </div>
          <div className="flex flex-col gap-1">
            <p className="font-bold">{t("partySecond")}</p>
            {signed ? (
              <>
                <p className="text-[13px]" data-testid="agreement-signed-name">{version!.signed_name}</p>
                {version!.signature && (
                  // eslint-disable-next-line @next/next/no-img-element -- a data URL of his drawn signature
                  <img src={version!.signature} alt={t("signatureAlt")} className="h-20 w-auto max-w-full object-contain object-start" data-testid="agreement-signature" />
                )}
                {version!.signed_at && <p className="text-[12px] text-doc-muted">{t("signedOn", { date: keepTime(fmt.dateTime(version!.signed_at)) })}</p>}
              </>
            ) : (
              <>
                <p className="text-[13px]">{terms.sub.name}</p>
                {!withdrawn && !draft && <p className="text-[12px] text-doc-muted" data-testid="agreement-awaiting">{t("awaitingSign")}</p>}
                <div className="mt-auto pt-8"><p className="border-t border-dashed border-sand pt-1 text-[12px] text-doc-muted">{t("signatureLine")}</p></div>
              </>
            )}
          </div>
        </footer>
      </article>
  );
  return natural ? sheet : <Paper>{sheet}</Paper>;
}

function Party({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid content-start gap-0.5 rounded-2xl border border-sand px-4 py-3 text-[13px] leading-6">
      <p className="text-[12px] font-bold text-primary">{title}</p>
      {children}
    </div>
  );
}

function Clause({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-1.5 print:break-inside-avoid">
      <h2 className="text-[15px] font-extrabold">{title}</h2>
      {children}
    </section>
  );
}
