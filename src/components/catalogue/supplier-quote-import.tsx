"use client";
import { AlertTriangle, Check, FileText, PackagePlus, Sparkles, Store } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { useFormatter } from "@/components/formatter-provider";
import { NumberInput, useActionRunner, useListSep, useUnitText } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { shrinkImage } from "@/lib/client/image";
import { cleanSupplierDetails } from "@/lib/catalogue/supplier-details";
import { autoTicked, cleanTradeName, linePrice, specDefaults, vatDigits, type NewPack, type QuoteMatch, type SpecOffer, type SupplierQuoteDraft } from "@/lib/catalogue/supplier-quote";
import { useSpecText } from "./material-detail-view";
import type { ItemsServiceChoice } from "@/lib/items/catalogue-read";
import Link from "next/link";
import { nameKey } from "@/lib/purchases";

/** `supplier` = the one on file (null: a new supplier is made from the document on approval) */
export type QuoteRead = {
  path: string;
  draft: SupplierQuoteDraft;
  matches: QuoteMatch[];
  supplier?: { id: string; name: string; number: string | null; vat?: string | null; active?: boolean } | null;
  /** the document holds service items (cameras, recorders, installation): they belong to a service's items */
  serviceItems?: { verdict: "mixed" | "items"; services: ItemsServiceChoice[]; lines?: string[] };
};
export type QuotePack = { pack_id: string; line: string; brand: string | null; size: number; unit: string; label: string | null; trade_name?: string | null; option?: { gauge_mm: number | null; width_mm: number | null; thickness_mm: number | null } | null };
/** the pick-list value of a line's «add this pack size» offer */
const NEW = "new";
/** the pick-list value of a line's spec offer («spec:0»: set the gauge on ours / a material of that gauge) */
const SPEC = "spec:";
const specIndex = (pack: string) => (pack.startsWith(SPEC) ? Number(pack.slice(SPEC.length)) : -1);
type Row = {
  key: number; include: boolean; description: string; unit: string | null; price: string; pack: string; how: QuoteMatch["how"]; remember: boolean; unclear: boolean; perMeasure: boolean;
  /** a pack size we don't stock yet, of a material we have (picked with `pack = "new"`) */
  newPack?: NewPack;
  /** the price came from the line's total with VAT (true) — else the document's switch says */
  vat?: true | null;
  /** how the price was worked out, and from what quantity */
  from?: "total" | "net" | "printed";
  qty?: number | null;
  /** the maker's own name read on the line (NEWTEX): saved on its brand row when that has none */
  productName?: string | null;
  /** keep that name on the brand row (ticked by itself only when the line / header names that brand) */
  learn?: boolean;
  /** a kg pail on a material kept in litres (or the other way): linked, to be checked */
  unitMismatch?: boolean;
  /** the AI's confidence in its suggestion */
  confidence?: QuoteMatch["confidence"];
  /** a gauge / width / thickness we don't have: our material takes it, or it becomes its own (owner, Dec 2026) */
  specOffers?: SpecOffer[];
  /** a maintenance hatch: the supplier's price is the panel, ours is supplied and fitted */
  supplyOnly?: boolean;
  /** the owner changed this row himself: «confirm all» leaves it as he set it */
  touched?: boolean;
};
/** «confirm all» takes only sure, readable suggestions the owner didn't change (and never remembers names by itself) */
export const bulkConfirmable = (r: Row) => r.how === "ai" && r.confidence === "high" && !!r.pack && !r.perMeasure && !r.unclear && !r.touched && !r.include && !r.unitMismatch;

/**
 * A supplier's price quote → AI draft → the owner's review (owner, Nov 2026): every line with its
 * price and the pack it's for (his saved name, else a guess, else the owner picks), the quote's
 * date and validity, VAT included or not; only ticked lines become his prices. Names are
 * remembered for this supplier so the next quote matches by itself.
 */
