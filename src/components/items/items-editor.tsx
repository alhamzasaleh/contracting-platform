"use client";
/**
 * Pricing a service by items (owner, Dec 2026): pick the service's saved items or read the
 * subcontractor's quote, set quantities, margin and the order's terms (payments, days, warranty)
 * — the client accepts the quote itself, there is no contract. The price shown here is a preview;
 * the server prices it again on save.
 */
import { FileUp, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { NumberInput, useActionRunner, useUnitText } from "@/components/forms/form-kit";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { IconButton } from "@/components/ui/icon-action";
import { Segmented } from "@/components/ui/segmented";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import type { MarketerChoice } from "@/lib/data/marketers";
import { ITEM_UNITS, SUPPLY_STAGE, eventWord, eventsFor, looksInstall, itemsVatRates, orderMode, priceItems, type ItemLine, type ItemsSelection, type OrderEvent, type OrderMode } from "@/lib/items";
import { subTermsProblems, type SubStage, type SubTerm } from "@/lib/items/subcontractor";
import type { ItemsSubChoice } from "@/lib/data/items";
import { ItemsSubCard, type SubIssuer, type SubPick } from "@/components/items/items-sub";
import { clientAdvanceOf, subAgreementValue } from "@/lib/items/subcontractor";
import type { CatalogueItem, ItemsQuoteDraft } from "@/lib/items/read";
import { toNumber } from "@/lib/validation/numbers";
import { manualBelowMin } from "@/lib/items";
import { switchOrderMode } from "@/lib/items/mode";
import { cn } from "@/lib/utils";

type Row = ItemLine & { key: string; unclear?: boolean; /** remounts the price field on «back to the computed price» */ priceReset?: number; /** text typed in the price field that isn't a price (0, letters) */ priceBad?: boolean };

export type ItemsSave = (input: unknown) => Promise<ActionResult<{ number: string; status: string }>>;
export type ItemsRead = (fd: FormData) => Promise<ActionResult<ItemsQuoteDraft & { matches: (string | null)[]; issuer?: SubIssuer; terms?: SubTerm[] | null; termsUnclear?: boolean }>>;

export function ItemsEditorView({
  quote, survey, client, service, items, initial, discount: initialDiscount, notes: initialNotes,
  minMargin, vatPercent, vatRates, canRemember, supplyStage = true, partners = [], partnerId = null, ownerSaves = false, onSave, onRead, base = "",
  subs = [], stages = [], sub = null, companyVat = false, installWarranty: serviceWarranty = 12,
}: {
  quote: { id: string; number: string } | null;
  survey: { id: string; number: string; title: string | null };
  client: { number: string; name: string };
  service: { id: string; name: string; subcontractor: { name: string; vat: boolean } | null };
  items: CatalogueItem[];
  initial: ItemsSelection;
  supplyStage?: boolean;
  /** the warranty an installation starts with (the service's, else the company's): a supply-only quote switched to supply + install takes it (Munira, Dec 2026) */
  installWarranty?: number;
  discount: number;
  notes: string | null;
  minMargin: number;
  vatPercent: number;
  /** his VAT (`itemsVatRates`): on every line (his number on file) or on the lines marked `subVat` */
  vatRates: { costVatPercent: number; subVatPercent: number; askLines: boolean; vatRate: number };
  canRemember: boolean;
  partners?: MarketerChoice[];
  partnerId?: string | null;
  /** the owner saves it himself: its approvals are stored approved in his name (owner, Dec 2026) */
  ownerSaves?: boolean;
  /** the subcontractors to pick (the service's own first), the order's stages and the quote's current choice */
  subs?: ItemsSubChoice[];
  stages?: SubStage[];
  sub?: { id: string | null; terms: SubTerm[] | null; stopped?: boolean } | null;
  /** the company has a VAT number (his VAT is then claimed back, not our cost) */
  companyVat?: boolean;
  onSave?: ItemsSave;
  onRead?: ItemsRead;
  base?: string;
}) {
  const t = useTranslations("items");
  const tq = useTranslations("quotes");
  const unitText = useUnitText();
  const { fmt } = useFormatter();
  const router = useRouter();
  const failure = useFailureText();
  const { run, pending, errorText } = useActionRunner();

  // row keys: stable for the server's first render (index), a counter for rows added afterwards
  const seq = React.useRef(0);
  const key = () => `n${++seq.current}`;
  const [rows, setRows] = React.useState<Row[]>(() => initial.lines.map((l, i) => ({ ...l, key: `l${i}` })));
  const [margin, setMargin] = React.useState(initial.marginPercent);
  const [contingency, setContingency] = React.useState(initial.contingencyPercent);
  const [rounding, setRounding] = React.useState(initial.roundingStep);
  const [showModels, setShowModels] = React.useState(initial.showModels);
  // supply + install (its stages) or supply only (Saleh, 17 Dec 2026)
  const [mode, setMode] = React.useState<OrderMode>(orderMode(initial.order));
  const supply = mode === "supply";
  const [days, setDays] = React.useState(initial.order.days);
  const [warranty, setWarranty] = React.useState(initial.order.warrantyMonths);
  // the warranty typed for supply + install comes back when the owner switches back
  const installWarranty = React.useRef(supply ? serviceWarranty : initial.order.warrantyMonths);
  const [termsReset, setTermsReset] = React.useState(false);
  const [merged, setMerged] = React.useState(false);
  // the installation's payments and his terms while on supply only: switching back brings them again
  const kept = React.useRef<{ payments: typeof payments | null; terms: SubTerm[] | null }>({ payments: null, terms: null });
  const [payments, setPayments] = React.useState(() =>
    initial.order.payments.map((p, i) => ({ ...p, label: p.label || t(`pay_${p.event}`), key: `p${i}` })),
  );
  const [discount, setDiscount] = React.useState(initialDiscount);
  const [notes, setNotes] = React.useState(initialNotes ?? "");
  const [partner, setPartner] = React.useState(partnerId ?? "");
  const [remember, setRemember] = React.useState(canRemember);
  const [reading, setReading] = React.useState(false);
  const [readNote, setReadNote] = React.useState<string | null>(null);
  const [subPick, setSubPick] = React.useState<SubPick>(sub?.id ? { id: sub.id } : null);
  const [subTerms, setSubTerms] = React.useState<SubTerm[] | null>(sub?.terms ?? null);
  const [issuer, setIssuer] = React.useState<SubIssuer | null>(null);
  const [termsUnclear, setTermsUnclear] = React.useState(false);
  // his VAT is ours to pay or not by whom we pick: on file → every line, else the lines his quote charged it on
  const picked = subPick && "id" in subPick ? subs.find((x) => x.id === subPick.id) : null;
  const { costVatPercent, subVatPercent, askLines, vatRate } = subs.length && subPick
    ? itemsVatRates(companyVat ? "registered" : null, picked ? picked.vat : !!(subPick && "new" in subPick && subPick.new.vat), vatRates.vatRate)
    : vatRates;
  // his payments are tied to the order's stages: the service's, or the one delivery of supply only
  const shownStages: SubStage[] = supply ? [{ name: SUPPLY_STAGE, payment_event: "handover" }] : stages;
  const events = eventsFor(mode);
  const termsOk = !subTerms || subTermsProblems(subTerms, shownStages).length === 0;
  const fileRef = React.useRef<HTMLInputElement>(null);
  const chosen = partners.find((m) => m.id === partner) ?? null;

  const sel: ItemsSelection = {
    kind: "items", serviceId: service.id,
    lines: rows.map((r) => ({ itemId: r.itemId, name: r.name, model: r.model, brand: r.brand, unit: r.unit, qty: r.qty, cost: r.cost, ...(askLines && r.subVat ? { subVat: true } : {}), ...(r.price && r.price > 0 ? { price: r.price } : {}) })),
    marginPercent: margin, contingencyPercent: contingency, roundingStep: rounding, showModels,
    order: { ...(supply ? { mode: "supply" as const } : {}), days, warrantyMonths: warranty, payments: payments.map((p) => ({ label: p.label, percent: p.percent, event: p.event })) },
  };
  const o = priceItems(sel, { discountPercent: discount, vatPercent, commissionPercent: chosen?.commission_percent ?? 0, costVatPercent, subVatPercent });
  const paySum = payments.reduce((s, p) => s + (p.percent || 0), 0);
  const active = items.filter((i) => i.active !== false);
  const installLines = supply ? rows.filter((r) => r.name.trim() && looksInstall(r)).length : 0;

  /** Switching the quote's type: one rule (`switchOrderMode`) — payments' moments, the warranty, his terms. */
  function switchMode(next: OrderMode) {
    const r = switchOrderMode(
      { mode, payments, warranty, installWarranty: installWarranty.current, subTerms, installPayments: kept.current.payments, installTerms: kept.current.terms },
      next, { stages, label: (e) => t(`pay_${e}`) },
    );
    if (r.mode === mode) return;
    setPayments(r.payments);
    setWarranty(r.warranty);
    installWarranty.current = r.installWarranty;
    kept.current = { payments: r.installPayments ?? null, terms: r.installTerms ?? null };
    setSubTerms(r.subTerms);
    // what the switch did is said in the type's card, and gone once switched back (Sara, Dec 2026)
    setTermsReset(r.termsReset);
    setMerged(r.merged);
    setMode(r.mode);
  }

  const patch = (k: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...p } : r)));
  const addItem = (id: string) => {
    const it = active.find((i) => i.id === id);
    if (!it) return;
    setRows((rs) => [...rs, { key: key(), itemId: it.id, name: it.name, model: it.model, brand: it.brand, unit: it.unit, qty: 1, cost: it.cost, subVat: !!it.subVat }]);
  };
  const addBlank = () => setRows((rs) => [...rs, { key: key(), itemId: null, name: "", model: null, brand: null, unit: "pcs", qty: 1, cost: 0 }]);

  async function read(file: File) {
    if (!onRead) {
      toast(t("previewRead"));
      return;
    }
    setReading(true);
    setReadNote(null);
    const fd = new FormData();
    fd.set("file", file);
    fd.set("service_id", service.id);
    if (supply) fd.set("supply", "1");
    const r = await settle(() => onRead(fd));
    setReading(false);
    if (!r.ok) {
      toast.error(failure(r.error) ?? errorText(r.error));
      return;
    }
    const d = r.data!;
    // who issued it: on file → picked; new → offered as «new from his quote» (picked when nobody was); his printed terms
    if (d.issuer) {
      setIssuer(d.issuer);
      if (d.issuer.id) setSubPick({ id: d.issuer.id });
      else if (d.issuer.name && d.issuer.how !== "nameTaken" && d.issuer.how !== "crTaken" && d.issuer.how !== "nameTwice" && !subPick) setSubPick({ new: { name: d.issuer.name, vat: d.issuer.vat, cr: d.issuer.cr } });
      setTermsUnclear(!!d.termsUnclear);
      if (d.terms) setSubTerms(d.terms);
    }
    setRows((rs) => [
      ...rs.filter((x) => x.name.trim()),
      ...d.lines.map((l, i) => ({ key: key(), itemId: d.matches[i], name: l.name, model: l.model, brand: l.brand, unit: l.unit, qty: l.qty, cost: l.cost, subVat: l.subVat, unclear: l.unclear })),
    ]);
    const parts = [d.supplierName ? t("readDone", { n: d.lines.length, supplier: d.supplierName }) : t("readDoneNoName", { n: d.lines.length })];
    // each read line carries whether HIS quote added VAT — lines already on the screen keep theirs
    if (d.chargesVat && askLines) parts.push(t(subVatPercent > 0 ? "readVatIn" : "readVatAgreement", { n: vatRate }));
    else if (d.vatIncluded) parts.push(t("readVatOut"));
    if (d.totalsDiffer) parts.push(t("readTotalsDiffer"));
    setReadNote(parts.join(" "));
  }

  const money = (x: number) => <span className="font-latin tabular-nums">{fmt.money(x)}</span>;
  const num = (v: string, f: (x: number) => void, min = 0, max = 1e7) => {
    const x = toNumber(v);
    f(typeof x === "number" ? Math.min(max, Math.max(min, x)) : 0);
  };

  return (
    <div className="grid gap-4 min-[1150px]:grid-cols-[1fr_360px]" data-testid="items-editor" data-editor>
      <div className="grid min-w-0 gap-4 self-start">
        <section className="grid gap-2 rounded-2xl border border-border bg-surface p-4" data-testid="items-mode" data-mode={mode}>
          <p className="text-[14px] font-bold">{t("modeTitle")}</p>
          <Segmented
            name={t("modeTitle")}
            value={mode}
            onChange={switchMode}
            options={[{ value: "install", label: t("mode_install") }, { value: "supply", label: t("mode_supply") }]}
            className="w-full sm:w-auto"
          />
          <p className="text-[12px] text-muted-foreground">{t(supply ? "modeHint_supply" : "modeHint_install")}</p>
          {merged && <p className="text-[12px] text-warning" data-testid="items-payments-merged">{t("paymentsMerged")}</p>}
  
          {supply && installLines > 0 && <p className="text-[12px] text-warning" data-testid="items-install-lines">{t("installLines", { count: installLines })}</p>}
        </section>
        {/* who supplies and installs comes first: his quote sets the cost (Sara, Dec 2026) */}
        {subs.length > 0 || issuer ? (
          <ItemsSubCard
            subs={subs}
            stages={shownStages}
            supply={supply}
            pick={subPick}
            onPick={(p) => { setSubPick(p); if (!p) setSubTerms(null); }}
            terms={subTerms}
            onTerms={setSubTerms}
            issuer={issuer}
            termsUnclear={termsUnclear}
            payments={payments}
            stopped={!!sub?.stopped}
            part="pick"
          />
        ) : null}

        <section className="grid gap-3 rounded-2xl border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[14px] font-bold">{t("linesTitle", { service: service.name })}</p>
            <Link href={`${base}/clients/${client.number}/surveys/${survey.number}`} className="text-[12px] text-primary underline-offset-2 hover:underline">
              {client.name}{survey.title && ` · ${survey.title}`} · <DocNo>{survey.number}</DocNo>
            </Link>
          </div>
          <p className="text-[12px] text-muted-foreground">
            {(() => {
              const name = picked?.name ?? (subPick && "new" in subPick ? subPick.new.name : subs.length ? null : service.subcontractor?.name);
              return supply ? (name ? t("costSupplySub", { name }) : t("costSupply")) : name ? t("costIsSub", { name }) : t("costHint");
            })()}
            {costVatPercent > 0 && ` ${t("costVatAdded", { n: costVatPercent })}`}
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,image/*"
              className="hidden"
              data-testid="items-read-file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void read(f);
              }}
            />
            <Button type="button" variant="secondary" loading={reading} onClick={() => fileRef.current?.click()} data-testid="items-read">
              <FileUp className="size-4" /> {t("readSub")}
            </Button>
            {active.length > 0 && (
              <NativeSelect aria-label={t("addSaved")} value="" onChange={(e) => addItem(e.target.value)} className="max-w-72" data-testid="items-add-saved">
                <option value="">{t("addSaved")}</option>
                {active.map((i) => (
                  <option key={i.id} value={i.id}>{[i.name, i.model].filter(Boolean).join(" · ")}</option>
                ))}
              </NativeSelect>
            )}
            <Button type="button" variant="secondary" onClick={addBlank} data-testid="items-add-line">
              <Plus className="size-4" /> {t("addLine")}
            </Button>
          </div>
          {readNote && <p className="rounded-xl bg-surface-sunken px-3 py-2 text-[12px] text-foreground" data-testid="items-read-note">{readNote}</p>}
          {rows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-muted-foreground">{t("noLines")}</p>
          ) : (
            <ul className="grid gap-2">
              {rows.map((r, i) => {
                const p = o.lines[i];
                return (
                  <li key={r.key} className={cn("grid gap-2 rounded-xl border p-3", r.unclear ? "border-warning" : "border-border")} data-testid="items-line">
                    {/* the name on its own line; model and brand side by side from 400 px (a model like DS-2CD2087G2-LU is read whole) */}
                    <div className="field-row grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                      {/* the line's delete sits with its name, at the line's top (Sara, Dec 2026) */}
                      <Field id={`${r.key}-n`} label={t("name")} className="col-span-full"
                        action={<IconButton label={t("removeLine")} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="size-9 text-danger" data-testid="items-line-remove"><Trash2 /></IconButton>}>
                        <Input id={`${r.key}-n`} value={r.name} onChange={(e) => patch(r.key, { name: e.target.value, itemId: null })} />
                      </Field>
                      <Field id={`${r.key}-m`} label={t("model")}>
                        <Input id={`${r.key}-m`} dir="ltr" value={r.model ?? ""} onChange={(e) => patch(r.key, { model: e.target.value || null, itemId: null })} />
                      </Field>
                      <Field id={`${r.key}-b`} label={t("brand")}>
                        <Input id={`${r.key}-b`} value={r.brand ?? ""} onChange={(e) => patch(r.key, { brand: e.target.value || null })} />
                      </Field>
                    </div>
                    {/* phones: unit + quantity side by side, the cost on its own row (Sara, Dec 2026: «قطء» at 360) */}
                    <div className="field-row grid grid-cols-2 gap-2 min-[520px]:grid-cols-3">
                      <Field id={`${r.key}-u`} label={t("unit")}>
                        <NativeSelect id={`${r.key}-u`} value={r.unit} onChange={(e) => { const unit = e.target.value as Row["unit"]; patch(r.key, unit === "lump" ? { unit, qty: 1 } : { unit }); }}>
                          {ITEM_UNITS.map((u) => <option key={u} value={u}>{unitText(u)}</option>)}
                        </NativeSelect>
                      </Field>
                      <Field id={`${r.key}-q`} label={t("qty")}>
                        <NumberInput key={r.unit === "lump" ? "lump" : "qty"} id={`${r.key}-q`} defaultValue={r.qty} disabled={r.unit === "lump"} onChange={(e) => num(e.target.value, (x) => patch(r.key, { qty: x }), 0, 100000)} />
                      </Field>
                      <Field id={`${r.key}-c`} label={t("cost")} className="col-span-2 min-[520px]:col-span-1">
                        <NumberInput id={`${r.key}-c`} defaultValue={r.cost} onChange={(e) => num(e.target.value, (x) => patch(r.key, { cost: x }))} />
                      </Field>
                    </div>
                    {/* a saved item's cost is supply + install: supply only asks for the supply price — said under the cost,
                        and gone once the cost was changed (Sara, Dec 2026) */}
                    {supply && r.itemId && !looksInstall(r) && r.cost === items.find((i) => i.id === r.itemId)?.cost && (
                      <p className="text-[12px] text-warning" data-testid="items-saved-install">{t("savedCostInstall")}</p>
                    )}
                    {askLines && (
                      <label className="flex min-h-11 items-center gap-2 text-[13px]">
                        <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={!!r.subVat} onChange={(e) => patch(r.key, { subVat: e.target.checked })} data-testid="items-sub-vat" />
                        {t("subVat", { n: vatRate })}
                        {r.subVat && subVatPercent > 0 && p && <span className="text-subtle-foreground">· {t("lineCostWithVat")} {money(p.costTotal)}</span>}
                      </label>
                    )}
                    {/* the owner's own price for this line (owner, Dec 2026): empty = computed */}
                    <div className="field-row grid grid-cols-2 gap-2 min-[520px]:grid-cols-3">
                      <Field id={`${r.key}-pr`} label={t(r.unit === "lump" ? "lumpPriceToClient" : "unitPriceToClient")} hint={vatPercent > 0 ? t("beforeVat") : undefined} error={r.priceBad ? t("priceBad") : undefined} className="col-span-2 min-[520px]:col-span-1">
                        <NumberInput
                          key={`pr${r.priceReset ?? 0}`}
                          id={`${r.key}-pr`}
                          defaultValue={r.price ?? ""}
                          placeholder={t("priceAuto")}
                          onChange={(e) => { const x = toNumber(e.target.value); const ok = typeof x === "number" && x >= 0.01; patch(r.key, { price: ok ? Math.min(1e7, x) : null, priceBad: !ok && e.target.value.trim() !== "" }); }}
                          data-testid="items-line-manual"
                        />
                      </Field>
                    </div>
                    <p className="flex flex-wrap items-center gap-x-3 text-[12px]" data-testid="items-line-price">
                      <span className="text-muted-foreground">{t("priceToClient")}</span>
                      <span className="font-bold">{p ? money(p.price) : "—"}</span>
                      {p && <span className="text-subtle-foreground">{t("lineTotal")} {money(p.total)}</span>}
                      {p?.manual && <span className="text-subtle-foreground">{t("computedNow", { price: fmt.money(p.computed) })}</span>}
                      {p?.manual && (
                        <Button type="button" size="sm" variant="ghost" onClick={() => patch(r.key, { price: null, priceBad: false, priceReset: (r.priceReset ?? 0) + 1 })} data-testid="items-line-reset">
                          {t("backToComputed")}
                        </Button>
                      )}
                    </p>
                    {p?.manual && p.marginPercent < minMargin && (
                      <p className={cn("text-[12px]", p.marginPercent < 0 ? "text-danger" : "text-warning")} data-testid="items-line-low">
                        {p.marginPercent < 0
                          ? t(ownerSaves ? "lineBelowCostOwner" : "lineBelowCost", { loss: fmt.number(Math.abs(p.marginPercent), 1) })
                          : t(ownerSaves ? "lineBelowMinOwner" : "lineBelowMin", { margin: fmt.number(p.marginPercent, 1), min: fmt.number(minMargin, 0) })}
                      </p>
                    )}
                    {r.unclear && <p className="text-[12px] text-warning">{t("unclear")}</p>}
                    {supply && looksInstall(r) && <p className="text-[12px] text-warning" data-testid="items-line-install">{t("lineInstall")}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>


        <section className="grid gap-3 rounded-2xl border border-border bg-surface p-4">
          <p className="text-[14px] font-bold">{t("termsTitle")}</p>
          <div className="field-row grid grid-cols-2 gap-3">
            <Field id="i-days" label={t(supply ? "daysSupply" : "days")}>
              <NumberInput id="i-days" defaultValue={days} onChange={(e) => num(e.target.value, (x) => setDays(Math.round(x)), 1, 365)} suffix={t("daysUnit")} />
            </Field>
            <Field id="i-warranty" label={t("warranty")} hint={t("warrantyZeroHint")}>
              <NumberInput key={`w-${mode}`} id="i-warranty" defaultValue={warranty} onChange={(e) => num(e.target.value, (x) => setWarranty(Math.round(x)), 0, 120)} suffix={t("monthsUnit")} />
            </Field>
          </div>
          <p className="text-[13px] font-bold">{t("paymentsTitle")}</p>
          <ul className="grid gap-2">
            {payments.map((p) => (
              <li key={p.key} className="field-row grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 sm:grid-cols-[2fr_1fr_2fr]" data-testid="items-payment">
                <Field id={`${p.key}-l`} label={t("payLabel")} className="col-span-2 sm:col-span-1">
                  <Input id={`${p.key}-l`} value={p.label} onChange={(e) => setPayments((ps) => ps.map((x) => (x.key === p.key ? { ...x, label: e.target.value } : x)))} />
                </Field>
                <Field id={`${p.key}-p`} label={t("payPercent")} error={p.percent > 0 ? undefined : t("payZero")}>
                  <NumberInput
                    id={`${p.key}-p`}
                    defaultValue={p.percent}
                    suffix="%"
                    onChange={(e) => {
                      // the field shows what is counted: over 100 is cut to 100 while typing (Sara, batch 9)
                      const v = toNumber(e.target.value);
                      if (typeof v === "number" && v > 100) e.target.value = "100";
                      num(e.target.value, (x) => setPayments((ps) => ps.map((y) => (y.key === p.key ? { ...y, percent: x } : y))), 0, 100);
                    }}
                  />
                </Field>
                <Field id={`${p.key}-e`} label={t("payWhen")}
                  action={payments.length > 1 ? <IconButton label={t("removePayment")} onClick={() => setPayments((ps) => ps.filter((x) => x.key !== p.key))} className="size-9 text-danger"><Trash2 /></IconButton> : undefined}>
                  <NativeSelect id={`${p.key}-e`} value={p.event} onChange={(e) => setPayments((ps) => ps.map((x) => (x.key === p.key ? { ...x, event: e.target.value as OrderEvent } : x)))}>
                    {/* the field says «تستحق»: its choices start with «عند …» (Sara, Dec 2026) */}
                    {events.map((ev) => <option key={ev} value={ev}>{t(`on_${eventWord(ev, supply)}` as "on_signing")}</option>)}
                  </NativeSelect>
                </Field>
              </li>
            ))}
          </ul>
          {!supply && !supplyStage && payments.some((p) => p.event === "material_supply") && (
            <p className="text-[12px] text-warning" data-testid="items-no-supply-stage">{t("noSupplyStage")}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {payments.length < 12 && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                // nothing left to share once the total is 100 · the new one takes what is left and a moment not used yet (Sara, batch 9)
                disabled={paySum >= 100 - 0.005}
                onClick={() => {
                  const used = payments.map((x) => x.event);
                  const ev = events.find((e) => e !== "custom" && !used.includes(e)) ?? events[events.length - 1];
                  setPayments((ps) => [...ps, { key: key(), label: t(`pay_${ev}`), percent: Math.round(Math.max(0, 100 - paySum) * 100) / 100, event: ev }]);
                }}
                data-testid="items-add-payment"
              >
                <Plus className="size-4" /> {t("addPayment")}
              </Button>
            )}
            <span className={cn("text-[12px]", Math.abs(paySum - 100) < 0.01 ? "text-muted-foreground" : "text-danger")}>{t(Math.abs(paySum - 100) < 0.01 ? "paySumOk" : "paySum", { n: fmt.number(paySum, Number.isInteger(Math.round(paySum * 100) / 100) ? 0 : 2) })}</span>
          </div>
        </section>

        {termsReset && <p className="text-[12px] text-warning" data-testid="items-sub-terms-reset">{t("subTermsReset")}</p>}
        {/* his payments after the client's: «the client's percentages» reads after them */}
        {subs.length > 0 || issuer ? (
          <ItemsSubCard
            subs={subs}
            stages={shownStages}
            supply={supply}
            pick={subPick}
            onPick={(p) => { setSubPick(p); if (!p) setSubTerms(null); }}
            terms={subTerms}
            onTerms={setSubTerms}
            issuer={issuer}
            termsUnclear={termsUnclear}
            payments={payments}
            stopped={!!sub?.stopped}
            part="pay"
            value={(subVat) => subAgreementValue({ cost: o.cost, vatPercent, subVat, markedCost: rows.filter((r) => r.subVat).reduce((a, r) => a + (r.qty || 0) * (r.cost || 0), 0) })}
            clientAdvance={clientAdvanceOf(o.total, payments)}
          />
        ) : null}
      </div>

      <aside className="grid gap-3 self-start rounded-2xl border-2 border-primary/30 bg-surface p-4 min-[1150px]:sticky min-[1150px]:top-20">
        <p className="text-[14px] font-bold">{quote ? tq("newVersionOf", { number: quote.number }) : tq("newQuote")}</p>
        <div className="field-row grid grid-cols-2 gap-3">
          <Field id="i-margin" label={t("margin")} hint={t("minMargin", { n: minMargin })}>
            <NumberInput id="i-margin" defaultValue={margin} suffix="%" onChange={(e) => num(e.target.value, setMargin, 0, 89)} />
          </Field>
          <Field id="i-cont" label={t("contingency")}>
            <NumberInput id="i-cont" defaultValue={contingency} suffix="%" onChange={(e) => num(e.target.value, setContingency, 0, 50)} />
          </Field>
          <Field id="i-round" label={t("rounding")}>
            <NativeSelect id="i-round" value={String(rounding)} onChange={(e) => setRounding(Number(e.target.value))}>
              {[0.01, 1, 5, 10, 50].map((s) => <option key={s} value={s}>{fmt.number(s, s < 1 ? 2 : 0)}</option>)}
            </NativeSelect>
          </Field>
          <Field id="i-discount" label={tq("discountPercent")} hint={tq("discountHint")}>
            <NumberInput id="i-discount" defaultValue={discount || ""} suffix="%" onChange={(e) => num(e.target.value, setDiscount, 0, 100)} />
          </Field>
        </div>
        <label className="flex min-h-11 items-center gap-3 text-[14px]">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={showModels} onChange={(e) => setShowModels(e.target.checked)} /> {t("showModels")}
        </label>
        {(partners.length > 0 || partner) && (
          <Field id="i-partner" label={tq("partner")} hint={tq("partnerHint")}>
            <NativeSelect id="i-partner" value={partner} onChange={(e) => setPartner(e.target.value)}>
              <option value="">{tq("partnerNone")}</option>
              {partners.filter((m) => m.is_active || m.id === partner).map((m) => (
                <option key={m.id} value={m.id}>{m.commission_percent != null ? tq("partnerOption", { name: m.name, percent: fmt.number(m.commission_percent) }) : m.name}</option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <dl className="grid gap-1 text-[13px]" data-testid="items-summary">
          <div className="flex justify-between"><dt className="text-muted-foreground">{t("sumCost")}</dt><dd>{money(o.cost)}</dd></div>
          {(o.vat > 0 || o.discount > 0) && <div className="flex justify-between" data-testid="items-subtotal"><dt className="text-muted-foreground">{t("sumSubtotal")}</dt><dd>{money(o.subtotal)}</dd></div>}
          {o.discount > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">{tq("discountPercent")}</dt><dd className="whitespace-nowrap">− {money(o.discount)}</dd></div>}
          {o.vat > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">{t("sumVat", { n: vatPercent })}</dt><dd>{money(o.vat)}</dd></div>}
          <div className="flex justify-between font-bold"><dt>{t("sumTotal")}</dt><dd>{money(o.total)}</dd></div>
          {o.commission.amount > 0 && chosen && <div className="flex justify-between text-[12px]"><dt className="text-muted-foreground">{t("sumReward", { name: chosen.name })}</dt><dd>{money(o.commission.amount)}</dd></div>}
          <div className="flex justify-between text-[12px]"><dt className="text-muted-foreground">{t("sumProfit")}</dt><dd>{money(o.net - o.costWithContingency - o.commission.amount)} <span className={cn(o.marginPercent < minMargin && "text-warning")}>({fmt.number(o.marginPercent, 1)}%)</span></dd></div>
        </dl>
        {o.marginPercent < minMargin && o.lines.length > 0 && <p className="text-[12px] text-warning">{t(ownerSaves ? "belowMinOwner" : "belowMin")}</p>}
        {/* lines priced by hand under the minimum: said next to «save» too (Sara, Dec 2026) */}
        {manualBelowMin(o, minMargin).length > 0 && (
          <p className="text-[12px] text-warning" data-testid="items-manual-approval">{t(ownerSaves ? "manualOwner" : "manualNeedsApproval", { n: manualBelowMin(o, minMargin).length })}</p>
        )}
        {o.discount > 0 && <p className="text-[12px] text-warning">{t(ownerSaves ? "discountOwner" : "discountApproval")}</p>}
        <Field id="i-notes" label={tq("notes")} hint={tq("notesHint")}>
          <Textarea id="i-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        </Field>
        {/* supply prices never join the service's items (their costs are supply + install) */}
        {canRemember && !supply && rows.some((r) => !r.itemId) && (
          <label className="flex min-h-11 items-center gap-3 text-[14px]">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {t("remember")}
          </label>
        )}
        {o.problems.length > 0 && <p className="text-[12px] text-danger" data-testid="items-problems">{o.problems.map((p) => t(`problem_${p}`)).join(" · ")}</p>}
        <Button
          loading={pending}
          disabled={o.problems.length > 0 || !termsOk}
          data-testid="items-save"
          onClick={() =>
            run(
              onSave &&
                (() =>
                  onSave({
                    quote_id: quote?.id ?? null,
                    survey_id: survey.id,
                    selection: { ...sel, lines: sel.lines.map((l) => ({ ...l, name: l.name.trim(), model: l.model?.trim() || null, brand: l.brand?.trim() || null })) },
                    discount_percent: discount,
                    notes: notes.trim() || null,
                    marketer_id: partner || null,
                    ...(chosen ? { commission_percent: chosen.commission_percent ?? 0 } : {}),
                    remember: canRemember && !supply && remember,
                    ...(subs.length || issuer ? { subcontractor: subPick, sub_terms: subPick ? subTerms : null } : {}),
                  })),
              { onSuccess: (r) => r.ok && r.data && router.push(`${base}/quotations/${r.data.number}`) },
            )
          }
        >
          {quote ? tq("saveVersion") : tq("saveQuote")}
        </Button>
      </aside>
    </div>
  );
}
