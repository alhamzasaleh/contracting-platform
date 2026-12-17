"use client";
/**
 * His credit note (piece 5ج-2): the line saying one is expected (with «تسجيل إشعاره الدائن» and a WhatsApp ask),
 * the dialog recording it on one of his invoices, and its line among his movements (removable with a reason).
 * The database records it (record_sub_credit_note) and checks every limit again. It lowers our input VAT
 * only: his balance, the bank and the project's cost never move.
 */
import { AlertTriangle, MoreHorizontal, Paperclip, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DocNo } from "@/components/doc-no";
import { ProofPicker, proofBody } from "@/components/finance/proof-picker";
import { FormDialog, NumberInput, useActionRunner } from "@/components/forms/form-kit";
import { useFormatter } from "@/components/formatter-provider";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-action";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { WhatsAppButton } from "@/components/whatsapp-button";
import type { ActionResult } from "@/lib/actions";
import type { SubAgreementView, SubCreditNote } from "@/lib/data/subcontractors";
import { creditInvoices, creditPrefill, creditVatFits } from "@/lib/subcontractors/credit-notes";
import { toNumber } from "@/lib/validation/numbers";
import { cn, ltr } from "@/lib/utils";

/** a document number that never breaks at its hyphen, isolated LTR (Sara, 5ج-2: «F-\n1207») */
const nowrapLtr = (x: string) => ltr(x.replace(/-/g, "\u2060-\u2060"));

export type CreditActions = {
  record: (i: Record<string, unknown>) => Promise<ActionResult>;
  recordFile?: (fd: FormData) => Promise<ActionResult>;
  remove?: (i: { id: string; reason: string }) => Promise<ActionResult>;
};

const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);
const todayRiyadh = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
const cents = (v: string) => v.trim() !== "" && Math.round(num(v) * 100) / 100 !== num(v);

/** «ينتظر إشعاره الدائن: ضريبة 45.00 على فاتورته F-1207» + record + ask on WhatsApp (only when one is expected) */
export function CreditDueLine({ g, sub, project, orgName, buyer, rate, actions, primary = false }: {
  g: SubAgreementView; sub: { name: string; phone: string | null }; project: string; orgName: string; rate: number;
  /** our legal name and VAT number, for his note (Sara, 5ج-2) */ buyer?: { legal: string; vat: string | null };
  /** finance.manage only */ actions?: CreditActions;
  /** the page's one clay step (Sara, 5ج-2) */ primary?: boolean;
}) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const [open, setOpen] = React.useState(false);
  const due = g.credit_due;
  if (!due) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="credit-due">
      <AlertTriangle className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 basis-[calc(100%-2rem)]">
        {t("creditDue", { vat: fmt.money(due.vat), invoice: nowrapLtr(due.invoice_number) })}
      </span>
      {/* recording it first, asking him after (Sara, 5ج-2); what it moves is said once, in the dialog */}
      {actions && (
        <Button size="sm" variant={primary ? "primary" : "secondary"} onClick={() => setOpen(true)} data-testid="credit-record">
          {t("creditRecord")}
        </Button>
      )}
      <WhatsAppButton
        phone={sub.phone}
        label={t("creditAskButton")}
        text={t("waCreditAsk", { name: sub.name, invoice: ltr(due.invoice_number), vat: fmt.money(due.vat), net: fmt.money(due.net), total: fmt.money(Math.round((due.net + due.vat) * 100) / 100), project, org: buyer?.vat ? `${t("waCreditBuyer", { legal: buyer.legal, vat: ltr(buyer.vat) }).trimStart()}\n${orgName}` : orgName })}
      />
      {open && actions && <CreditNoteDialog g={g} who={sub.name} rate={rate} onClose={() => setOpen(false)} actions={actions} />}
    </div>
  );
}

