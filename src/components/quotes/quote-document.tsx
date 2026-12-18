"use client";
import { Paper } from "@/components/documents/paper";
import { useTranslations } from "next-intl";
import { BrandLogo } from "@/components/brand-logo";
import { useFormatter } from "@/components/formatter-provider";
import { STEPS } from "@/lib/pricing";
import type { ClientView } from "@/lib/quotes";
import { isItemsView, type ItemsClientView } from "@/lib/items";
import { ItemsBody, ItemsTerms, useItemsServiceName } from "@/components/items/items-document";
import { useListSep, useUnitText } from "@/components/forms/form-kit";
import { valueUnitKey } from "@/lib/contracts";

export type DocOrg = {
  name: string;
  legal_name: string | null;
  cr_number: string | null;
  vat_number: string | null;
  phone: string | null;
  city: string | null;
  logoUrl: string | null;
};

type QuoteDocProps = {
  org: DocOrg;
  number: string;
  version: number;
  date: string;
  validUntil: string | null;
  /** site_own: the project is at its survey's own site (shown as «موقع المشروع») */
  client: { name: string; phone: string | null; city: string | null; site_own?: boolean; site_city?: string | null; site_district?: string | null };
  view: ClientView | ItemsClientView;
  notes: string | null;
  warrantyMonths: number;
  /** the project's name (its survey's title, owner Dec 2026) */
  project?: string | null;
  /** when the client accepted the contract made from it: signed before the billing change → the old terms */
  agreedAt?: string | null;
};

/**
 * The quote as the client sees it (screen and print). Never titled "tax
 * invoice"; VAT appears only when the company is VAT-registered. An items
 * quote (cameras, network…) lists every item with its quantity and price.
 */
export function QuoteDocument(props: QuoteDocProps) {
  return isItemsView(props.view) ? <ItemsQuoteDocument {...props} view={props.view} /> : <AreaQuoteDocument {...props} view={props.view} />;
}

