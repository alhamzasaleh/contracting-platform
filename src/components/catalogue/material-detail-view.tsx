"use client";
import { ArrowRight, History, Plus, Star } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { PackPriceAnalysis } from "./price-analysis-view";
import { DeleteRecord } from "@/components/forms/delete-record";
import { FormDialog, NumberInput, bool, str, useActionRunner, useUnitText } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions";
import type { LineBrand, LinePack } from "@/lib/catalogue/product-lines";
import { brandCoverage } from "@/lib/catalogue/product-lines";
import { costPerM2, priceOfUnit } from "@/lib/catalogue/supplier-price";
import { quoteExpired } from "@/lib/catalogue/price-analysis";
import { packSizeUnit } from "@/lib/catalogue/product-kinds";
import type { MaterialPageData, PriceHistoryRow } from "@/lib/data/supplier-prices";
import { SwitchField } from "./services-view";

type Act = (i: Record<string, unknown>) => Promise<ActionResult>;
export type MaterialActions = {
  addPrice?: Act;
  setPreferred?: Act;
  deleteLine?: Act;
  deleteBrand?: Act;
  deletePack?: Act;
  /** a brand row's maker name (catalogue.manage) */
  updateBrand?: Act;
};

/** The spec chips of a product line (board type / sheet size, bar length) or of a brand row's option (thickness, gauge, width). */
export function useSpecText() {
  const t = useTranslations("catalogue");
  const { fmt } = useFormatter();
  // 12.5 → «12.5», 0.45 → «0.45», 3 → «3» (never padded: «12.50»)
  const n = (x: number) => fmt.number(x, Number.isInteger(x) ? 0 : Number.isInteger(x * 10) ? 1 : 2);
  return (l: { thickness_mm?: number | null; gauge_mm?: number | null; width_mm?: number | null; board_type?: string | null; sheet_size?: string | null; length_m?: number | null; category?: string }) =>
    [
      l.thickness_mm ? t("specThickness", { n: n(l.thickness_mm) }) : null,
      l.board_type ? t(`boardType_${l.board_type}`) : null,
      l.sheet_size ? t("specSheet", { size: l.sheet_size.replace("x", "×") }) : null,
      l.gauge_mm ? t("specGauge", { n: n(l.gauge_mm) }) : null,
      l.width_mm ? t("specWidth", { n: n(l.width_mm) }) : null,
      l.length_m && l.category !== "gypsum_board" ? t("specLength", { n: n(l.length_m) }) : null,
    ].filter((x): x is string => !!x);
}