export function CreditNoteDialog({ g, who, rate, onClose, actions }: {
  g: SubAgreementView; who: string; rate: number; onClose: () => void; actions: CreditActions;
}) {
  const t = useTranslations("subs");
  const te = useTranslations("errors");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const due = g.credit_due!;
  const invoices = creditInvoices(g.payments, g.credit_notes);
  const start = creditPrefill(due, rate);
  const [todayNow] = React.useState(todayRiyadh);
  const [key] = React.useState(() => crypto.randomUUID());
  const [payment, setPayment] = React.useState(invoices.some((p) => p.id === due.payment_id) ? due.payment_id : (invoices[0]?.id ?? ""));
  const [number, setNumber] = React.useState("");
  const [date, setDate] = React.useState(todayNow);
  const [net, setNet] = React.useState(start.net.toFixed(2));
  const [vat, setVat] = React.useState(start.vat.toFixed(2));
  const [file, setFile] = React.useState<File | null>(null);
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const inv = invoices.find((p) => p.id === payment);
  const invDay = inv ? (inv.invoice_date ?? inv.paid_on) : null;
  const vNet = num(net);
  const vVat = num(vat);
  const overExpected = vVat > due.vat + 0.005;
  const overInvoice = !!inv && vVat > inv.left + 0.005;
  const badRate = vNet > 0 && vVat > 0 && !creditVatFits(vNet, vVat, rate);
  const future = !!date && date > todayNow;
  const beforeInvoice = !!date && !!invDay && date < invDay;
  const send = async () => {
    const body = { key, agreement_id: g.id, payment_id: payment, number: number.trim(), note_date: date, net: vNet, vat: vVat };
    if (!file || !actions.recordFile) return actions.record(body);
    const blob = await proofBody(file);
    if (!(blob instanceof Blob)) return blob;
    const fd = new FormData();
    for (const [k, v] of Object.entries(body)) fd.set(k, String(v));
    fd.set("file", blob);
    return actions.recordFile(fd);
  };
  const err = (k: string) => (errs[k] ? te(errs[k] as "invalid") : undefined);
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("creditTitle")}
      description={<>{who}<br />{t("creditExpected", { vat: fmt.money(due.vat), invoice: ltr(due.invoice_number) })}</>}
      pending={pending}
      submitLabel={t("creditSave")}
      submitDisabled={!payment || !number.trim() || !date || future || beforeInvoice || !(vNet > 0) || !(vVat > 0) || overExpected || overInvoice || badRate || cents(net) || cents(vat)}
      noAutoFocus
      onSubmit={() => run(send, { onSuccess: onClose, onFieldErrors: setErrs })}
    >
      <Field id="cn-inv" label={t("creditInvoice")} error={err("payment_id")}>
        {/* one invoice: said, not a list cut on a phone (Sara, 5ج-2) */}
        {invoices.length === 1 ? (
          <p className="text-[14px]" data-testid="credit-invoice-one">
            <span className="whitespace-nowrap">{ltr(invoices[0].invoice_number ?? "")}</span> · <DocNo>{invoices[0].number}</DocNo> · {t("creditInvoiceLeft", { vat: fmt.money(invoices[0].left) })}
          </p>
        ) : (
          <NativeSelect id="cn-inv" value={payment} onChange={(e) => setPayment(e.target.value)} data-testid="credit-invoice">
            {invoices.map((p) => (
              <option key={p.id} value={p.id}>{ltr(p.invoice_number ?? "")} · {ltr(p.number)} · {t("creditInvoiceLeft", { vat: fmt.money(p.left) })}</option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <div className="field-row grid gap-4 sm:grid-cols-2">
        {/* «تسجيل الإشعار» waits for it: said under the field, never a silent disabled button (Sara, 5ج-2 round 2) */}
        <Field id="cn-no" label={t("creditNumber")} hint={number.trim() ? undefined : t("creditNumberHint")} error={err("number")}>
          <Input id="cn-no" value={number} maxLength={40} dir="ltr" onChange={(e) => setNumber(e.target.value)} data-testid="credit-number" />
        </Field>
        <Field id="cn-d" label={t("creditDate")} error={future ? te("futureDate") : beforeInvoice ? t("creditBeforeInvoice", { date: fmt.date(invDay!) }) : err("note_date")}>
          <Input id="cn-d" type="date" value={date} min={invDay ?? undefined} max={todayNow} onChange={(e) => setDate(e.target.value)} data-testid="credit-date" />
        </Field>
      </div>
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id="cn-net" label={t("creditNet")} error={cents(net) ? te("number") : undefined}>
          <NumberInput id="cn-net" value={net} onChange={(e) => setNet(e.target.value)} data-testid="credit-net" />
        </Field>
        <Field
          id="cn-vat"
          label={t("creditVat")}
          error={
            overExpected ? t("creditOverExpected", { amount: fmt.money(due.vat) })
            : overInvoice ? t("creditOverInvoice", { amount: fmt.money(inv!.left) })
            : badRate ? t("creditVatMismatch", { rate: fmt.number(rate), vat: fmt.money(Math.round(vNet * rate) / 100) })
            : cents(vat) ? te("number") : err("vat")
          }
        >
          <NumberInput id="cn-vat" value={vat} onChange={(e) => setVat(e.target.value)} data-testid="credit-vat" />
        </Field>
      </div>
      <p className="text-[13px]" data-testid="credit-total">{t("creditTotal", { amount: fmt.money(Math.round((vNet + vVat) * 100) / 100) })}</p>
      {actions.recordFile && <ProofPicker id="cn-f" file={file} onChange={setFile} label={t("creditFile")} hint={t("creditFileHint")} button={t("creditFileButton")} />}
      <p className="text-[13px] text-muted-foreground">{t("creditNoBalance")}</p>
    </FormDialog>
  );
}

/** One note among his movements: «إشعاره الدائن CN-0042 · على فاتورته F-1207 · 345.00، منها ضريبة 45.00». */
export function CreditNoteLine({ c, canSeeFile, remove }: {
  c: SubCreditNote; canSeeFile: boolean; /** finance.manage */ remove?: (i: { id: string; reason: string }) => Promise<ActionResult>;
}) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-1" data-testid="credit-line">
      <span className="min-w-0 basis-full sm:basis-0 sm:flex-1">
        <span className="whitespace-nowrap">{fmt.date(c.date)}</span> · {t("creditMove")} <bdi dir="ltr" className="whitespace-nowrap">{c.number}</bdi>
        {c.invoice_number && <> · {t("creditOn", { invoice: nowrapLtr(c.invoice_number) })}</>}
        {c.file && canSeeFile && (
          <a href={`/api/sub-credit-notes/${c.id}`} target="_blank" rel="noreferrer" className="ms-1.5 inline-flex items-center gap-0.5 font-semibold text-foreground underline pointer-coarse:min-h-11" data-testid="credit-file">
            <Paperclip className="size-3" aria-hidden /> {t("creditFileOpen")}
          </a>
        )}
        <span className="block text-muted-foreground">
          {t("creditVatOf", { total: fmt.money(Math.round((c.net + c.vat) * 100) / 100), vat: fmt.money(c.vat) })}
        </span>
        {c.removed && (
          <>
            {/* 12 px and the darker red: AA on its soft ground (Sara, 5ج-2) */}
            <span className="ms-1.5 rounded-full px-2 py-0.5 text-[12px] font-bold text-danger ring-1 ring-danger/40 bg-surface" data-testid="credit-removed">{t("creditRemoved")}</span>
            <span className="block text-muted-foreground"><bdi>{t("creditRemovedBy", { date: fmt.date(c.removed_on ?? c.date), reason: c.removed_reason ?? "" })}</bdi></span>
          </>
        )}
        {!c.removed && c.closedQuarter && <span className="block text-[12px] text-muted-foreground">{t("creditClosed")}</span>}
      </span>
      <span className="ms-auto flex items-center gap-1">
        {/* his balance never moves: the column says the VAT it lowers, muted; a removed one strikes the amount only (Sara) */}
        <span className="text-end whitespace-nowrap text-muted-foreground">
          {t("creditVatWord")}{" "}
          <span className={cn("font-latin tabular-nums", c.removed && "line-through")}>{"−\u00a0"}{fmt.money(c.vat)}</span>
        </span>
        {!c.removed && remove && !c.closedQuarter ? <RemoveCredit c={c} remove={remove} /> : remove ? <span className="w-11 pointer-fine:w-9" aria-hidden /> : null}
      </span>
    </li>
  );
}

function RemoveCredit({ c, remove }: { c: SubCreditNote; remove: (i: { id: string; reason: string }) => Promise<ActionResult> }) {
  const t = useTranslations("subs");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [ask, setAsk] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t("creditMore")} data-testid="credit-more"><MoreHorizontal /></IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem destructive onSelect={() => setAsk(true)} data-testid="credit-remove">
            <Trash2 /> {t("creditRemove")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FormDialog
        open={ask}
        onOpenChange={(o) => { setAsk(o); if (!o) { setReason(""); setErr(null); } }}
        title={t("creditRemoveTitle", { number: ltr(c.number) })}
        pending={pending}
        danger
        cancelLabel={tc("back")}
        submitLabel={t("creditRemove")}
        submitDisabled={reason.trim().length < 3}
        onSubmit={() => run(() => remove({ id: c.id, reason: reason.trim() }), { onSuccess: () => setAsk(false), onFieldErrors: (e) => setErr(e.reason ? te("reasonShort") : null) })}
      >
        <div className="grid gap-3 text-[14px]" data-testid="credit-remove-confirm">
          <p>{t("creditRemoveWhat", { vat: fmt.money(c.vat) })}</p>
          <Field id="credit-remove-reason" label={t("creditRemoveReason")} error={err ?? undefined}>
            <Textarea id="credit-remove-reason" value={reason} onChange={(ev) => setReason(ev.target.value)} maxLength={300} rows={2} />
          </Field>
        </div>
      </FormDialog>
    </>
  );
}