function ItemsQuoteDocument({ org, number, version, date, validUntil, client, view, notes, project }: QuoteDocProps & { view: ItemsClientView }) {
  const t = useTranslations("doc");
  const serviceName = useItemsServiceName();
  return (
    <Paper>
      <article className="min-w-0 quote-doc mx-auto grid max-w-[820px] gap-6 rounded-3xl border border-border bg-white text-[14px] text-basalt print:max-w-none print:gap-4 print:rounded-none print:border-0 print:p-0 p-10">
        <QuoteHead org={org} title={t("title")} number={number} sub={t("version", { n: version })} date={date} validUntil={validUntil} client={client} project={project} service={serviceName(view)} />
        <ItemsBody view={view} />
        <ItemsTerms view={view} validUntil={validUntil} notes={notes} />
      </article>
    </Paper>
  );
}
function AreaQuoteDocument({
  org,
  number,
  version,
  date,
  validUntil,
  client,
  view,
  notes,
  warrantyMonths,
  project,
  agreedAt,
}: {
  org: DocOrg;
  number: string;
  version: number;
  date: string;
  validUntil: string | null;
  /** site_own: the project is at its survey's own site (shown as «موقع المشروع») */
  client: { name: string; phone: string | null; city: string | null; site_own?: boolean; site_city?: string | null; site_district?: string | null };
  view: ClientView;
  notes: string | null;
  warrantyMonths: number;
  agreedAt?: string | null;
  /** the project's name (its survey's title, owner Dec 2026) */
  project?: string | null;
}) {
  const signedBefore = valueUnitKey(agreedAt) === "s_valueUnitActual";
  const unitText = useUnitText();
  const t = useTranslations("doc");
  const tp = useTranslations("pricing");
  const { fmt } = useFormatter();
  return (
    <Paper>
      <article className="min-w-0 quote-doc mx-auto grid max-w-[820px] gap-6 rounded-3xl border border-border bg-white text-[14px] text-basalt print:max-w-none print:rounded-none print:border-0 print:p-0 p-10">
      <QuoteHead
        org={org}
        title={t("title")}
        number={number}
        sub={t("version", { n: version })}
        date={date}
        validUntil={validUntil}
        client={client}
        project={project}
        service={tp(`kind_${view.service}`)}
        projectType={tp(`pt_${view.options.projectType ?? "full"}`)}
      />

      <div className="-mx-1 overflow-x-auto px-1 print:mx-0 print:overflow-visible print:px-0">
        <table className="w-full border-collapse text-[14px]">
          <thead>
            <tr className="bg-primary text-primary-foreground">
              <th className="rounded-s-lg px-3 py-2 text-start font-bold">
                {t("item")}
              </th>
              <th className="px-3 py-2 text-end font-bold">{t("area")}</th>
              <th className="px-3 py-2 text-end font-bold">{t("unitPrice")}</th>
              <th className="rounded-e-lg px-3 py-2 text-end font-bold">
                {t("amount")}
              </th>
            </tr>
          </thead>
          <tbody className="font-latin tabular-nums">
            {view.workTypes.map((w) => (
              <tr key={w.workType} className="border-b border-sand">
                <td className="px-3 py-2.5 font-sans font-bold">
                  {workItemLabel(t, view.service, w.workType)}
                </td>
                <td className="px-3 py-2.5 text-end">
                  {fmt.number(w.area, 2)} {unitText("m2")}
                </td>
                <td className="px-3 py-2.5 text-end">
                  {fmt.money(w.pricePerM2)}
                </td>
                <td className="px-3 py-2.5 text-end">{fmt.money(w.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="ms-auto grid w-full max-w-xs gap-1.5 text-[14px]">
        <div className="flex justify-between">
          <dt>{t("subtotal")}</dt>
          <dd className="font-latin tabular-nums">
            {fmt.money(view.subtotal)}
          </dd>
        </div>
        {view.discount > 0 && (
          <div className="flex justify-between text-primary">
            <dt>
              {view.discountPercent
                ? t("discountPct", { n: view.discountPercent })
                : t("discount")}
            </dt>
            <dd className="font-latin tabular-nums">
              − {fmt.money(view.discount)}
            </dd>
          </div>
        )}
        {view.vatPercent > 0 && (
          <div className="flex justify-between">
            <dt>{t("vatLine", { n: view.vatPercent })}</dt>
            <dd className="font-latin tabular-nums">{fmt.money(view.vat)}</dd>
          </div>
        )}
        <div className="flex justify-between border-t-2 border-basalt pt-2 text-[17px] font-extrabold">
          <dt>{t("total")}</dt>
          <dd className="font-latin tabular-nums">{fmt.money(view.total)}</dd>
        </div>
        {view.vatPercent === 0 && (
          <p className="text-[11px] text-doc-muted">{t("noVat")}</p>
        )}
      </dl>

      {/* Only what the price includes · what isn't included is not mentioned to the client (owner). */}
      <section>
        <div>
          <p className="mb-1.5 font-bold text-primary">{t("includes")}</p>
          <IncludedList view={view} />
        </div>
      </section>

      <section className="grid gap-1.5 rounded-2xl bg-sand/35 p-4 text-[12px] leading-6 text-doc-muted print:bg-sand/35">
        <p className="font-bold">{t("terms")}</p>
        {view.options.projectType === "labour" && (
          <p>• {t("termLabourOnly")}</p>
        )}
        {view.options.projectType === "supply" && (
          <p>• {t("termSupplyOnly")}</p>
        )}
        {view.method === "unit" && <p>• {t(signedBefore ? "termUnitActual" : "termUnit")}</p>}
        {view.estimated && <p>• {t(signedBefore ? "termEstimatedActual" : "termEstimated")}</p>}
        {warrantyMonths > 0 && <p>• {t("termWarranty", { n: warrantyMonths })}</p>}
        {validUntil && (
          <p>• {t("termValidity", { date: fmt.date(validUntil) })}</p>
        )}
        {notes && <p className="whitespace-pre-line">• {notes}</p>}
      </section>
    </article>
    </Paper>
  );
}

/** Professional item name per service, e.g. "دهانات الواجهات الخارجية". */
export function workItemLabel(t: ReturnType<typeof useTranslations<"doc">>, service: string, workType: string): string {
  const key = `item_${service}_${workType}`;
  return t.has(key as "title") ? t(key as "title") : workType;
}

/** What the price includes: each chosen step with brand and coats, features, labour. */
export function IncludedList({ view }: { view: ClientView }) {
  const sep = useListSep();
  const t = useTranslations("doc");
  const tp = useTranslations("pricing");
  const { fmt } = useFormatter();
  const steps = STEPS[view.service];
  const stepDef = (k: string) => steps.find((s) => s.key === k);
  const hatches = Object.entries(view.features.hatches ?? {}).filter(([, c]) => c > 0);
  const n = (x: number) => fmt.number(x, Number.isInteger(x) ? 0 : Number.isInteger(x * 10) ? 1 : 2);
  /** «لوح 12.5 مم · مقاوم للرطوبة» / «حديد 0.5 مم» — the material the client pays for */
  const specParts = (sp: NonNullable<ClientView["included"][number]["spec"]>) =>
    [
      sp.thicknessMm != null ? t("specThickness", { n: n(sp.thicknessMm) }) : null,
      sp.boardType ? t(`specBoard_${sp.boardType}`) : null,
      sp.gaugeMm != null ? t("specGauge", { n: n(sp.gaugeMm) }) : null,
      sp.widthMm != null ? t("specWidth", { n: n(sp.widthMm) }) : null,
    ].filter((x): x is string => !!x);
  return (
    <ul className="grid gap-x-6 gap-y-1 text-[13px] leading-6 grid-cols-2">
      {view.included.map((i) => {
        const def = stepDef(i.step);
        const coats = (def?.coats ?? [])
          .filter((k) => (i.coats[k.key] ?? 0) > 0)
          .map((k) => `${tp(`slot_${k.key}`)} ${tp("coats", { n: i.coats[k.key] })}`);
        return (
          <li key={i.step}>
            • {tp(`step_${i.step}`)}
            {i.brand && ` · ${i.brand}`}
            {i.spec && specParts(i.spec).length > 0 && <span> · {specParts(i.spec).join(sep)}</span>}
            {coats.length > 0 && <span className="text-doc-muted"> ({coats.join(sep)})</span>}
          </li>
        );
      })}
      {view.features.troughM > 0 && <li>• {t("featureTrough", { m: fmt.number(view.features.troughM, 1) })}</li>}
      {view.features.shadowM > 0 && <li>• {t("featureShadow", { m: fmt.number(view.features.shadowM, 1) })}</li>}
      {hatches.map(([size, c]) => (
        <li key={size}>• {t("featureHatch", { size: size.replace("x", "×"), n: c })}</li>
      ))}
      {view.options.projectType !== "supply" && <li>• {t("labour")}</li>}
    </ul>
  );
}

/** The document's head: company, title / number, the client and the project, date / validity / service. */
export function QuoteHead({
  org, title, number, sub, date, validUntil, client, project, service, projectType,
}: {
  org: DocOrg;
  title: string;
  number: string;
  /** under the number: «نسخة 2» / «من عرض السعر Q-…» */
  sub?: string | null;
  date: string;
  validUntil: string | null;
  client: { name: string; phone: string | null; city: string | null; site_own?: boolean; site_city?: string | null; site_district?: string | null };
  project?: string | null;
  service: string;
  projectType?: string | null;
}) {
  const t = useTranslations("doc");
  const { fmt } = useFormatter();
  const phone = client.phone ? (client.phone.startsWith("966") ? `0${client.phone.slice(3)}` : client.phone) : null;
  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-primary pb-5 print:pb-3">
        <div className="grid justify-items-start gap-3 print:gap-2" data-testid="doc-company">
          {org.logoUrl && <BrandLogo src={org.logoUrl} label={org.name} className="text-basalt" fit="h-auto w-[190px] max-h-16" />}
          <div>
            <p className="text-[18px] font-extrabold">
              {org.legal_name ?? org.name}
            </p>
            <p className="text-[12px] text-doc-muted">
              {[
                org.cr_number && t("cr", { n: org.cr_number }),
                org.vat_number && t("vat", { n: org.vat_number }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {(org.phone || org.city) && (
              <p className="font-latin text-[12px] text-doc-muted">
                {[org.city, org.phone].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>
        </div>
        <div className="text-end">
          <p className="text-[22px] font-extrabold text-primary">
            {title}
          </p>
          <p className="font-latin text-[13px]"><bdi dir="ltr" className="whitespace-nowrap">{number}</bdi></p>
          {sub && <p className="text-[12px] text-doc-muted">{sub}</p>}
        </div>
      </header>

      <section className="grid gap-4 grid-cols-2">
        <div>
          <p className="text-[12px] text-doc-muted">{t("to")}</p>
          <p className="text-[16px] font-bold">{client.name}</p>
          {project && <p className="text-[14px] font-bold" data-testid="doc-project">{t("projectName", { name: project })}</p>}
          <p className="text-[13px] text-doc-muted">
            {[client.city, phone].filter(Boolean).join(" · ")}
          </p>
          {client.site_own && (client.site_city || client.site_district) && (
            <p className="text-[13px]">{t("projectSite", { place: [client.site_city, client.site_district].filter(Boolean).join(" · ") })}</p>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] justify-self-end">
          <dt className="text-doc-muted">{t("date")}</dt>
          <dd className="font-latin">{fmt.date(date)}</dd>
          {validUntil && (
            <>
              <dt className="text-doc-muted">{t("validUntil")}</dt>
              <dd className="font-latin">{fmt.date(validUntil)}</dd>
            </>
          )}
          <dt className="text-doc-muted">{t("service")}</dt>
          <dd>{service}</dd>
          {projectType && (
            <>
              <dt className="text-doc-muted">{t("projectType")}</dt>
              <dd>{projectType}</dd>
            </>
          )}
        </dl>
      </section>

    </>
  );
}
