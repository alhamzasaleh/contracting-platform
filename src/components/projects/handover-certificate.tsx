"use client";
import { Paper } from "@/components/documents/paper";
import { iso, ltr } from "@/lib/utils";
import { useUnitText } from "@/components/forms/form-kit";
import { useTranslations } from "next-intl";
import { BrandLogo } from "@/components/brand-logo";
import { useFormatter } from "@/components/formatter-provider";
import { useContractWork } from "@/components/contracts/contract-terms";
import type { QuoteService } from "@/lib/pricing";
import { stagePeriod } from "@/lib/execution";

export type CertificateData = {
  org: { name: string; legal_name: string | null; cr_number: string | null; logoUrl?: string | null };
  client: { name: string; id_number?: string | null };
  /** title = the project's name */
  contract: { number: string; service: QuoteService; warranty_months: number; title?: string | null; accepted_at?: string | null };
  /** sent_at: when the delivery was notified (a deemed receipt counts from it) */
  final: { confirmed_at: string; confirmed_name: string | null; signature?: string | null; sent_at?: string | null };
  /** «توريد فقط» (Dec 2026): a delivery & receipt record listing what was received, without prices */
  supply?: { items: { name: string; model: string | null; brand: string | null; unit: string; qty: number }[] } | null;
};

/** §3.12 final handover certificate — e-signed by the client on the client page. */
export function HandoverCertificate({ data }: { data: CertificateData }) {
  const t = useTranslations("projects");
  const td = useTranslations("doc");
  const tc = useTranslations("contract");
  const ti = useTranslations("items");
  const unitText = useUnitText();
  const supply = data.supply ?? null;
  // no name = taken as received when the period passed without remarks
  const deemed = !data.final.confirmed_name;
  const { fmt } = useFormatter();
  const work = useContractWork()([data.contract.service]);
  const end = new Date(data.final.confirmed_at);
  end.setMonth(end.getMonth() + data.contract.warranty_months);
  const org = data.org.legal_name ?? data.org.name;
  return (
    <Paper>
      <article className="mx-auto grid min-w-0 max-w-[820px] gap-5 rounded-3xl border border-border bg-white text-[14px] leading-7 text-basalt print:border-0 print:p-0 p-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-primary pb-4">
        <div className="grid justify-items-start gap-3" data-testid="doc-company">
          {data.org.logoUrl && <BrandLogo src={data.org.logoUrl} label={data.org.name} className="text-basalt" fit="h-auto w-[190px] max-h-16" />}
          <div>
            <p className="font-extrabold">{org}</p>
            {data.org.cr_number && <p className="text-[12px] text-doc-muted">{t("cr", { n: data.org.cr_number })}</p>}
          </div>
        </div>
        <p className="font-latin text-[13px]"><bdi dir="ltr" className="whitespace-nowrap">{data.contract.number}</bdi></p>
      </header>
      <p className="text-center text-[24px] font-extrabold text-primary">{t(supply ? "supplyCert" : "certTitle")}</p>
      {data.contract.title && <p className="text-center text-[16px] font-bold" data-testid="doc-project">{td("projectName", { name: iso(data.contract.title) })}</p>}
      {supply ? (
        <>
          {/* deemed received: the client acknowledged nothing — the record says what we did and when it was taken as received (Sara, round 2) */}
          <p data-testid="cert-supply">
            {deemed
              ? t("certBodySupplyDeemed", {
                  org,
                  number: ltr(data.contract.number),
                  client: data.client.name,
                  sent: fmt.date(data.final.sent_at ?? data.final.confirmed_at),
                })
              : t("certBodySupply", {
                  client: data.client.name,
                  id: data.client.id_number ? t("certId", { n: data.client.id_number }) : "",
                  number: ltr(data.contract.number),
                  org,
                  date: fmt.date(data.final.confirmed_at),
                })}
          </p>
          <table className="w-full border-collapse text-[13px]" data-testid="cert-items">
            <thead>
              <tr className="border-b border-sand text-start text-doc-muted">
                <th className="py-1.5 text-start font-semibold">#</th>
                <th className="py-1.5 text-start font-semibold">{t("certItem")}</th>
                <th className="py-1.5 text-end font-semibold">{t("certQty")}</th>
              </tr>
            </thead>
            <tbody>
              {supply.items.map((it, i) => (
                <tr key={i} className="border-b border-sand/60">
                  <td className="py-1.5 font-latin tabular-nums">{i + 1}</td>
                  <td className="py-1.5">
                    {it.name}
                    {(it.brand || it.model) && <span className="text-doc-muted"> · {[it.brand, it.model].filter(Boolean).join(" ")}</span>}
                  </td>
                  <td className="py-1.5 text-end whitespace-nowrap">
                    {it.unit === "lump" ? ti("lumpQty") : <><span className="font-latin tabular-nums">{fmt.number(it.qty)}</span> {unitText(it.unit)}</>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {deemed && <p data-testid="cert-deemed">{t("certDeemedSupply", { date: fmt.dateTime(data.final.confirmed_at), period: tc(`period_${stagePeriod(data.contract.accepted_at ?? null)}`) })}</p>}
        </>
      ) : <p>
        {t(data.contract.service === "items" ? "certBodyOrder" : "certBody", {
          client: data.client.name,
          id: data.client.id_number ? t("certId", { n: data.client.id_number }) : "",
          work,
          number: ltr(data.contract.number),
          org,
          date: fmt.date(data.final.confirmed_at),
        })}
      </p>}
      {data.contract.warranty_months > 0 && <p>{t(supply ? "certWarrantySupply" : data.contract.service === "items" ? "certWarrantyOrder" : "certWarranty", { n: data.contract.warranty_months, from: fmt.date(data.final.confirmed_at), to: fmt.date(end) })}</p>}
      {/* deemed received: nobody signed */}
      {!(supply && deemed) && <p className="text-[13px] text-doc-muted">{t("certNote")}</p>}
      <section className="grid gap-4 border-t border-sand pt-5 grid-cols-2">
        <div className="grid content-start gap-1">
          <p className="font-bold">{t("certFirst")}</p>
          <p className="text-[13px]">{org}</p>
        </div>
        <div className="grid content-start gap-1">
          <p className="font-bold">{t("certSecond")}</p>
          <p className="text-[13px]">{supply && deemed ? t("certDeemedShort", { date: fmt.dateTime(data.final.confirmed_at) }) : t("certSigned", { name: data.final.confirmed_name ?? data.client.name, date: fmt.dateTime(data.final.confirmed_at) })}</p>
          {data.final.signature && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.final.signature} alt={t("certSignature")} className="h-20 w-auto self-start" />
          )}
        </div>
      </section>
    </article>
    </Paper>
  );
}