/** /catalogue/products/<MT-…>: one material — its brands, packs and every supplier's price, the preferred one, the history. */
export function MaterialDetailView({ data, actions, base = "" }: { data: MaterialPageData; actions?: MaterialActions; base?: string }) {
  const t = useTranslations("catalogue");
  const tc = useTranslations("common");
  const { fmt } = useFormatter();
  const unitText = useUnitText();
  const specText = useSpecText();
  const { run, pending, fieldText } = useActionRunner();
  const { line } = data;
  const [adding, setAdding] = React.useState<{ brand: LineBrand; pack: LinePack } | null>(null);
  const [historyOf, setHistoryOf] = React.useState<string | null>(null);
  const [tradeOf, setTradeOf] = React.useState<LineBrand | null>(null);
  const te = useTranslations("engine");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const qn = (x: number) => fmt.number(x, Number.isInteger(x) ? 0 : 2);
  const packLabel = (k: LinePack) => k.label ?? `${qn(k.size)} ${unitText(packSizeUnit(line.category, line.unit))}`;
  const brandName = (b: LineBrand) => b.brand ?? t("genericBrand");
  const specs = specText(line);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

  // each maker's own name for this material (NEWTEX…)
  function tradeDialog() {
    if (!tradeOf) return null;
    return (
      <FormDialog
        open
        onOpenChange={(v) => !v && (setTradeOf(null), setErrors({}))}
        title={te("tradeNameTitle", { brand: brandName(tradeOf), product: line.name })}
        description={te("tradeNameHint")}
        pending={pending}
        onSubmit={(fd) =>
          run(actions?.updateBrand && (() => actions.updateBrand!({ id: tradeOf.id, trade_name: str(fd, "trade_name") })), {
            onSuccess: () => (setTradeOf(null), setErrors({})),
            onFieldErrors: setErrors,
          })
        }
      >
        <Field id="mt-trade" label={te("tradeName")} optional={tc("optional")} error={errors.trade_name ? te("tradeNameShort") : undefined}>
          <Input name="trade_name" defaultValue={tradeOf.trade_name ?? ""} maxLength={120} placeholder={te("tradeNamePh")} />
        </Field>
      </FormDialog>
    );
  }

  function priceDialog() {
    if (!adding) return null;
    const { brand, pack } = adding;
    return (
      <FormDialog
        open
        onOpenChange={(v) => !v && (setAdding(null), setErrors({}))}
        title={t("addSupplierPrice")}
        description={`${line.name} · ${[brandName(brand), ...specText(brand)].join(" · ")} · ${packLabel(pack)}`}
        pending={pending}
        onSubmit={(fd) =>
          run(
            actions?.addPrice &&
              (() =>
                actions.addPrice!({
                  pack_id: pack.id,
                  supplier_id: str(fd, "supplier_id") || null,
                  price: str(fd, "price"),
                  vat_included: bool(fd, "vat_included"),
                  effective_from: str(fd, "effective_from") || undefined,
                  note: str(fd, "note") || null,
                })),
            { onSuccess: () => (setAdding(null), setErrors({})), onFieldErrors: setErrors },
          )
        }
      >
        <Field id="mp-supplier" label={t("supplier")}>
          <NativeSelect name="supplier_id" defaultValue="">
            <option value="">{t("noSupplier")}</option>
            {data.suppliers.filter((s) => s.is_active !== false).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <div className="field-row grid gap-4 sm:grid-cols-2">
          <Field id="mp-price" label={t("price")} error={fieldText(errors.price)}>
            <NumberInput name="price" suffix={t("sar")} required />
          </Field>
          <Field id="mp-date" label={t("priceDate")} error={errors.effective_from ? t("futureDate") : undefined}>
            <Input type="date" name="effective_from" defaultValue={today} max={today} dir="ltr" />
          </Field>
        </div>
        <Field id="mp-vat" label={t("vatIncluded")} hint={t("vatIncludedHint")}>
          <SwitchField name="vat_included" defaultChecked />
        </Field>
        <Field id="mp-note" label={t("priceNote")} optional={tc("optional")}>
          <Input name="note" maxLength={500} />
        </Field>
      </FormDialog>
    );
  }

  function history(pack: LinePack) {
    const rows = data.history.filter((h) => h.pack_id === pack.id);
    if (!rows.length) return <p className="px-4 py-3 text-[13px] text-muted-foreground">{t("noHistory")}</p>;
    return (
      <>
      <PackPriceAnalysis
        history={rows.map((h) => ({ supplierId: h.supplier_id, supplier: h.supplier, gross: h.gross, net: h.net, since: h.since }))}
        current={pack.pick?.price ?? pack.best}
        vatRegistered={!!data.vatRegistered}
      />
      <ul className="divide-y divide-border bg-surface-sunken/40 text-[13px]" data-testid="price-history">
        {rows.map((h) => (
          <li key={h.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2">
            <span className="min-w-0">
              <span className="font-latin">{fmt.date(h.since)}</span> · {h.supplier ?? t("noSupplier")} · <SourceText row={h} base={base} />
            </span>
            <span className="font-latin tabular-nums">
              {fmt.money(h.gross)} <span className="text-muted-foreground">({t("beforeVat", { v: fmt.money(h.net) })})</span>
            </span>
          </li>
        ))}
      </ul>
      </>
    );
  }

  return (
    <div className="grid gap-6">
      <section className="flex flex-wrap items-start justify-between gap-4 rounded-3xl border border-border bg-surface p-5">
        <div className="grid gap-1.5">
          <Link href={`${base}/catalogue/products`} className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-primary">
            <ArrowRight className="size-4 rtl:rotate-0 ltr:rotate-180" /> {t("tabProducts")}
          </Link>
          <p className="text-[12px] text-muted-foreground">
            <DocNo>{line.number}</DocNo>
          </p>
          <h2 className="text-[22px] font-bold">{line.name}</h2>
          {specs.length > 0 && (
            <p className="flex flex-wrap gap-1.5">
              {specs.map((s) => (
                <Badge key={s}>{s}</Badge>
              ))}
            </p>
          )}
        </div>
        {data.canDelete && line.id && (
          <DeleteRecord
            label={t("deleteMaterial")}
            title={t("deleteMaterialTitle", { name: line.name })}
            body={t("deleteMaterialBody")}
            block={null}
            action={actions?.deleteLine && (() => actions.deleteLine!({ id: line.id }))}
            to={`${base}/catalogue/products`}
          />
        )}
      </section>

      {!data.canSeeCosts && <p className="rounded-2xl bg-surface-2 px-4 py-3 text-[13px] text-muted-foreground">{t("pricesHidden")}</p>}

      {line.brands.map((b) => (
        <Card key={b.id} data-testid="material-brand">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
              {brandName(b)}
              {/* its option (one material, its thicknesses underneath · owner, Dec 2026) */}
              {specText(b).map((x) => (
                <Badge key={x} tone="primary" data-testid="material-option">
                  {x}
                </Badge>
              ))}
              {b.trade_name ? (
                <button
                  type="button"
                  disabled={!data.canManage || !actions?.updateBrand}
                  onClick={() => setTradeOf(b)}
                  className="rounded-full bg-surface-sunken px-2 py-0.5 font-latin text-[12px] font-medium"
                  data-testid="material-trade-name"
                >
                  {b.trade_name}
                </button>
              ) : (
                data.canManage &&
                actions?.updateBrand && (
                  <button type="button" onClick={() => setTradeOf(b)} className="rounded-full border border-dashed border-border px-2 py-0.5 text-[11px] font-normal text-muted-foreground hover:text-foreground">
                    {te("tradeNameAdd")}
                  </button>
                )
              )}
              {!b.is_active && <Badge tone="warning">{t("hidden")}</Badge>}
              {data.canManage && actions?.updateBrand && (
                <Button size="sm" variant={b.is_active ? "ghost" : "secondary"} onClick={() => run(() => actions.updateBrand!({ id: b.id, is_active: !b.is_active }))}>
                  {b.is_active ? te("hideBrand") : te("showBrandShort")}
                </Button>
              )}
            </CardTitle>
            {data.canDelete && (
              <DeleteRecord
                compact
                label={t("deleteBrand")}
                title={t("deleteBrandTitle", { name: brandName(b) })}
                body={t("deleteBrandBody")}
                block={null}
                action={actions?.deleteBrand && (() => actions.deleteBrand!({ id: b.id }))}
                to={`${base}/catalogue/products/${encodeURIComponent(line.number)}`}
              />
            )}
          </CardHeader>
          <CardContent className="grid gap-4 px-0 sm:px-0">
            {b.packs.length === 0 && <p className="px-5 text-[13px] text-muted-foreground">{t("noPacks")}</p>}
            {b.packs.map((k) => {
              const cov = brandCoverage(line, b);
              return (
                <div key={k.id} className="grid gap-2 border-t border-border pt-3 first:border-0 first:pt-0" data-testid="material-pack">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-5">
                    <p className="font-bold">
                      {packLabel(k)}
                      {data.canSeeCosts && k.best != null && (
                        <span className="ms-2 text-[12px] font-normal text-muted-foreground">
                          {t("perUnit", { v: fmt.money(priceOfUnit(k.best, k.size) ?? 0), unit: unitText(packSizeUnit(line.category, line.unit)) })}
                          {cov != null && costPerM2(k.best, k.size, cov) != null && <> · {t("perM2Coat", { v: fmt.money(costPerM2(k.best, k.size, cov)!) })}</>}
                        </span>
                      )}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {data.canSeeCosts && (
                        <Button size="sm" variant="ghost" aria-expanded={historyOf === k.id} onClick={() => setHistoryOf(historyOf === k.id ? null : k.id)}>
                          <History /> {t("priceHistory")}
                        </Button>
                      )}
                      {data.canSeeCosts && data.canManage && (
                        <Button size="sm" variant="secondary" onClick={() => setAdding({ brand: b, pack: k })}>
                          <Plus /> {t("addSupplierPrice")}
                        </Button>
                      )}
                      {data.canDelete && (
                        <DeleteRecord
                          compact
                          label={t("deletePack")}
                          title={t("deletePackTitle", { pack: packLabel(k) })}
                          body={t("deletePackBody")}
                          block={null}
                          action={actions?.deletePack && (() => actions.deletePack!({ id: k.id }))}
                          to={`${base}/catalogue/products/${encodeURIComponent(line.number)}`}
                        />
                      )}
                    </div>
                  </div>
                  {data.canSeeCosts &&
                    (k.prices.length === 0 ? (
                      <p className="px-5 text-[13px] text-warning">{t("noPrice")}</p>
                    ) : (
                      <ul className="divide-y divide-border">
                        {k.prices.map((p) => {
                          const used = k.pick?.supplierId === p.supplier_id;
                          const preferred = !!p.supplier_id && k.preferred_supplier_id === p.supplier_id;
                          return (
                            <li key={`${p.supplier_id ?? "none"}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 py-2.5" data-testid="supplier-price">
                              <span className="flex min-w-0 flex-wrap items-center gap-2">
                                {p.supplier_id ? (
                                  <SupplierLink id={p.supplier_id} name={p.supplier_name ?? "—"} suppliers={data.suppliers} base={base} />
                                ) : (
                                  <span className="text-muted-foreground">{t("noSupplier")}</span>
                                )}
                                {preferred && (
                                  <Badge tone="primary">
                                    <Star className="size-3" /> {t("preferredTag")}
                                  </Badge>
                                )}
                                {used && !preferred && <Badge tone="success">{t(`source_${k.pick?.source ?? "cheapest"}`)}</Badge>}
                                <span className="text-[12px] text-muted-foreground">
                                  {fmt.date(p.since)} · <SourceText row={{ source: p.source_kind ?? "manual", purchase: null, id: p.id, has_doc: p.has_doc, valid_until: p.valid_until }} base={base} />
                                </span>
                              </span>
                              <span className="flex items-center gap-2">
                                <span className="font-latin tabular-nums">
                                  {fmt.money(p.unit_price)}{" "}
                                  <span className="text-[12px] text-muted-foreground">({t("beforeVat", { v: fmt.money(p.price_net ?? p.unit_price) })})</span>
                                </span>
                                {data.canManage && p.supplier_id && !preferred && (
                                  <Button size="sm" variant="ghost" onClick={() => run(actions?.setPreferred && (() => actions.setPreferred!({ pack_id: k.id, supplier_id: p.supplier_id })))}>
                                    <Star /> {t("makePreferred")}
                                  </Button>
                                )}
                                {data.canManage && preferred && (
                                  <Button size="sm" variant="ghost" onClick={() => run(actions?.setPreferred && (() => actions.setPreferred!({ pack_id: k.id, supplier_id: null })))}>
                                    {t("clearPreferred")}
                                  </Button>
                                )}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    ))}
                  {k.pick && k.pick.saving > 0 && (
                    <p className="px-5 text-[12px] text-muted-foreground">{t("preferredCostsMore", { v: fmt.money(k.pick.saving) })}</p>
                  )}
                  {historyOf === k.id && history(k)}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ))}
      {priceDialog()}
      {tradeDialog()}
    </div>
  );
}

/** «صالح حتى …» / «انتهى عرضه» (a warning — the price still counts) */
export function QuoteValidity({ until, fmt }: { until: string; fmt: ReturnType<typeof useFormatter>["fmt"] }) {
  const t = useTranslations("catalogue");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  return quoteExpired({ valid_until: until }, today) ? (
    <Badge tone="warning" className="ms-1">
      {t("quoteExpired", { d: fmt.date(until) })}
    </Badge>
  ) : (
    <span> · {t("quoteValidUntil", { d: fmt.date(until) })}</span>
  );
}

function SupplierLink({ id, name, suppliers, base }: { id: string; name: string; suppliers: { id: string; number: string }[]; base: string }) {
  const s = suppliers.find((x) => x.id === id);
  return s ? (
    <Link href={`${base}/catalogue/suppliers/${encodeURIComponent(s.number)}`} className="font-medium hover:text-primary hover:underline">
      {name}
    </Link>
  ) : (
    <span className="font-medium">{name}</span>
  );
}

/** «كتبته» / «فاتورة PO-…» (links to the purchase) / «عرض أسعار المورد» (+ its file and validity) */
export function SourceText({ row, base = "" }: { row: Pick<PriceHistoryRow, "source" | "purchase"> & { id?: string | null; has_doc?: boolean; valid_until?: string | null }; base?: string }) {
  const t = useTranslations("catalogue");
  const { fmt } = useFormatter();
  if (row.source === "supplier_quote")
    return (
      <>
        {row.id && row.has_doc && !base ? (
          <a href={`/api/supplier-docs/${row.id}`} target="_blank" rel="noopener noreferrer" className="hover:text-primary hover:underline">
            {t("priceSource_supplier_quote")}
          </a>
        ) : (
          t("priceSource_supplier_quote")
        )}
        {row.valid_until && <QuoteValidity until={row.valid_until} fmt={fmt} />}
      </>
    );
  if (row.source === "invoice" && row.purchase)
    return (
      <>
        {t("priceSource_invoice")}{" "}
        <Link href={`${base}/purchases/${encodeURIComponent(row.purchase)}`} className="hover:text-primary hover:underline">
          <DocNo>{row.purchase}</DocNo>
        </Link>
      </>
    );
  return <>{t(`priceSource_${row.source}`)}</>;
}
