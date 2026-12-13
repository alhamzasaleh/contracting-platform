"use client";
import { Paper } from "@/components/documents/paper";
import { ltr } from "@/lib/utils";
import { useTranslations } from "next-intl";
import { BrandLogo } from "@/components/brand-logo";
import { useFormatter } from "@/components/formatter-provider";
import { useContractWork } from "@/components/contracts/contract-terms";
import type { QuoteService } from "@/lib/pricing";

export type CertificateData = {
  org: { name: string; legal_name: string | null; cr_number: string | null; logoUrl?: string | null };
  client: { name: string; id_number?: string | null };
  /** title = the project's name */
  contract: { number: string; service: QuoteService; warranty_months: number; title?: string | null };
  final: { confirmed_at: string; confirmed_name: string | null; signature?: string | null };
};

/** §3.12 final handover certificate — e-signed by the client on the client page. */
export function HandoverCertificate({ data }: { data: CertificateData }) {
  const t = useTranslations("projects");
  const td = useTranslations("doc");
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
      <p className="text-center text-[24px] font-extrabold text-primary">{t("certTitle")}</p>
      {data.contract.title && <p className="text-center text-[16px] font-bold" data-testid="doc-project">{td("projectName", { name: data.contract.title })}</p>}
      <p>
        {t(data.contract.service === "items" ? "certBodyOrder" : "certBody", {
          client: data.client.name,
          id: data.client.id_number ? t("certId", { n: data.client.id_number }) : "",
          work,
          number: ltr(data.contract.number),
          org,
          date: fmt.date(data.final.confirmed_at),
        })}
      </p>
      {data.contract.warranty_months > 0 && <p>{t(data.contract.service === "items" ? "certWarrantyOrder" : "certWarranty", { n: data.contract.warranty_months, from: fmt.date(data.final.confirmed_at), to: fmt.date(end) })}</p>}
      <p className="text-[13px] text-doc-muted">{t("certNote")}</p>
      <section className="grid gap-4 border-t border-sand pt-5 grid-cols-2">
        <div className="grid content-start gap-1">
          <p className="font-bold">{t("certFirst")}</p>
          <p className="text-[13px]">{org}</p>
        </div>
        <div className="grid content-start gap-1">
          <p className="font-bold">{t("certSecond")}</p>
          <p className="text-[13px]">{t("certSigned", { name: data.final.confirmed_name ?? data.client.name, date: fmt.dateTime(data.final.confirmed_at) })}</p>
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
