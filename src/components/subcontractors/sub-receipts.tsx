"use client";
/**
 * Money a subcontractor gives back (piece 5ج-1): «سند قبض» from his card, its line among his movements, and
 * the owner's cancellation. The database records it (record_sub_receipt) and checks every limit again.
 */
import { AlertTriangle, MoreHorizontal, Paperclip, XCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DocNo } from "@/components/doc-no";
import { ProofPicker, proofBody } from "@/components/finance/proof-picker";
import { FormDialog, NumberInput, useActionRunner } from "@/components/forms/form-kit";
import { useFormatter } from "@/components/formatter-provider";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-action";
import { WhatsAppButton } from "@/components/whatsapp-button";
import type { ActionResult } from "@/lib/actions";
import type { SubAgreementView, SubcontractorsData, SubReceipt } from "@/lib/data/subcontractors";
import { owedUsOn, receiptMax } from "@/lib/subcontractors/receipts";
import { toNumber } from "@/lib/validation/numbers";
import { cn, ltr } from "@/lib/utils";

export type ReceiptActions = {
  add: (i: Record<string, unknown>) => Promise<ActionResult>;
  addProof?: (fd: FormData) => Promise<ActionResult>;
  cancel?: (i: { id: string; reason: string }) => Promise<ActionResult>;
};

const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);
const todayRiyadh = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);

/**
 * «سند قبض»: the agreements holding his money (the one holding most first), the amount within what we hold
 * there and over his whole account, cash → the box, transfer → the bank (with the bank's proof, optional).
 */
export function ReceiveDialog({ agreements, start, who, project, balanceDays, onClose, actions }: {
  /** his agreements the viewer sees (his whole account's limit) */ agreements: SubAgreementView[];
  start: SubAgreementView; who: string; /** «client · project» per agreement */ project: (g: SubAgreementView) => string;
  balanceDays?: SubcontractorsData["balanceDays"]; onClose: () => void; actions: ReceiptActions;
}) {
  const t = useTranslations("subs");
  const te = useTranslations("errors");
  const tf = useTranslations("finance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const choices = agreements.filter((g) => owedUsOn(g) > 0.005);
  const [todayNow] = React.useState(todayRiyadh);
  const [gid, setGid] = React.useState(start.id);
  const g = choices.find((x) => x.id === gid) ?? start;
  const max = receiptMax(g, agreements);
  const [date, setDate] = React.useState(todayNow);
  const [amount, setAmount] = React.useState(max > 0 ? max.toFixed(2) : "");
  const [method, setMethod] = React.useState<"transfer" | "cash">("transfer");
  const [ref, setRef] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  // one key per dialog: sending again after a lost answer finds the receipt it made
  const [key] = React.useState(() => crypto.randomUUID());
  const future = !!date && date > todayNow;
  const over = num(amount) > max + 0.005;
  const cents = amount.trim() !== "" && Math.round(num(amount) * 100) / 100 !== num(amount);
  // the typed balance is the END of its day: money in on that day is already in it
  const balanceDay = method === "cash" ? (balanceDays?.box ?? balanceDays?.bank) : balanceDays?.bank;
  const beforeBalance = !!balanceDay && !!date && date <= balanceDay;
  const withProof = method === "transfer" && !!file && !!actions.addProof;
  const send = async () => {
    if (!withProof) return actions.add({ key, agreement_id: g.id, received_on: date, amount: num(amount), method, reference: method === "transfer" ? ref.trim() || null : null });
    const body = await proofBody(file!);
    if (!(body instanceof Blob)) return body;
    const fd = new FormData();
    fd.set("key", key);
    fd.set("agreement_id", g.id);
    fd.set("received_on", date);
    fd.set("amount", String(num(amount)));
    fd.set("reference", ref.trim());
    fd.set("file", body);
    return actions.addProof!(fd);
  };
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("receiveTitle")}
      description={<>{who}<br />{t("receiveHolds", { amount: fmt.money(max) })}</>}
      pending={pending}
      submitLabel={t("receiveSave")}
      submitDisabled={!date || future || !(num(amount) > 0) || over || cents}
      noAutoFocus
      onSubmit={() => run(send, { onSuccess: onClose })}
    >
      {choices.length > 1 && (
        <Field id="rc-g" label={t("receiveOn")}>
          <NativeSelect id="rc-g" value={g.id} onChange={(e) => { setGid(e.target.value); const n = choices.find((x) => x.id === e.target.value); if (n) setAmount(receiptMax(n, agreements).toFixed(2)); }} data-testid="receive-agreement">
            {choices.map((x) => (
              <option key={x.id} value={x.id}>{project(x)} · {fmt.money(receiptMax(x, agreements))}</option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id="rc-d" label={t("date")} error={future ? te("futureDate") : undefined}>
          <Input type="date" value={date} max={todayNow} onChange={(e) => setDate(e.target.value)} data-testid="receive-date" />
        </Field>
        <Field id="rc-a" label={t("amount")} error={over ? t("receiveOver", { amount: fmt.money(max) }) : cents ? te("number") : undefined}>
          <NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="receive-amount" />
        </Field>
      </div>
      {/* the agreement still runs: the rule is to take it off his next payment (Saleh, 2b) — warn, never block */}
      {g.status === "active" && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="receive-running">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("receiveRunning")}
        </p>
      )}
      {beforeBalance && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="receive-before-balance">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t(method === "cash" && balanceDays?.box ? "receiveBeforeBox" : "receiveBeforeBank", { day: fmt.date(balanceDay!) })}
        </p>
      )}
      <Segmented name={t("method")} value={method} onChange={setMethod} options={(["transfer", "cash"] as const).map((m) => ({ value: m, label: t(`receiveMethod_${m}`) }))} />
      {method === "transfer" && (
        <>
          <Field id="rc-r" label={t("receiveRef")} optional={t("optional")}>
            <Input value={ref} maxLength={80} onChange={(e) => setRef(e.target.value)} />
          </Field>
          {actions.addProof && <ProofPicker id="rc-f" file={file} onChange={setFile} hint={tf("proofHintReceipt")} />}
        </>
      )}
    </FormDialog>
  );
}

