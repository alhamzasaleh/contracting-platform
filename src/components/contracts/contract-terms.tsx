"use client";
import { Paper } from "@/components/documents/paper";
import { iso, ltr } from "@/lib/utils";
import { useLocale, useTranslations } from "next-intl";
import { formatIban } from "@/lib/validation/iban";
import { IbanQr } from "@/components/documents/iban-qr";
import { useFormatter } from "@/components/formatter-provider";
import { IncludedList, QuoteHead, workItemLabel } from "@/components/quotes/quote-document";
import { ItemsBody, ItemsTerms, useItemsServiceName } from "@/components/items/items-document";
import { eventWord, isItemsView, orderMode, type ItemsClientView } from "@/lib/items";
import type { QuoteService } from "@/lib/pricing";
import type { ClientView } from "@/lib/quotes";
import { hasWarranty, isArabicOrdinal, paymentDue, valueUnitKey } from "@/lib/contracts";
import { stagePeriod } from "@/lib/execution";
import { fillPlaceholders, usesWarranty, type ClauseKey, type ContractTermsConfig } from "@/lib/contracts/terms";
import { useListSep, useUnitText } from "@/components/forms/form-kit";

export type ContractTermsData = {
  number: string;
  /** contract date (created) */
  date: string;
  service: QuoteService;
  project_type: "full" | "labour" | "supply";
  start_date: string;
  duration_days: number;
  warranty_months: number;
  total: number;
  notes: string | null;
  method: "unit" | "lump";
  quoteNumber: string;
  view: ClientView | null;
  payments: { seq: number; label: string; percent: number; amount: number; due_event?: string | null; status?: string; kind?: "schedule" | "measurement"; adjust?: number }[];
  accepted?: { at: string; name: string } | null;
};

export type ContractOrg = {
  name: string;
  legal_name: string | null;
  cr_number: string | null;
  vat_number: string | null;
  phone: string | null;
  city: string | null;
  address?: string | null;
  signatory_name?: string | null;
  signatory_title?: string | null;
  /** the company's account for transfers (Settings → Company); named in the payments clause when all three are set */
  bank_name?: string | null;
  bank_account_name?: string | null;
  bank_iban?: string | null;
};

export type ContractClient = {
  name: string;
  phone: string | null;
  city: string | null;
  district?: string | null;
  id_number?: string | null;
  /** where the project is when not at the client's address (its survey's own site; set by the DB) */
  site_own?: boolean;
  site_city?: string | null;
  site_district?: string | null;
};

const localPhone = (p: string | null) => (p ? (p.startsWith("966") ? `0${p.slice(3)}` : p) : null);

/** When a payment falls due, in the contract's words (event → «عند استلام مرحلة …»; «أخرى» → its own wording). */
export function usePaymentDue(service?: string | null, supplyOnly = false) {
  const t = useTranslations("contract");
  const ti = useTranslations("items");
  const english = useLocale() === "en";
  // an items order has no contract: its first payment falls due on accepting the quote
  return (p: { label: string; due_event?: string | null; service?: string | null; seq?: number | null; supply?: boolean }) => {
    const items = (p.service ?? service) === "items";
    // a supply-only order's last payment falls due on receipt («عند الاستلام»)
    const supply = items && (p.supply ?? supplyOnly);
    const d = paymentDue(p, (e) => t(`event_${e}` as "event_signing"), (stage) => t("due_stage", { stage: iso(stage) }));
    const dueText = d.event ? (items ? ti(`on_${eventWord(d.event, supply)}` as "on_signing") : t(`due_${d.event}`)) : d.text;
    // one line for lists and messages: «الأولى · عند …»; a stage payment (no name of its own) reads «الدفعة n · عند استلام مرحلة …»
    // an Arabic ordinal name on an English page reads «Payment n» (it only repeated the number)
    const own = english && isArabicOrdinal(d.name) ? (p.seq ? t("paymentN", { n: p.seq }) : null) : d.name;
    const named = own ?? (p.due_event === "stage" && p.seq ? t("paymentN", { n: p.seq }) : null);
    // `name` too: the contract's payments table writes «1. الأولى» from it (never an Arabic ordinal on an English page)
    return { ...d, name: english && isArabicOrdinal(d.name) ? null : d.name, dueText, line: (named && dueText ? `${named} · ${dueText}` : (dueText ?? p.label)) as string };
  };
}

