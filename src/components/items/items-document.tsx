"use client";
import { useLocale, useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import { useUnitText } from "@/components/forms/form-kit";
import { eventWord, orderMode, type ItemsClientView, type OrderEvent } from "@/lib/items";

/** the service's name in the reader's language; a supply-only quote says so after it («شبكات · توريد فقط») */
export function useItemsServiceName() {
  const locale = useLocale();
  const t = useTranslations("items");
  return (v: Pick<ItemsClientView, "serviceName" | "serviceNameEn"> & { order?: ItemsClientView["order"] }) => {
    const name = locale === "en" && v.serviceNameEn ? v.serviceNameEn : v.serviceName;
    return orderMode(v.order) === "supply" ? `${name} · ${t("mode_supply")}` : name;
  };
}

const ARABIC = /[\u0600-\u06FF]/;

/** when a payment of the order is due, in words */
export function useOrderDue(supply = false) {
  const t = useTranslations("items");
  return (e: OrderEvent) => t(`due_${eventWord(e, supply)}` as "due_signing");
}

/** The items with quantity and price, then the totals (quote, order, client page, print). */
export function ItemsBody({ view }: { view: ItemsClientView }) {
  const t = useTranslations("doc");
  const ti = useTranslations("items");
  const unitText = useUnitText();
  const { fmt } = useFormatter();
  const qty = (x: number) => fmt.number(x, Number.isInteger(x) ? 0 : 2);
  return (
    <>
      <div className="-mx-1 overflow-x-auto px-1 print:mx-0 print:overflow-visible print:px-0">
        <table className="w-full border-collapse text-[14px]" data-testid="items-table">
          <thead>
            <tr className="bg-primary text-primary-foreground">
              <th className="rounded-s-lg px-2 py-2 text-center font-bold">#</th>
              <th className="px-3 py-2 text-start font-bold">{t("item")}</th>
              <th className="px-3 py-2 text-end font-bold">{ti("qty")}</th>
              <th className="px-3 py-2 text-end font-bold">{ti("unitPrice")}</th>
              <th className="rounded-e-lg px-3 py-2 text-end font-bold">{t("amount")}</th>
            </tr>
          </thead>
          <tbody className="font-latin tabular-nums">
            {view.items.map((i, k) => (
              <tr key={k} className="border-b border-sand align-top">
                <td className="px-2 py-2.5 print:py-1.5 text-center text-doc-muted">{k + 1}</td>
                <td className="px-3 py-2.5 print:py-1.5 font-sans">
                  <p className="font-bold">{i.name}</p>
                  {(i.brand || i.model) && (
                    <p className="text-[12px] text-doc-muted">
                      {i.brand}
                      {i.brand && i.model ? " · " : ""}
                      {i.model && <bdi dir="ltr">{i.model}</bdi>}
                    </p>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 print:py-1.5 text-end">
                  {i.unit === "lump" ? ti("lumpQty") : `${qty(i.qty)} ${unitText(i.unit)}`}
                </td>
                <td className="px-3 py-2.5 print:py-1.5 text-end">{fmt.money(i.price)}</td>
                <td className="px-3 py-2.5 print:py-1.5 text-end">{fmt.money(i.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="ms-auto grid w-full max-w-xs gap-1.5 text-[14px]">
        <div className="flex justify-between">
          <dt>{t("subtotal")}</dt>
          <dd className="font-latin tabular-nums">{fmt.money(view.subtotal)}</dd>
        </div>
        {view.discount > 0 && (
          <div className="flex justify-between text-primary">
            <dt>{view.discountPercent ? t("discountPct", { n: view.discountPercent }) : t("discount")}</dt>
            <dd className="font-latin tabular-nums">− {fmt.money(view.discount)}</dd>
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
        {view.vatPercent === 0 && <p className="text-[11px] text-doc-muted">{t("noVat")}</p>}
      </dl>
    </>
  );
}

/**
 * The order's terms on the quote: supply + install, duration, payments (with amounts), warranty,
 * and that accepting the quote is the agreement (owner: no contract for items).
 */
export function ItemsTerms({ view, validUntil, notes, accepted }: { view: ItemsClientView; validUntil?: string | null; notes?: string | null; accepted?: boolean }) {
  const t = useTranslations("doc");
  const ti = useTranslations("items");
  const tc = useTranslations("contract");
  const english = useLocale() === "en";
  const o = view.order;
  const supply = orderMode(o) === "supply";
  const due = useOrderDue(supply);
  const { fmt } = useFormatter();
  // the amounts the payments will take (the last absorbs rounding, as the database does)
  const first = o.payments.map((p) => Math.round(view.total * p.percent) / 100);
  const amounts = first.map((a, i) => (i === first.length - 1 ? Math.round((view.total - first.slice(0, -1).reduce((s, x) => s + x, 0)) * 100) / 100 : a));
  return (
    <section className="grid gap-1.5 rounded-2xl bg-sand/35 p-4 text-[12px] leading-6 text-doc-muted print:gap-1 print:bg-sand/35 print:p-3 print:leading-5" data-testid="items-terms">
      <p className="font-bold">{t("terms")}</p>
      <p>• {ti(supply ? "termSupplyOnly" : "termSupplyInstall")}</p>
      <p>• {ti(supply ? "termDaysSupply" : "termDays", { n: o.days })}</p>
      <div>
        <p>• {ti("termPayments")}</p>
        <ul className="ms-5 grid list-disc gap-0.5">
          {o.payments.map((p, i) => (
            <li key={i}>
              {/* an Arabic name on the English page reads «Payment n»; the share is isolated (Sara, Dec 2026: «(%30)») */}
              <bdi>{english && ARABIC.test(p.label) ? tc("paymentN", { n: i + 1 }) : p.label}</bdi>{" "}
              (<bdi dir="ltr" className="font-latin">{fmt.number(p.percent, Number.isInteger(p.percent) ? 0 : 2)}%</bdi>) <span className="font-latin tabular-nums">{fmt.money(amounts[i])}</span> · {due(p.event)}
            </li>
          ))}
        </ul>
      </div>
      {/* the client agrees to the stage rule with the quote (there is no contract to state it) */}
      <p data-testid="items-term-handover">• {ti(supply ? "termHandoverSupply" : "termHandover", { period: tc("periodClause_work2") })}</p>
      {o.warrantyMonths > 0 && <p>• {supply ? ti("termWarrantySupply", { n: o.warrantyMonths }) : t("termWarranty", { n: o.warrantyMonths })}</p>}
      {validUntil && !accepted && <p>• {t("termValidity", { date: fmt.date(validUntil) })}</p>}
      <p>• {accepted ? ti(supply ? "termAcceptedSupply" : "termAccepted") : ti(supply ? "termAcceptanceSupply" : "termAcceptance")}</p>
      {notes && <p className="whitespace-pre-line">• {notes}</p>}
    </section>
  );
}