export function SupplierQuoteImport({
  supplierId = null,
  supplierName = "",
  supplierVat = null,
  packs,
  read,
  apply,
  sample,
  base = "",
}: {
  /** his page: his id; the suppliers list: none — the document says who (on file, or a new supplier) */
  supplierId?: string | null;
  supplierName?: string;
  /** his VAT number on file (none → his prices are saved without VAT) */
  supplierVat?: string | null;
  packs: QuotePack[];
  read?: (fd: FormData) => Promise<ActionResult<QuoteRead>>;
  apply?: (i: Record<string, unknown>) => Promise<ActionResult<{ count: number; supplier?: string | null }>>;
  sample?: QuoteRead;
  base?: string;
}) {
  const t = useTranslations("catalogue");
  const tc = useTranslations("common");
  const { fmt } = useFormatter();
  const unitText = useUnitText();
  const failure = useFailureText();
  const { run, pending } = useActionRunner();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [doc, setDoc] = React.useState<QuoteRead | null>(null);
  const [rows, setRows] = React.useState<Row[]>([]);
  const [quoteDate, setQuoteDate] = React.useState("");
  const [validUntil, setValidUntil] = React.useState("");
  const [vatIncluded, setVatIncluded] = React.useState(true);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saveVat, setSaveVat] = React.useState(true);
  // from the suppliers list: the supplier found on the document, else a new one with the name / VAT number read
  const [newName, setNewName] = React.useState("");
  const [newVat, setNewVat] = React.useState("");
  // his unified number / address as read (owner, Dec 2026): a new supplier's fields, or filling what his record lacks
  const [newCr, setNewCr] = React.useState("");
  const [newAddress, setNewAddress] = React.useState("");
  const router = useRouter();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  const packText = (k: QuotePack) => `${k.line} · ${k.brand ?? t("genericBrand")}${k.trade_name ? ` «${k.trade_name}»` : ""}${k.option ? specText(k.option).map((x) => ` · ${x}`).join("") : ""} · ${k.label ?? `${fmt.number(k.size, Number.isInteger(k.size) ? 0 : 2)} ${unitText(k.unit)}`}`;
  // a brand we don't carry yet reads «＋ ماركة جديدة …»; the pack as bought (metric) when the AI read it
  const newPackText = (n: NewPack) =>
    t(n.newBrand ? "sqNewBrand" : "sqNewPack", { line: n.line, brand: n.brand ?? t("genericBrand"), size: n.label ?? `${fmt.number(n.size, Number.isInteger(n.size) ? 0 : 2)} ${unitText(n.unit)}` });
  const specText = useSpecText();
  const specOfText = (o: SpecOffer) => specText({ ...o.specs, board_type: o.specs.board_type ?? null }).join(" · ");
  // the option the offer starts from is named with its material («قائم (ستد) · عرض 75 مم»)
  const baseLine = (o: SpecOffer) => [o.line, ...specText(o.baseOption ?? {})].join(" · ");
  const specOfferText = (o: SpecOffer) =>
    t(o.mode === "set" ? "sqSpecSet" : "sqSpecNew", { line: o.mode === "set" ? baseLine(o) : o.line, spec: specOfText(o), brand: o.brand ?? t("genericBrand") });
  // the supplier these prices go to: his page's, the one found on the document, or a new one
  const known = supplierId ? { id: supplierId, name: supplierName, vat: supplierVat, active: true } : (doc?.supplier ?? null);
  const knownVat = known ? (known.vat ?? null) : null;
  const stopped = known?.active === false;
  const typedVat = vatDigits(newVat);
  const typedVatBad = !known && typedVat !== "" && !/^3\d{13}3$/.test(typedVat);
  const typedCr = vatDigits(newCr);
  const typedCrBad = !known && typedCr !== "" && !/^\d{10}$/.test(typedCr);
  const typedAddressBad = !known && newAddress.trim() !== "" && newAddress.trim().length < 4;
  const readDetails = doc ? cleanSupplierDetails(doc.draft) : null;

  const brandNames = React.useMemo(() => [...new Set(packs.map((k) => k.brand).filter((b): b is string => !!b))].map((name) => ({ name })), [packs]);
  const load = (r: QuoteRead) => {
    setDoc(r);
    const unclear = new Set(r.draft.unclear_fields);
    setQuoteDate(r.draft.quote_date && r.draft.quote_date <= today ? r.draft.quote_date : today);
    setValidUntil(r.draft.valid_until ?? "");
    setVatIncluded(r.draft.prices_include_vat ?? true);
    setNewName(r.draft.supplier_name ?? "");
    const readVat = r.draft.supplier_vat ? vatDigits(r.draft.supplier_vat) : "";
    setNewVat(/^3\d{13}3$/.test(readVat) ? readVat : "");
    const det = cleanSupplierDetails(r.draft);
    setNewCr(det.cr_number ?? "");
    setNewAddress(det.address ?? "");
    const specStart = specDefaults(r.matches);
    const built: Row[] = r.draft.lines.map((l, i) => {
        const m = r.matches[i] ?? { packId: null, how: null, choices: [] };
        // the price he pays: the line's total after the discount, with VAT, ÷ its quantity (owner, Dec 2026)
        const p = linePrice(l);
        // a guess / a new pack waits for the owner, and is remembered only once he confirms by picking
        return {
          key: i, include: false, description: l.description, unit: l.unit, price: String(p.price), pack: m.packId ?? (m.newPack ? NEW : specStart[i] ? `${SPEC}${m.specOffers!.findIndex((o) => o.mode === specStart[i])}` : ""), how: m.how, confidence: m.confidence,
          remember: false, unclear: unclear.has(`lines[${i}].price`) || unclear.has(`lines[${i}]`), perMeasure: !!m.perMeasure,
          newPack: m.newPack, vat: p.vatIncluded, from: p.from, qty: l.quantity ?? null, unitMismatch: !!m.unitMismatch, productName: cleanTradeName(l.product_name, brandNames), learn: !!m.learnName,
          specOffers: m.specOffers, supplyOnly: !!m.supplyOnly,
        };
      });
    // a saved name or a known line is ticked by itself — one per pack (colours share its price), never a flagged / unclear one
    const tick = autoTicked(built.map((x, i) => ({ packId: x.pack || null, how: x.how, unitMismatch: x.unitMismatch, unclear: x.unclear || !r.matches[i]?.packId })));
    setRows(built.map((x, i) => ({ ...x, include: tick[i] })));
  };
  const reset = () => (setDoc(null), setRows([]), setErrors({}));
  // a document of service items only: no review here, the owner is sent to the service
  const itemsOnly = doc?.serviceItems?.verdict === "items";

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!read) return sample && load(sample);
    setBusy(true);
    const file = f.type.startsWith("image/") ? await shrinkImage(f) : f;
    const fd = new FormData();
    fd.set("file", file);
    if (supplierId) fd.set("supplier_id", supplierId);
    const r = await settle(() => read(fd));
    setBusy(false);
    if (!r.ok && failure(r.error)) return toast.error(failure(r.error)!);
    if (!r.ok || !r.data) return toast.error(t.has(`sq_${r.ok ? "aiFailed" : r.error}`) ? t(`sq_${r.ok ? "aiFailed" : r.error}`) : t("sq_aiFailed"));
    load(r.data);
  };

  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, touched: true } : r)));
  const offerOf = (r: Row) => r.specOffers?.[specIndex(r.pack)];
  const chosen = rows.filter((r) => r.include && r.pack && !r.perMeasure && Number(r.price) > 0 && (r.pack !== NEW || !!r.newPack) && (!r.pack.startsWith(SPEC) || !!offerOf(r)));
  // the line's own product name, learnt for its brand row when that has none yet
  // offered only where the row has none yet (a new pack's row too), never overwriting
  const canLearn = (r: Row) => !!r.productName && (r.pack === NEW ? !!r.newPack && !r.newPack.named : !!r.pack && !packs.find((k) => k.pack_id === r.pack)?.trade_name);
  const learnsName = (r: Row) => canLearn(r) && !!r.learn;
  const packKey = (r: Row) => {
    const o = offerOf(r);
    return o ? `spec:${o.mode}:${o.baseGroupId}:${JSON.stringify(o.baseOption)}:${JSON.stringify(o.specs)}:${o.brandId ?? (o.newBrand ? nameKey(o.newBrand) : "")}` : oldKey(r);
  };
  const oldKey = (r: Row) => (r.pack === NEW && r.newPack ? `new:${r.newPack.groupId}:${JSON.stringify(r.newPack.option ?? null)}:${r.newPack.brandId ?? (r.newPack.newBrand ? nameKey(r.newPack.newBrand) : "")}:${r.newPack.size}` : r.pack);
  const twice = chosen.length !== new Set(chosen.map(packKey)).size;
  // the document's VAT switch matters only for lines priced without their own total with VAT
  const vatSwitch = rows.some((r) => r.vat !== true && !r.perMeasure);
  const newSupplierOk = (!!known && !stopped) || (!known && newName.trim().length >= 2 && !typedVatBad && !typedCrBad && !typedAddressBad);
  const expired = !!validUntil && validUntil < today;
  // a supplier without a VAT number on file is saved at 0 % VAT: when his quote shows one, say so
  const readVat = doc?.draft.supplier_vat && /^3\d{13}3$/.test(doc.draft.supplier_vat) ? doc.draft.supplier_vat : null;
  const otherName =
    !!supplierId && !!doc?.draft.supplier_name && !nameKey(doc.draft.supplier_name).includes(nameKey(supplierName)) && !nameKey(supplierName).includes(nameKey(doc.draft.supplier_name));
  const unclearField = (f: string) => !!doc?.draft.unclear_fields.includes(f);
  // a supplier on file without a VAT number is saved at 0 % VAT: when his quote carries VAT, say so (and offer the number read)
  const carriesVat = rows.some((r) => r.include && r.vat === true);
  const vatGap = !!known && !knownVat && !!doc && (!!readVat || doc.draft.prices_include_vat === false || carriesVat);
  // a new supplier without a number, on a quote with VAT
  const newVatMissing = !known && typedVat === "" && (carriesVat || doc?.draft.prices_include_vat === false);

  const submit = () =>
    run(
      apply &&
        (() =>
          apply({
            supplier_id: known?.id ?? null,
            new_supplier: known
              ? null
              : { name: newName.trim(), vat_number: typedVat || null, cr_number: typedCr || null, address: newAddress.trim() || null, city: readDetails?.city ?? null },
            // filled on his record only when the document is his (checked again on the server)
            details:
              known && readDetails && (readDetails.cr_number || readDetails.address || readDetails.city)
                ? { ...readDetails, doc_name: doc?.draft.supplier_name ?? null, doc_vat: doc?.draft.supplier_vat ?? null }
                : null,
            path: doc?.path ?? null,
            quote_date: quoteDate,
            valid_until: validUntil || null,
            vat_included: vatIncluded,
            set_vat_number: vatGap && readVat && saveVat ? readVat : null,
            lines: chosen.map((r) => ({
              pack_id: r.pack === NEW || offerOf(r) ? null : r.pack,
              spec: offerOf(r)
                ? { mode: offerOf(r)!.mode, base_group_id: offerOf(r)!.baseGroupId, base_option: offerOf(r)!.baseOption, ...offerOf(r)!.specs, brand_id: offerOf(r)!.brandId, new_brand: offerOf(r)!.newBrand ?? null }
                : null,
              new_pack:
                r.pack === NEW && r.newPack
                  ? { group_id: r.newPack.groupId, brand_id: r.newPack.brandId, new_brand: r.newPack.newBrand ?? null, size: r.newPack.size, label: r.newPack.label ?? null, ...(r.newPack.option ? { option: r.newPack.option } : {}) }
                  : null,
              price: Number(r.price),
              vat_included: r.vat ?? null,
              trade_name: learnsName(r) ? r.productName : null,
              alias: r.remember ? r.description : null,
            })),
          })),
      {
        onSuccess: (res) => {
          setOpen(false);
          reset();
          // from the suppliers list: open the supplier the prices went to
          const number = res.ok ? (res.data as { supplier?: string | null } | undefined)?.supplier : null;
          if (!supplierId && number) router.push(`${base}/catalogue/suppliers/${encodeURIComponent(number)}`);
        },
        onFieldErrors: setErrors,
      },
    );

  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Sparkles /> {t("sqButton")}
      </Button>
      <Dialog open={open} onOpenChange={(v) => (setOpen(v), v || reset())}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{supplierId ? t("sqTitle", { name: supplierName }) : t("sqTitleAny")}</DialogTitle>
            <DialogDescription>{t("sqHint")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4">
            {!doc ? (
              <Button variant="secondary" asChild disabled={busy}>
                <label className="cursor-pointer justify-self-start">
                  <FileText /> {busy ? t("sqReading") : t("sqPick")}
                  <input type="file" accept="application/pdf,image/*" className="sr-only" disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
                </label>
              </Button>
            ) : itemsOnly ? (
              <ServiceItemsNotice verdict="items" services={doc.serviceItems!.services} base={base} />
            ) : (
              <>
                {doc.serviceItems && <ServiceItemsNotice verdict="mixed" services={doc.serviceItems.services} lines={doc.serviceItems.lines} base={base} />}
                <div className="field-row grid gap-4 sm:grid-cols-3">
                  <Field id="sq-date" label={t("sqDate")} hint={unclearField("quote_date") ? t("sqCheckThis") : undefined} error={errors.quote_date ? t("futureDate") : undefined}>
                    <Input type="date" value={quoteDate} max={today} onChange={(e) => setQuoteDate(e.target.value)} dir="ltr" />
                  </Field>
                  <Field id="sq-valid" label={t("sqValid")} optional={tc("optional")} hint={expired ? t("sqValidPast") : unclearField("valid_until") ? t("sqCheckThis") : undefined} error={errors.valid_until ? t("sqValidBefore") : undefined}>
                    <Input type="date" value={validUntil} min={quoteDate} onChange={(e) => setValidUntil(e.target.value)} dir="ltr" />
                  </Field>
                  {vatSwitch ? (
                    <Field id="sq-vat" label={t("vatIncluded")} hint={doc.draft.prices_include_vat == null || unclearField("prices_include_vat") ? t("sqVatUnknown") : undefined}>
                      <Switch checked={vatIncluded} onCheckedChange={setVatIncluded} aria-label={t("vatIncluded")} />
                    </Field>
                  ) : (
                    <Field id="sq-vat" label={t("vatIncluded")} hint={t("sqVatFromTotals")}>
                      <Badge tone="success" className="justify-self-start">{t("sqYes")}</Badge>
                    </Field>
                  )}
                </div>
                {!supplierId && (
                  <div className="grid gap-3 rounded-xl border border-border px-3 py-3 text-[13px]" data-testid="quote-supplier">
                    {known ? (
                      stopped ? (
                        <p className="flex gap-2 rounded-xl bg-warning-soft px-3 py-2" data-testid="quote-supplier-stopped">
                          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("sqSupplierStopped", { name: known.name })}
                        </p>
                      ) : (
                        <p className="flex items-center gap-2">
                          <Store className="size-4 shrink-0 text-muted-foreground" /> {t("sqSupplierKnown", { name: known.name })}
                        </p>
                      )
                    ) : (
                      <>
                        <p className="flex items-center gap-2 font-medium">
                          <Store className="size-4 shrink-0 text-muted-foreground" /> {t("sqSupplierNew")}
                        </p>
                        <div className="field-row grid gap-3 sm:grid-cols-2">
                          <Field id="sq-new-name" label={t("supplierName")} error={newName.trim().length < 2 ? t("sqSupplierNameNeeded") : undefined}>
                            <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={160} />
                          </Field>
                          <Field id="sq-new-vat" label={t("vatNumberShort")} optional={tc("optional")} error={typedVatBad ? t("sqVatBad") : undefined} hint={newVatMissing ? t("sqVatMissing") : undefined}>
                            <Input value={newVat} onChange={(e) => setNewVat(vatDigits(e.target.value).slice(0, 15))} dir="ltr" inputMode="numeric" />
                          </Field>
                          <Field id="sq-new-cr" label={t("sqCrLabel")} optional={tc("optional")} error={typedCrBad ? t("sqCrBad") : undefined}>
                            <Input value={newCr} onChange={(e) => setNewCr(vatDigits(e.target.value).slice(0, 10))} dir="ltr" inputMode="numeric" />
                          </Field>
                          <Field id="sq-new-address" label={t("sqAddressLabel")} optional={tc("optional")} error={typedAddressBad ? t("sqAddressBad") : undefined}>
                            <Input value={newAddress} onChange={(e) => setNewAddress(e.target.value)} maxLength={300} />
                          </Field>
                        </div>
                      </>
                    )}
                  </div>
                )}
                {known && !stopped && readDetails && (readDetails.cr_number || readDetails.address) && !otherName && (
                  <p className="rounded-xl bg-surface-sunken px-3 py-2 text-[13px] text-muted-foreground" data-testid="quote-supplier-details">
                    {t("sqSupplierDetails", { details: [readDetails.cr_number && t("sqCr", { n: readDetails.cr_number }), readDetails.address].filter(Boolean).join(" · ") })}
                  </p>
                )}
                {otherName && (
                  <p className="flex gap-2 rounded-xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="quote-other-supplier">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("sqOtherSupplier", { read: doc.draft.supplier_name!, name: supplierName })}
                  </p>
                )}
                {vatGap && (
                  <div className="grid gap-2 rounded-xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="quote-vat-gap">
                    <p className="flex gap-2">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("sqVatGap")}
                    </p>
                    {readVat && (
                      <label className="flex items-center gap-2 ps-6">
                        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={saveVat} onChange={(e) => setSaveVat(e.target.checked)} />
                        {t("sqSaveVat", { vat: readVat })}
                      </label>
                    )}
                  </div>
                )}
                {doc.draft.unclear_fields.length > 0 && (
                  <p className="flex gap-2 rounded-xl bg-warning-soft px-3 py-2 text-[13px]">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("sqUnclear")}
                  </p>
                )}
                {/* the AI's suggestions wait for the owner: one tap confirms all of them (and remembers his names) */}
                {rows.some(bulkConfirmable) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-info-soft px-3 py-2 text-[13px]" data-testid="quote-ai-suggestions">
                    <span>{t("sqAiHint", { n: rows.filter(bulkConfirmable).length })}</span>
                    <Button size="sm" variant="secondary" onClick={() => setRows((rs) => rs.map((r) => (bulkConfirmable(r) ? { ...r, include: true } : r)))}>
                      <Check /> {t("sqAiApproveAll")}
                    </Button>
                  </div>
                )}
                {rows.length === 0 ? (
                  <p className="text-[14px] text-muted-foreground">{t("sqNoLines")}</p>
                ) : (
                  <ul className="divide-y divide-border rounded-2xl border border-border" data-testid="quote-lines">
                    {rows.map((r) => (
                      <li key={r.key} className={`grid gap-2 px-3 py-3 ${r.unclear ? "bg-warning-soft/40" : ""}`}>
                        <label className="flex min-w-0 items-start gap-2 text-[14px]">
                          <input
                            type="checkbox"
                            className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
                            checked={r.include}
                            disabled={!r.pack || r.perMeasure}
                            onChange={(e) => set(r.key, { include: e.target.checked })}
                            aria-label={r.description}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="font-medium">{r.description}</span>
                            {r.unit && <span className="text-[12px] text-muted-foreground"> · {r.unit}</span>}
                            {r.how === "trade" && (
                              <Badge tone="success" className="ms-2">
                                <Check className="size-3" /> {t("sqKnown")}
                              </Badge>
                            )}
                            {r.how === "saved" && (
                              <Badge tone="success" className="ms-2">
                                <Check className="size-3" /> {t("sqSaved")}
                              </Badge>
                            )}
                            {r.how === "guess" && (
                              <Badge tone="info" className="ms-2">
                                {t("sqGuess")}
                              </Badge>
                            )}
                            {r.how === "ai" && (
                              <Badge tone="info" className="ms-2">
                                <Sparkles className="size-3" /> {t("sqAi")}
                              </Badge>
                            )}
                            {r.pack === NEW && r.newPack && (
                              <Badge tone="info" className="ms-2">
                                <PackagePlus className="size-3" /> {t(r.newPack.newBrand ? "sqNewBrandBadge" : "sqNewPackBadge")}
                              </Badge>
                            )}
                          </span>
                        </label>
                        {r.perMeasure && <p className="ps-7 text-[12px] text-warning">{t("sqPerMeasure")}</p>}
                        {r.unitMismatch && r.pack && r.pack !== NEW && <p className="ps-7 text-[12px] text-warning">{t("sqUnitMismatch")}</p>}
                        {r.supplyOnly && r.pack && <p className="ps-7 text-[12px] text-warning">{t("sqSupplyOnly")}</p>}
                        {offerOf(r) && (
                          <p className="ps-7 text-[12px] text-muted-foreground" data-testid="spec-hint">
                            {t(offerOf(r)!.mode === "set" ? "sqSpecSetHint" : "sqSpecNewHint", { line: offerOf(r)!.mode === "set" ? baseLine(offerOf(r)!) : offerOf(r)!.line, spec: specOfText(offerOf(r)!) })}
                          </p>
                        )}
                        {!r.perMeasure && <div className="field-row grid gap-3 ps-7 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                          <Field id={`sq-pack-${r.key}`} label={t("sqPack")}>
                            <NativeSelect value={r.pack} onChange={(e) => set(r.key, { pack: e.target.value, include: !!e.target.value, how: null, remember: true, unitMismatch: false, learn: false })}>
                              <option value="">{t("sqNoPack")}</option>
                              {r.newPack && <option value={NEW}>{newPackText(r.newPack)}</option>}
                              {r.specOffers?.map((o, i) => (
                                <option key={`${SPEC}${i}`} value={`${SPEC}${i}`}>
                                  {specOfferText(o)}
                                </option>
                              ))}
                              {packs.map((k) => (
                                <option key={k.pack_id} value={k.pack_id}>
                                  {packText(k)}
                                </option>
                              ))}
                            </NativeSelect>
                          </Field>
                          <Field
                            id={`sq-price-${r.key}`}
                            label={t("price")}
                            hint={r.from === "total" && r.qty ? t("sqPriceFromTotal", { qty: fmt.number(r.qty) }) : r.from === "net" && r.qty ? t("sqPriceFromNet", { qty: fmt.number(r.qty) }) : undefined}
                          >
                            {/* typing his own price: it then follows the document's VAT switch */}
                            <NumberInput value={r.price} onChange={(e) => set(r.key, { price: e.target.value, vat: null, from: "printed" })} suffix={t("sar")} />
                          </Field>
                        </div>}
                        {r.pack === NEW && r.newPack && <p className="ps-7 text-[12px] text-muted-foreground">{t(r.newPack.newBrand ? "sqNewBrandHint" : "sqNewPackHint")}</p>}
                        {r.pack === NEW && r.newPack?.sizeDiffers && (
                          <p className="ps-7 text-[12px] text-warning" data-testid="quote-size-differs">
                            {t("sqSizeDiffers", { size: `${fmt.number(r.newPack.size, Number.isInteger(r.newPack.size) ? 0 : 2)} ${unitText(r.newPack.unit)}` })}
                          </p>
                        )}
                        {r.pack && !r.perMeasure && canLearn(r) && (
                          <label className="flex items-center gap-2 ps-7 text-[12px] text-muted-foreground" data-testid="quote-trade-name">
                            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={!!r.learn} onChange={(e) => set(r.key, { learn: e.target.checked })} />
                            {t("sqTradeLearn", { name: r.productName! })}
                          </label>
                        )}
                        {r.pack && !r.perMeasure && r.how !== "saved" && r.how !== "trade" && (
                          <label className="flex items-center gap-2 ps-7 text-[12px] text-muted-foreground">
                            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={r.remember} onChange={(e) => set(r.key, { remember: e.target.checked })} />
                            {t("sqRemember")}
                          </label>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {twice && <p className="text-[13px] text-danger">{t("sqTwice")}</p>}
              </>
            )}
          </DialogBody>
          {doc && (
            <DialogFooter>
              <Button variant="ghost" onClick={reset}>
                {t("sqOther")}
              </Button>
              {!itemsOnly && (
                <Button loading={pending} disabled={!chosen.length || twice || !quoteDate || !newSupplierOk} onClick={submit}>
                  <Check /> {t("sqApply", { n: fmt.number(chosen.length) })}
                </Button>
              )}
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * A supplier quote that holds devices / installation (cameras, recorders…): those lines are a
 * service's items, not materials — say so and open the service with its reader ready.
 */
function ServiceItemsNotice({ verdict, services, lines = [], base }: { verdict: "mixed" | "items"; services: ItemsServiceChoice[]; lines?: string[]; base: string }) {
  const t = useTranslations("catalogue");
  const listSep = useListSep();
  return (
    <div className="grid gap-3 rounded-xl bg-warning-soft px-3 py-3 text-[13px]" data-testid="quote-service-items" data-verdict={verdict}>
      <p className="flex gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t(verdict === "items" ? "sqServiceItems" : "sqServiceItemsMixed")}
      </p>
      {lines.length > 0 && <p className="ps-6" data-testid="quote-service-lines">{t("sqServiceItemsLines", { lines: lines.join(listSep) })}</p>}
      {services.length === 0 ? (
        <p className="ps-6">
          {t("sqServiceItemsNone")}{" "}
          <Link href={`${base}/catalogue/services`} className="font-semibold text-primary underline-offset-2 hover:underline">{t("sqServiceItemsServices")}</Link>
        </p>
      ) : (
        <div className="flex flex-wrap gap-2 ps-6">
          {services.map((s) => (
            <Button key={s.code} size="sm" variant="secondary" asChild>
              <Link
                href={`${base}/catalogue/services/${encodeURIComponent(s.code)}?read=1`}
                data-testid="quote-service-link"
                // a mixed quote keeps its materials' review open here
                {...(verdict === "mixed" ? { target: "_blank", rel: "noopener" } : {})}
              >
                {t("sqServiceItemsOpen", { name: s.name })}
                {!s.active && <Badge tone="warning">{t("inactive")}</Badge>}
              </Link>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