/** One contract title for one or several services (owner: «عقد أعمال دهانات خارجية» / «عقد أعمال تشطيبات»). */
export function useContractWork() {
  const t = useTranslations("contract");
  return (services: QuoteService[]) => (services.length === 1 ? t(`work_${services[0]}`) : t("work_finishing"));
}

/**
 * The contract (app, client page, print): parties, preamble, numbered clauses
 * with the scope of works, specifications, value, payments and legal terms.
 */
type ContractTermsProps = { data: ContractTermsData; org: ContractOrg; client: ContractClient; terms?: ContractTermsConfig | null; /** the project's name (the quote's / survey's title) */ project?: string | null };

/**
 * The contract — or, for an items service, the order: no contract text (owner, Dec 2026); the
 * quote the client accepted, with its items, terms and his acceptance.
 */
export function ContractTerms(props: ContractTermsProps) {
  const v = props.data.view as unknown;
  return props.data.service === "items" && isItemsView(v) ? <OrderDocument {...props} view={v} /> : <AreaContractTerms {...props} />;
}

function OrderDocument({ data, org, client, project, view }: ContractTermsProps & { view: ItemsClientView }) {
  const ti = useTranslations("items");
  const t = useTranslations("contract");
  const { fmt } = useFormatter();
  const serviceName = useItemsServiceName();
  const end = new Date(`${data.start_date}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + data.duration_days);
  return (
    <Paper>
      <article className="min-w-0 quote-doc mx-auto grid max-w-[820px] gap-6 rounded-3xl border border-border bg-white text-[14px] text-basalt print:max-w-none print:rounded-none print:border-0 print:p-0 p-10" data-testid="order-document">
        <QuoteHead
          org={{ ...org, logoUrl: null }}
          title={ti(orderMode(view.order) === "supply" ? "orderTitleSupply" : "orderTitle")}
          number={data.number}
          sub={ti("orderFrom", { quote: data.quoteNumber })}
          date={data.accepted?.at ?? data.date}
          validUntil={null}
          client={client}
          project={project}
          service={serviceName(view)}
        />
        <dl className="grid grid-cols-3 gap-3 rounded-2xl border border-sand p-3 text-[13px]">
          <div><dt className="text-doc-muted">{ti("orderStart")}</dt><dd className="font-latin">{fmt.date(data.start_date)}</dd></div>
          <div><dt className="text-doc-muted">{ti(orderMode(view.order) === "supply" ? "orderEndSupply" : "orderEnd")}</dt><dd className="font-latin">{fmt.date(end.toISOString().slice(0, 10))}</dd></div>
          {hasWarranty(data.warranty_months) && <div><dt className="text-doc-muted">{ti("orderWarranty")}</dt><dd>{ti("months", { n: data.warranty_months })}</dd></div>}
        </dl>
        <ItemsBody view={view} />
        <ItemsTerms view={view} accepted notes={null} />
        {/* where to pay — as in the contract's payments clause (never on the quote itself) */}
        {org.bank_name && org.bank_account_name && org.bank_iban && (
          <div className="flex items-center gap-4 text-[13px]" data-testid="order-bank">
            <p className="flex-1">{t("s_paymentsBank", { bank: org.bank_name, holder: org.bank_account_name, iban: ltr(formatIban(org.bank_iban)) })}</p>
            <IbanQr iban={org.bank_iban} />
          </div>
        )}
        {data.accepted && (
          <p className="rounded-2xl bg-primary/10 px-3 py-2 text-[13px] text-primary" data-testid="order-accepted">
            {ti("orderAcceptedBy", { name: data.accepted.name, date: fmt.dateTime(data.accepted.at) })}
          </p>
        )}
      </article>
    </Paper>
  );
}

function AreaContractTerms({ data, org, client, terms, project }: ContractTermsProps) {
  const unitText = useUnitText();
  const sep = useListSep();
  const t = useTranslations("contract");
  const td = useTranslations("doc");
  const dueOf = usePaymentDue(data.service);
  const { fmt } = useFormatter();
  const work = useContractWork()([data.service]);
  const end = new Date(`${data.start_date}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + data.duration_days);
  const pt = data.project_type;
  const v = data.view;
  const warranty = hasWarranty(data.warranty_months);
  // the project's place: its survey's own site, else the client's address
  // (a survey site without names: no place line — never the client's house by mistake)
  const ownSite = client.site_own ?? !!(client.site_city || client.site_district);
  const location = (ownSite ? [client.site_city, client.site_district] : [client.city, client.district]).filter(Boolean).join(" · ");

  // numbered clauses, built in order so the numbering always matches; the owner's
  // edits (hide / rename / replace text / extra clauses) come from `terms`
  const clauses: { title: string; body: React.ReactNode }[] = [];
  const overrides = terms?.overrides ?? {};
  // the period to remark on a stage: two working days, or the 3 days of contracts accepted before (owner, Nov 2026)
  const period = t(`periodClause_${stagePeriod(data.accepted?.at)}`);
  const values = {
    client: client.name, contract: data.number, quote: data.quoteNumber, total: fmt.money(data.total), start: fmt.date(data.start_date),
    end: fmt.date(end.toISOString()), days: String(data.duration_days), warranty: String(data.warranty_months), city: org.city ?? "",
    period,
  };
  const custom = (after: ClauseKey) =>
    (terms?.custom ?? []).filter((c) => c.after === after && (warranty || !(usesWarranty(c.body) || usesWarranty(c.title)))).forEach((c) => clauses.push({ title: c.title, body: <p className="whitespace-pre-line">{fillPlaceholders(c.body, values)}</p> }));
  const add = (key: ClauseKey, title: string, body: React.ReactNode, table?: React.ReactNode) => {
    const o = overrides[key];
    if (!o?.hidden) {
      clauses.push({
        title: o?.title?.trim() || title,
        // an own text naming the warranty period falls back to the standard text when there is none
        body: o?.body?.trim() && (warranty || !usesWarranty(o.body)) ? (
          <>
            <p className="whitespace-pre-line">{fillPlaceholders(o.body, values)}</p>
            {table}
          </>
        ) : (
          <>
            {body}
            {table}
          </>
        ),
      });
    }
    custom(key);
  };

  add("annex", t("s_annex"), <p>{t("s_annexBody", { quote: ltr(data.quoteNumber) })}</p>);
  if (v) {
    add(
      "scope",
      t("s_scope"),
      <p>{t(`s_scope_${pt}`)}</p>,
      <div className="-mx-1 overflow-x-auto px-1 print:mx-0 print:overflow-visible print:px-0">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="bg-sand/35">
              <th className="rounded-s-lg px-3 py-2 text-start">{t("item")}</th>
              <th className="px-3 py-2 text-end">{t("qty")}</th>
              <th className="px-3 py-2 text-end">{t("unitPrice")}</th>
              <th className="rounded-e-lg px-3 py-2 text-end">{t("amount")}</th>
            </tr>
          </thead>
          <tbody className="font-latin tabular-nums">
            {v.workTypes
              .filter((w) => w.area > 0)
              .map((w) => (
                <tr key={w.workType} className="border-b border-sand">
                  <td className="px-3 py-2 font-sans font-bold">{workItemLabel(td, v.service, w.workType)}</td>
                  <td className="px-3 py-2 text-end">{fmt.number(w.area, 2)} {unitText("m2")}</td>
                  <td className="px-3 py-2 text-end">{fmt.money(w.pricePerM2)}</td>
                  <td className="px-3 py-2 text-end">{fmt.money(w.total)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>,
    );
    add("specs", t("s_specs"), <p>{t("s_specsBody")}</p>, <IncludedList view={v} />);
  }
  add(
    "value",
    t("s_value"),
    <>
      <p>{(v?.vatPercent ?? 0) > 0 ? t("s_valueVat", { total: fmt.money(data.total) }) : t("s_valueNoVat", { total: fmt.money(data.total) })}</p>
      <p>{data.method === "unit" ? t(valueUnitKey(data.accepted?.at)) : t("s_valueLump")}</p>
    </>,
  );
  add(
    "payments",
    t("s_payments"),
    <>
      <p>{t("s_paymentsBody")}</p>
      <p className="order-last">{t("s_paymentsLate")}</p>
    </>,
    <>
    <div className="-mx-1 overflow-x-auto px-1 print:mx-0 print:overflow-visible print:px-0">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="bg-sand/35">
            <th className="rounded-s-lg px-3 py-2 text-start">{t("payment")}</th>
            <th className="px-3 py-2 text-start">{t("dueWhen")}</th>
            <th className="px-3 py-2 text-end">{t("percent")}</th>
            <th className="rounded-e-lg px-3 py-2 text-end">{t("amount")}</th>
          </tr>
        </thead>
        <tbody className="font-latin tabular-nums">
          {/* the agreed schedule: a quantity settlement isn't part of the contract text, and a payment shows its agreed amount */}
          {data.payments.filter((p) => p.kind !== "measurement").map((p) => {
            // when it falls due, never just «الأولى» (owner, Nov 2026)
            const due = dueOf(p);
            return (
            <tr key={p.seq} className="border-b border-sand align-top">
              <td className="px-3 py-2 font-sans">{due.name ? `${p.seq}. ${due.name}` : t("paymentN", { n: p.seq })}</td>
              <td className="px-3 py-2 font-sans font-bold">{due.dueText}</td>
              <td className="px-3 py-2 text-end">{fmt.number(p.percent, p.percent % 1 ? 2 : 0)}%</td>
              <td className="px-3 py-2 text-end">{fmt.money(Math.round((p.amount - (p.adjust ?? 0)) * 100) / 100)}</td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    {/* kept with the table, not the clause text: an owner's rewrite of the clause never drops the account */}
    {org.bank_name && org.bank_account_name && org.bank_iban && (
      <div className="mt-3 flex items-center gap-4">
        <p className="flex-1">{t("s_paymentsBank", { bank: org.bank_name, holder: org.bank_account_name, iban: ltr(formatIban(org.bank_iban)) })}</p>
        <IbanQr iban={org.bank_iban} />
      </div>
    )}
    </>,
  );
  add(
    "duration",
    t("s_duration"),
    <>
      <p>{t("s_durationBody", { days: data.duration_days, start: fmt.date(data.start_date), end: fmt.date(end.toISOString()) })}</p>
      {pt === "labour" && <p>{t("s_durationLabour")}</p>}
    </>,
  );
  add(
    "first",
    t("s_first"),
    <ul className="grid list-disc gap-0.5 ps-5">
      {pt !== "supply" && <li>{t("o1_execute")}</li>}
      {pt !== "labour" && <li>{t("o1_supply")}</li>}
      {pt !== "supply" && <li>{t("o1_safety")}</li>}
      {pt !== "supply" && <li>{t("o1_clean")}</li>}
      {pt !== "supply" && warranty && <li>{t("o1_warranty")}</li>}
    </ul>,
  );
  add(
    "second",
    t("s_second"),
    <ul className="grid list-disc gap-0.5 ps-5">
      {pt !== "supply" && <li>{t("o2_site")}</li>}
      {pt !== "supply" && <li>{t("o2_utilities")}</li>}
      <li>{t("o2_approve")}</li>
      {pt === "labour" && <li>{t("o2_materials")}</li>}
      <li>{t("o2_pay")}</li>
    </ul>,
  );
  add("handover", t("s_handover"), <p>{t("s_handoverBody", { period })}</p>);
  add("additional", t("s_additional"), <p>{t("s_additionalBody")}</p>);
  // no warranty (0 months): the clause isn't there at all — the owner's own clauses placed after it stay
  if (pt !== "supply" && warranty) add("warranty", t("s_warranty"), <p>{t("s_warrantyBody", { n: data.warranty_months })}</p>);
  else custom("warranty");
  add("termination", t("s_termination"), <p>{t("s_terminationBody")}</p>);
  add("force", t("s_force"), <p>{t("s_forceBody")}</p>);
  add("notices", t("s_notices"), <p>{t("s_noticesBody")}</p>);
  add("law", t("s_law"), <p>{org.city ? t("s_lawBody", { city: org.city }) : t("s_lawBodyNoCity")}</p>);
  if (data.notes) add("extra", t("s_extra"), <p className="whitespace-pre-line">{data.notes}</p>);
  else custom("extra");
  add("signing", t("s_signing"), <p>{t("s_signingBody")}</p>);

  const orgName = org.legal_name ?? org.name;
  return (
    <Paper>
      <article className="mx-auto grid min-w-0 max-w-[820px] gap-5 rounded-3xl border border-border bg-white text-[14px] leading-7 text-basalt print:border-0 print:p-0 p-10">
      <header className="flex items-start justify-between gap-4 border-b-2 border-primary pb-4">
        <p className="text-[22px] font-extrabold text-primary">{t("docTitle", { work })}</p>
        <div className="text-end">
          <p className="font-latin text-[13px]"><bdi dir="ltr" className="whitespace-nowrap">{data.number}</bdi></p>
          <p className="font-latin text-[12px] text-doc-muted">{fmt.date(data.date)}</p>
        </div>
      </header>

      <p>{t("intro", { date: fmt.date(data.date) })}</p>

      <section className="grid gap-3 grid-cols-2">
        <Party title={t("firstParty")} name={orgName}>
          {org.cr_number && <li>{t("p_cr", { n: org.cr_number })}</li>}
          {org.vat_number && <li>{t("p_vat", { n: org.vat_number })}</li>}
          {(org.address || org.city) && <li>{t("p_address", { a: [org.address, org.city].filter(Boolean).join(sep) })}</li>}
          {org.phone && <li>{t("p_phone", { p: localPhone(org.phone)! })}</li>}
          {org.signatory_name && (
            <li>{org.signatory_title ? t("p_rep", { name: org.signatory_name, title: org.signatory_title }) : t("p_repNoTitle", { name: org.signatory_name })}</li>
          )}
        </Party>
        <Party title={t("secondParty")} name={client.name}>
          <li>{client.id_number ? t("p_id", { n: client.id_number }) : t("p_idMissing")}</li>
          {client.phone && <li>{t("p_phone", { p: localPhone(client.phone)! })}</li>}
          {project && <li data-testid="contract-project">{t("p_project", { name: project })}</li>}
          {location && <li>{t("p_location", { loc: location })}</li>}
        </Party>
      </section>

      <section className="grid gap-1">
        <p className="font-bold">{t("preambleTitle")}</p>
        <p>{t("preamble", { work })}</p>
      </section>

      <ol className="grid gap-4">
        {clauses.map((c, i) => (
          <li key={i} className="grid gap-1.5">
            <p className="font-bold text-primary">
              {t("clauseN", { n: i + 1 })}: {c.title}
            </p>
            <div className="grid gap-1.5 text-[13.5px]">{c.body}</div>
          </li>
        ))}
      </ol>

      <section className="grid gap-4 border-t border-sand pt-5 grid-cols-2">
        <div className="grid gap-1">
          <p className="font-bold">{t("firstParty")}</p>
          <p className="text-[13px]">{orgName}</p>
          {org.signatory_name && <p className="text-[13px]">{t("sigName", { name: org.signatory_name })}</p>}
        </div>
        <div className="grid gap-1">
          <p className="font-bold">{t("secondParty")}</p>
          {data.accepted ? (
            <p className="rounded-2xl bg-primary/10 px-3 py-2 text-[13px] text-primary">{t("acceptedBy", { name: data.accepted.name, date: fmt.dateTime(data.accepted.at) })}</p>
          ) : (
            <p className="text-[13px] text-doc-muted">{t("sigAwaiting")}</p>
          )}
        </div>
      </section>
    </article>
    </Paper>
  );
}

function Party({ title, name, children }: { title: string; name: string; children: React.ReactNode }) {
  return (
    <div className="grid content-start gap-1 rounded-2xl bg-sand/35 p-4">
      <p className="text-[12px] font-bold text-primary">{title}</p>
      <p className="text-[15px] font-extrabold">{name}</p>
      <ul className="grid gap-0.5 text-[13px] text-doc-muted">{children}</ul>
    </div>
  );
}
