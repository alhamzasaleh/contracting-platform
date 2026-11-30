"use client";
import { AlertTriangle, Check, FileText, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { useFormatter } from "@/components/formatter-provider";
import { NumberInput, useActionRunner, useUnitText } from "@/components/forms/form-kit";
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
import type { SupplierQuoteDraft, QuoteMatch } from "@/lib/catalogue/supplier-quote";
import { nameKey } from "@/lib/purchases";

export type QuoteRead = { path: string; draft: SupplierQuoteDraft; matches: QuoteMatch[] };
export type QuotePack = { pack_id: string; line: string; brand: string | null; size: number; unit: string; label: string | null };
type Row = {
  key: number; include: boolean; description: string; unit: string | null; price: string; pack: string; how: QuoteMatch["how"]; remember: boolean; unclear: boolean; perMeasure: boolean;
  /** the AI's confidence in its suggestion */
  confidence?: QuoteMatch["confidence"];
  /** the owner changed this row himself: «confirm all» leaves it as he set it */
  touched?: boolean;
};
/** «confirm all» takes only sure, readable suggestions the owner didn't change (and never remembers names by itself) */
export const bulkConfirmable = (r: Row) => r.how === "ai" && r.confidence === "high" && !!r.pack && !r.perMeasure && !r.unclear && !r.touched && !r.include;

/**
 * A supplier's price quote → AI draft → the owner's review (owner, Nov 2026): every line with its
 * price and the pack it's for (his saved name, else a guess, else the owner picks), the quote's
 * date and validity, VAT included or not; only ticked lines become his prices. Names are
 * remembered for this supplier so the next quote matches by itself.
 */
export function SupplierQuoteImport({
  supplierId,
  supplierName,
  supplierVat,
  packs,
  read,
  apply,
  sample,
}: {
  supplierId: string;
  supplierName: string;
  /** his VAT number on file (none → his prices are saved without VAT) */
  supplierVat: string | null;
  packs: QuotePack[];
  read?: (fd: FormData) => Promise<ActionResult<QuoteRead>>;
  apply?: (i: Record<string, unknown>) => Promise<ActionResult<{ count: number }>>;
  sample?: QuoteRead;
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
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  const packText = (k: QuotePack) => `${k.line} — ${k.brand ?? t("genericBrand")} · ${k.label ?? `${fmt.number(k.size, Number.isInteger(k.size) ? 0 : 2)} ${unitText(k.unit)}`}`;

  const load = (r: QuoteRead) => {
    setDoc(r);
    const unclear = new Set(r.draft.unclear_fields);
    setQuoteDate(r.draft.quote_date && r.draft.quote_date <= today ? r.draft.quote_date : today);
    setValidUntil(r.draft.valid_until ?? "");
    setVatIncluded(r.draft.prices_include_vat ?? true);
    setRows(
      r.draft.lines.map((l, i) => {
        const m = r.matches[i] ?? { packId: null, how: null, choices: [] };
        // only a saved name is ticked by itself; a guess waits for the owner, and is remembered only once he confirms by picking
        return { key: i, include: m.how === "saved", description: l.description, unit: l.unit, price: String(l.price), pack: m.packId ?? "", how: m.how, confidence: m.confidence, remember: false, unclear: unclear.has(`lines[${i}].price`) || unclear.has(`lines[${i}]`), perMeasure: !!m.perMeasure };
      }),
    );
  };
  const reset = () => (setDoc(null), setRows([]), setErrors({}));

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!read) return sample && load(sample);
    setBusy(true);
    const file = f.type.startsWith("image/") ? await shrinkImage(f) : f;
    const fd = new FormData();
    fd.set("file", file);
    fd.set("supplier_id", supplierId);
    const r = await settle(() => read(fd));
    setBusy(false);
    if (!r.ok && failure(r.error)) return toast.error(failure(r.error)!);
    if (!r.ok || !r.data) return toast.error(t.has(`sq_${r.ok ? "aiFailed" : r.error}`) ? t(`sq_${r.ok ? "aiFailed" : r.error}`) : t("sq_aiFailed"));
    load(r.data);
  };

  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, touched: true } : r)));
  const chosen = rows.filter((r) => r.include && r.pack && !r.perMeasure && Number(r.price) > 0);
  const twice = chosen.length !== new Set(chosen.map((r) => r.pack)).size;
  const expired = !!validUntil && validUntil < today;
  // a supplier without a VAT number on file is saved at 0 % VAT: when his quote shows one, say so
  const readVat = doc?.draft.supplier_vat && /^3\d{13}3$/.test(doc.draft.supplier_vat) ? doc.draft.supplier_vat : null;
  const otherName =
    !!doc?.draft.supplier_name && !nameKey(doc.draft.supplier_name).includes(nameKey(supplierName)) && !nameKey(supplierName).includes(nameKey(doc.draft.supplier_name));
  const unclearField = (f: string) => !!doc?.draft.unclear_fields.includes(f);
  const vatGap = !supplierVat && !!doc && (!!readVat || doc.draft.prices_include_vat === false);

  const submit = () =>
    run(
      apply &&
        (() =>
          apply({
            supplier_id: supplierId,
            path: doc?.path ?? null,
            quote_date: quoteDate,
            valid_until: validUntil || null,
            vat_included: vatIncluded,
            set_vat_number: vatGap && readVat && saveVat ? readVat : null,
            lines: chosen.map((r) => ({ pack_id: r.pack, price: Number(r.price), alias: r.remember ? r.description : null })),
          })),
      { onSuccess: () => (setOpen(false), reset()), onFieldErrors: setErrors },
    );

  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Sparkles /> {t("sqButton")}
      </Button>
      <Dialog open={open} onOpenChange={(v) => (setOpen(v), v || reset())}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("sqTitle", { name: supplierName })}</DialogTitle>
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
            ) : (
              <>
                <div className="field-row grid gap-4 sm:grid-cols-3">
                  <Field id="sq-date" label={t("sqDate")} hint={unclearField("quote_date") ? t("sqCheckThis") : undefined} error={errors.quote_date ? t("futureDate") : undefined}>
                    <Input type="date" value={quoteDate} max={today} onChange={(e) => setQuoteDate(e.target.value)} dir="ltr" />
                  </Field>
                  <Field id="sq-valid" label={t("sqValid")} optional={tc("optional")} hint={expired ? t("sqValidPast") : unclearField("valid_until") ? t("sqCheckThis") : undefined} error={errors.valid_until ? t("sqValidBefore") : undefined}>
                    <Input type="date" value={validUntil} min={quoteDate} onChange={(e) => setValidUntil(e.target.value)} dir="ltr" />
                  </Field>
                  <Field id="sq-vat" label={t("vatIncluded")} hint={doc.draft.prices_include_vat == null || unclearField("prices_include_vat") ? t("sqVatUnknown") : undefined}>
                    <Switch checked={vatIncluded} onCheckedChange={setVatIncluded} aria-label={t("vatIncluded")} />
                  </Field>
                </div>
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
                          </span>
                        </label>
                        {r.perMeasure && <p className="ps-7 text-[12px] text-warning">{t("sqPerMeasure")}</p>}
                        {!r.perMeasure && <div className="field-row grid gap-3 ps-7 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                          <Field id={`sq-pack-${r.key}`} label={t("sqPack")}>
                            <NativeSelect value={r.pack} onChange={(e) => set(r.key, { pack: e.target.value, include: !!e.target.value, how: null, remember: true })}>
                              <option value="">{t("sqNoPack")}</option>
                              {packs.map((k) => (
                                <option key={k.pack_id} value={k.pack_id}>
                                  {packText(k)}
                                </option>
                              ))}
                            </NativeSelect>
                          </Field>
                          <Field id={`sq-price-${r.key}`} label={t("price")}>
                            <NumberInput value={r.price} onChange={(e) => set(r.key, { price: e.target.value })} suffix={t("sar")} />
                          </Field>
                        </div>}
                        {r.pack && !r.perMeasure && r.how !== "saved" && (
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
              <Button loading={pending} disabled={!chosen.length || twice || !quoteDate} onClick={submit}>
                <Check /> {t("sqApply", { n: fmt.number(chosen.length) })}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
