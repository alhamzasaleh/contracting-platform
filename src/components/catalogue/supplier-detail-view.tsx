"use client";
import { useSpecText } from "./material-detail-view";
import { ArrowRight, History, Plus, Star, Trash2 } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog, NumberInput, bool, str, useActionRunner, useUnitText } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions";
import type { SupplierPageData } from "@/lib/data/supplier-prices";
import { displayPhone } from "@/components/clients/clients-view";
import { SourceText } from "./material-detail-view";
import { SwitchField } from "./services-view";
import { SupplierQuoteImport, type QuoteRead } from "./supplier-quote-import";
import { WhatsAppButton } from "@/components/whatsapp-button";

type Act = (i: Record<string, unknown>) => Promise<ActionResult>;

/** /catalogue/suppliers/<SU-…>: what he sells now and at what price, his price history, and adding / updating a price. */
export function SupplierDetailView({
  data,
  actions,
  base = "",
  quoteSample,
}: {
  data: SupplierPageData;
  actions?: {
    addPrice?: Act;
    setPreferred?: Act;
    readQuote?: (fd: FormData) => Promise<ActionResult<QuoteRead>>;
    applyQuote?: (i: Record<string, unknown>) => Promise<ActionResult<{ count: number }>>;
    deleteAlias?: Act;
  };
  base?: string;
  /** design preview only: the quote "read" without the AI */
  quoteSample?: QuoteRead;
}) {
  const t = useTranslations("catalogue");
  const tc = useTranslations("common");
  const { fmt } = useFormatter();
  const unitText = useUnitText();
  const { run, pending, fieldText } = useActionRunner();
  const { supplier: s } = data;
  const [adding, setAdding] = React.useState<string | "pick" | null>(null);
  const [historyOf, setHistoryOf] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const qn = (x: number) => fmt.number(x, Number.isInteger(x) ? 0 : 2);
  const specText = useSpecText();
  // an option of the material (0.4 / 0.5 mm…) is named, so the supplier is asked for the right one
  const packText = (k: { line: string; brand: string | null; size: number; unit: string; label: string | null; trade_name?: string | null; option?: { gauge_mm: number | null; width_mm: number | null; thickness_mm: number | null } | null }) =>
    [`${k.line} · ${k.brand ?? t("genericBrand")}${k.trade_name ? ` «${k.trade_name}»` : ""}`, ...(k.option ? specText(k.option) : []), k.label ?? `${qn(k.size)} ${unitText(k.unit)}`].join(" · ");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

  function dialog() {
    if (!adding) return null;
    const fixed = adding !== "pick" ? data.packs.find((k) => k.pack_id === adding) : undefined;
    return (
      <FormDialog
        open
        onOpenChange={(v) => !v && (setAdding(null), setErrors({}))}
        title={fixed ? t("updateSupplierPrice") : t("addSupplierPrice")}
        description={fixed ? packText(fixed) : s.name}
        pending={pending}
        onSubmit={(fd) =>
          run(
            actions?.addPrice &&
              (() =>
                actions.addPrice!({
                  pack_id: fixed?.pack_id ?? str(fd, "pack_id"),
                  supplier_id: s.id,
                  price: str(fd, "price"),
                  vat_included: bool(fd, "vat_included"),
                  effective_from: str(fd, "effective_from") || undefined,
                  note: str(fd, "note") || null,
                  from_quote: bool(fd, "from_quote"),
                  valid_until: bool(fd, "from_quote") ? str(fd, "valid_until") || null : null,
                })),
            { onSuccess: () => (setAdding(null), setErrors({})), onFieldErrors: setErrors },
          )
        }
      >
        {!fixed && (
          <Field id="sp-pack" label={t("material")} error={errors.pack_id ? tc("required") : undefined}>
            <NativeSelect name="pack_id" defaultValue="" required>
              <option value="" disabled>
                {t("pickPack")}
              </option>
              {data.packs.map((k) => (
                <option key={k.pack_id} value={k.pack_id}>
                  {packText(k)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <div className="field-row grid gap-4 sm:grid-cols-2">
          <Field id="sp-price" label={t("price")} error={fieldText(errors.price)}>
            <NumberInput name="price" suffix={t("sar")} required />
          </Field>
          <Field id="sp-date" label={t("priceDate")} error={errors.effective_from ? t("futureDate") : undefined}>
            <Input type="date" name="effective_from" defaultValue={today} max={today} dir="ltr" />
          </Field>
        </div>
        <Field id="sp-vat" label={t("vatIncluded")} hint={t("vatIncludedHint")}>
          <SwitchField name="vat_included" defaultChecked />
        </Field>
        <div className="field-row grid gap-4 sm:grid-cols-2">
          <Field id="sp-quote" label={t("fromQuote")} hint={t("fromQuoteHint")}>
            <SwitchField name="from_quote" />
          </Field>
          <Field id="sp-valid" label={t("sqValid")} optional={tc("optional")} error={errors.valid_until ? t("sqValidBefore") : undefined}>
            <Input type="date" name="valid_until" dir="ltr" />
          </Field>
        </div>
        <Field id="sp-note" label={t("priceNote")} optional={tc("optional")}>
          <Input name="note" maxLength={500} />
        </Field>
      </FormDialog>
    );
  }

  return (
    <div className="grid gap-6">
      <section className="grid gap-1.5 rounded-3xl border border-border bg-surface p-5">
        <Link href={`${base}/catalogue/suppliers`} className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-primary">
          <ArrowRight className="size-4 ltr:rotate-180" /> {t("tabSuppliers")}
        </Link>
        <p className="text-[12px] text-muted-foreground">
          <DocNo>{s.number}</DocNo>
        </p>
        <h2 className="flex flex-wrap items-center gap-2 text-[22px] font-bold">
          {s.name} {!s.is_active && <Badge tone="warning">{t("inactive")}</Badge>}
        </h2>
        <div className="mt-1 flex flex-wrap gap-2 print:hidden">
          {s.phone && (
            <WhatsAppButton
              phone={s.phone}
              label={t("waAskPrices")}
              text={
                data.items.length
                  ? t("waPriceRequest", { name: s.contact_name || s.name, items: [...data.items.slice(0, 25).map((it) => `- ${packText(it)}`), ...(data.items.length > 25 ? [t("waAndMore", { n: data.items.length - 25 })] : [])].join("\n") })
                  : t("waPriceRequestAny", { name: s.contact_name || s.name })
              }
            />
          )}
          {data.canManage && s.is_active && data.packs.length > 0 && (data.aiEnabled || quoteSample) && (
            <SupplierQuoteImport supplierId={s.id} supplierName={s.name} supplierVat={s.vat_number} packs={data.packs} read={actions?.readQuote} apply={actions?.applyQuote} sample={quoteSample} base={base} />
          )}
        </div>
        <p className="flex flex-wrap gap-x-3 text-[14px] text-muted-foreground">
          {s.contact_name && <span>{s.contact_name}</span>}
          {s.phone && <span className="ltr-inline font-latin">{displayPhone(s.phone)}</span>}
          {s.city && !(s.address ?? "").includes(s.city) && <span>{s.city}</span>}
          {s.address && <span data-testid="supplier-address">{s.address}</span>}
          {s.vat_number && <span className="font-latin">{t("vatNo", { n: s.vat_number })}</span>}
          {s.cr_number && <span className="font-latin" data-testid="supplier-cr">{t("crNo", { n: s.cr_number })}</span>}
        </p>
        {data.purchases && data.purchases.count > 0 && (
          // his purchases (purchases.view) and what is still owed to him
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] print:hidden" data-testid="supplier-purchases">
            <Link href={`${base}/purchases?supplier=${encodeURIComponent(s.number)}`} className="font-bold text-primary hover:underline">
              {t("supplierPurchases", { n: fmt.number(data.purchases.count) })}
            </Link>
            {data.purchases.unpaidCount > 0 && (
              <Link href={`${base}/purchases?unpaid=1&supplier=${encodeURIComponent(s.number)}`} className="font-bold text-warning hover:underline">
                {t("supplierOwed", { n: fmt.number(data.purchases.unpaidCount), total: fmt.money(data.purchases.unpaidTotal) })}
              </Link>
            )}
          </p>
        )}
      </section>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle>{t("supplierItems")}</CardTitle>
          {data.canManage && data.packs.length > 0 && (
            <Button size="sm" onClick={() => setAdding("pick")}>
              <Plus /> {t("addSupplierPrice")}
            </Button>
          )}
        </CardHeader>
        <CardContent className="px-0 sm:px-0">
          {data.canSeeCosts === false ? (
            <p className="px-5 text-[13px] text-muted-foreground">{t("pricesHidden")}</p>
          ) : data.items.length === 0 ? (
            <EmptyState title={t("supplierNoItems")} description={t("supplierNoItemsHint")} />
          ) : (
            <ul className="divide-y divide-border">
              {data.items.map((it) => (
                <li key={it.pack_id} className="grid gap-1 px-5 py-3" data-testid="supplier-item">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="min-w-0">
                      {it.line_number ? (
                        <Link href={`${base}/catalogue/products/${encodeURIComponent(it.line_number)}`} className="font-medium hover:text-primary hover:underline">
                          {packText(it)}
                        </Link>
                      ) : (
                        <span className="font-medium">{packText(it)}</span>
                      )}
                      {it.preferred && (
                        <Badge tone="primary" className="ms-2">
                          <Star className="size-3" /> {t("preferredTag")}
                        </Badge>
                      )}
                    </span>
                    <span className="font-latin tabular-nums">
                      {fmt.money(it.gross)} <span className="text-[12px] text-muted-foreground">({t("beforeVat", { v: fmt.money(it.net) })})</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
                    <span>
                      {fmt.date(it.since)} · <SourceText row={{ source: it.source, purchase: it.purchase ?? null, id: it.price_id, has_doc: it.has_doc, valid_until: it.valid_until }} base={base} />
                      {it.gross > it.cheapest && <> · {t("cheaperElsewhere", { v: fmt.money(it.gross - it.cheapest) })}</>}
                      {it.gross <= it.cheapest && <> · {t("cheapestNow")}</>}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      <Button size="sm" variant="ghost" aria-expanded={historyOf === it.pack_id} onClick={() => setHistoryOf(historyOf === it.pack_id ? null : it.pack_id)}>
                        <History /> {t("priceHistory")}
                      </Button>
                      {data.canManage && (
                        <Button size="sm" variant="secondary" onClick={() => setAdding(it.pack_id)}>
                          {t("updateSupplierPrice")}
                        </Button>
                      )}
                      {data.canManage && !it.preferred && (
                        <Button size="sm" variant="ghost" onClick={() => run(actions?.setPreferred && (() => actions.setPreferred!({ pack_id: it.pack_id, supplier_id: s.id })))}>
                          <Star /> {t("makePreferred")}
                        </Button>
                      )}
                    </span>
                  </div>
                  {historyOf === it.pack_id && (
                    <ul className="mt-1 divide-y divide-border rounded-xl bg-surface-sunken/40 text-[13px]" data-testid="price-history">
                      {data.history
                        .filter((h) => h.pack_id === it.pack_id)
                        .map((h) => (
                          <li key={h.id} className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-2">
                            <span>
                              <span className="font-latin">{fmt.date(h.since)}</span> · <SourceText row={h} base={base} />
                            </span>
                            <span className="font-latin tabular-nums">{fmt.money(h.gross)}</span>
                          </li>
                        ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {data.canSeeCosts !== false && (data.aliases?.length ?? 0) > 0 && (
        <Card data-testid="supplier-aliases">
          <CardHeader>
            <CardTitle>{t("aliasesTitle")}</CardTitle>
            <p className="text-[13px] text-muted-foreground">{t("aliasesHint")}</p>
          </CardHeader>
          <CardContent className="px-0 sm:px-0">
            <ul className="divide-y divide-border text-[14px]">
              {data.aliases!.map((a) => {
                const k = data.packs.find((x) => x.pack_id === a.pack_id);
                return (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 py-2.5">
                    <span className="min-w-0">
                      {t("aliasRow", { alias: a.alias, pack: k ? packText(k) : "—" })}
                    </span>
                    {data.canManage && (
                      <Button size="sm" variant="ghost" className="text-danger" aria-label={t("aliasForget")} onClick={() => run(actions?.deleteAlias && (() => actions.deleteAlias!({ id: a.id })))}>
                        <Trash2 /> {t("aliasForget")}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
      {dialog()}
    </div>
  );
}