/** One receipt among his movements: «سند قبض SR-… · رجّع 345.00 · تحويل · date», cancelled ones struck with the reason. */
export function ReceiptMoveLine({ r, base, canSeeVouchers, sub, project, orgName, onPage = false, cancel }: {
  r: SubReceipt; base: string; canSeeVouchers: boolean; sub: { name: string; phone: string | null }; project: string; orgName: string;
  /** he has a live page link: the WhatsApp text points to the receipt there (Sara, 5ج-2), else it doesn't */ onPage?: boolean;
  /** the owner only */ cancel?: (i: { id: string; reason: string }) => Promise<ActionResult>;
}) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const dead = r.status === "cancelled";
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-1" data-testid="receipt-line">
      {/* on a phone the text takes the whole line, its buttons and amount the next (Sara, 5ج-1 round 2) */}
      <span className="min-w-0 basis-full sm:basis-0 sm:flex-1">
        <span className="whitespace-nowrap">{fmt.date(r.received_on)}</span> · <span className="whitespace-nowrap">{t("receiptMove", { method: t(`receiveMethod_${r.method}`) })}</span>
        {canSeeVouchers ? (
          <Link href={`${base}/print/sub-receipts/${r.number}`} target="_blank" className="ms-1.5 text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            <DocNo>{r.number}</DocNo>
          </Link>
        ) : (
          <span className="ms-1.5"><DocNo>{r.number}</DocNo></span>
        )}
        {r.proof && canSeeVouchers && (
          <a href={`/api/sub-receipts/${r.id}`} target="_blank" rel="noreferrer" className="ms-1.5 inline-flex items-center gap-0.5 font-semibold text-foreground underline pointer-coarse:min-h-11" data-testid="receipt-proof">
            <Paperclip className="size-3" aria-hidden /> {t("proofOpen")}
          </a>
        )}
        {dead && (
          <>
            <span className="ms-1.5 rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger" data-testid="receipt-cancelled">{t("cancelled")}</span>
            <span className="block text-muted-foreground"><bdi>{t("cancelledBy", { date: fmt.date(r.cancelled_on ?? r.received_on), reason: r.cancel_reason ?? "" })}</bdi></span>
          </>
        )}
      </span>
      <span className="ms-auto flex items-center gap-1">
        {dead ? (
          <WhatsAppButton phone={sub.phone} label={t("waRefundCancelButton")} text={t("waRefundCancel", { name: sub.name, amount: fmt.money(r.amount), project, org: orgName })} />
        ) : (
          <WhatsAppButton phone={sub.phone} label={t("waRefundButton")} text={t(onPage ? "waRefund" : "waRefundNoPage", { name: sub.name, amount: fmt.money(r.amount), project, org: orgName })} />
        )}
        {/* the amount in its own column at the edge, «⋯» last (Sara, 5ج-1) */}
        <span className={cn("min-w-[6.5rem] text-end font-latin whitespace-nowrap tabular-nums", dead && "text-muted-foreground line-through")}>
          {dead ? "" : "+\u00a0"}
          {fmt.money(r.amount)}
        </span>
        {!dead && cancel ? <CancelReceipt r={r} cancel={cancel} /> : cancel ? <span className="w-11 pointer-fine:w-9" aria-hidden /> : null}
      </span>
    </li>
  );
}

function CancelReceipt({ r, cancel }: { r: SubReceipt; cancel: (i: { id: string; reason: string }) => Promise<ActionResult> }) {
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
          <IconButton label={t("voucherMore")} data-testid="receipt-more"><MoreHorizontal /></IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem destructive onSelect={() => setAsk(true)} data-testid="cancel-receipt">
            <XCircle /> {t("cancelReceipt")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FormDialog
        open={ask}
        onOpenChange={(o) => { setAsk(o); if (!o) { setReason(""); setErr(null); } }}
        title={t("cancelReceiptTitle", { number: ltr(r.number) })}
        pending={pending}
        danger
        cancelLabel={tc("back")}
        submitLabel={t("cancelReceipt")}
        submitDisabled={reason.trim().length < 3}
        onSubmit={() => run(() => cancel({ id: r.id, reason: reason.trim() }), { onSuccess: () => setAsk(false), onFieldErrors: (e) => setErr(e.reason ? te("reasonShort") : null) })}
      >
        <div className="grid gap-3 text-[14px]" data-testid="cancel-receipt-confirm">
          <p>{t(r.method === "cash" ? "cancelReceiptWhat_box" : "cancelReceiptWhat_bank", { date: fmt.date(r.received_on), amount: fmt.money(r.amount) })}</p>
          <p className="text-[13px] text-muted-foreground">{t("cancelReceiptHidden")}</p>
          <Field id="cancel-receipt-reason" label={t("cancelReason")} error={err ?? undefined}>
            <Textarea id="cancel-receipt-reason" value={reason} onChange={(ev) => setReason(ev.target.value)} maxLength={300} rows={2} />
          </Field>
        </div>
      </FormDialog>
    </>
  );
}
