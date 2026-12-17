"use client";
import { usePortalReadOnly } from "@/components/portal/read-only";
import { Check, Copy, FileUp, Landmark, Receipt, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { usePaymentDue } from "@/components/contracts/contract-terms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { shrinkImage } from "@/lib/client/image";
import type { PortalTransferProof } from "@/lib/transfers";
import { isArabicOrdinal } from "@/lib/contracts";
import { formatIban } from "@/lib/validation/iban";
import { toNumber } from "@/lib/validation/numbers";

type Bank = { bank_name?: string | null; bank_account_name?: string | null; bank_iban?: string | null };
/** what is left to pay on each payment / additional work asked for — computed by the database (public.portal_bank) */
export type BankDue = {
  label: string; amount: number; kind?: "schedule" | "measurement" | "addendum"; target?: string;
  /** the payment's parts (Dec 2026): the line is written in the page's language from them; `label` is the database's Arabic */
  seq?: number | null; due_event?: string | null; name?: string | null;
};

/** A payment's line in the page's language: «Payment 2 · On receipt of stage …»; additional works keep their title. */
/** «الدفعة n · when» / «Payment n · …» in the page's language, from a payment's parts (transfer card, receipts). */
export function usePaymentName(service?: string | null, supplyOnly = false) {
  const tm = useTranslations("measure");
  const tc = useTranslations("contract");
  const tp = useTranslations("portal");
  const due = usePaymentDue(service, supplyOnly);
  return (d: { label?: string | null; kind?: string | null; seq?: number | null; due_event?: string | null; name?: string | null; title?: string | null }) => {
    if (d.kind === "measurement") return tm("settlementLabel");
    if (d.kind === "addendum") return d.title ? tp("receiptAddendum", { title: d.title }) : (d.label ?? "");
    if (d.seq == null || !d.due_event) return d.label ?? "";
    const x = due({ label: d.name ?? "", due_event: d.due_event, seq: d.seq });
    const named = x.name && !isArabicOrdinal(x.name) && x.name !== tc("paymentN", { n: d.seq }) ? x.name : null;
    return [tc("paymentN", { n: d.seq }), named, x.dueText ?? x.text].filter(Boolean).join(" · ");
  };
}

export type TransferActions = {
  /** reads the receipt (AI) to fill the form */
  read?: (fd: FormData) => Promise<ActionResult<{ amount: number | null; date: string | null; reference: string | null }>>;
  /** sends it to finance (pending until they confirm) */
  send?: (fd: FormData) => Promise<ActionResult>;
};

/**
 * Where to transfer (owner, Nov 2026): the company's account, next to what is left to pay, with a
 * copy button and a line against fraud (only this account counts). Below it the client uploads the
 * bank's receipt once he transferred — finance checks the bank, then records it (never automatic).
 */
export function PortalBank({ org, due, proofs = [], number, token, transfer, service, supply = false, contractIban }: { org: Bank; due: BankDue[]; proofs?: PortalTransferProof[]; number?: string; token?: string; transfer?: TransferActions; /** «items» = an order: its own payment moments */ service?: string | null; /** supply only: its last payment is due on receipt */ supply?: boolean; /** the account in the signed contract: said when today's differs */ contractIban?: string | null }) {
  const readOnly = usePortalReadOnly();
  const t = useTranslations("portal");
  const name = usePaymentName(service, supply);
  const { fmt } = useFormatter();
  const [copied, setCopied] = React.useState(false);
  // paying and the client's own transfer receipts are his business, not a viewer's
  if (readOnly) return null;
  if (!org.bank_name || !org.bank_account_name || !org.bank_iban || (!due.length && !proofs.length)) return null;
  const iban = org.bank_iban;
  const label = (d: BankDue) => name(d);
  return (
    <section id="bank" className="grid scroll-mt-4 gap-4 rounded-3xl border border-primary/30 bg-surface p-5 print:hidden" data-testid="portal-bank">
      <div className="flex items-center gap-2">
        <Landmark className="size-5 text-primary" aria-hidden />
        <h2 className="text-[17px] font-bold">{t("bankTitle")}</h2>
      </div>
      {due.length > 0 && (
        <ul className="grid gap-1 text-[14px]">
          {due.map((d, i) => (
            <li key={d.target ?? i} className="flex flex-wrap items-baseline justify-between gap-2">
              {/* a settlement payment's stored name is Arabic: named by its kind in the page's language */}
              <span>{label(d)}</span>
              <span className="font-latin font-bold tabular-nums">{fmt.money(d.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid gap-2 rounded-2xl bg-surface-2 p-4 text-[14px]">
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-muted-foreground">{t("bankName")}</dt>
          <dd className="font-semibold">{org.bank_name}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-muted-foreground">{t("bankHolder")}</dt>
          <dd className="font-semibold">{org.bank_account_name}</dd>
        </div>
        <div className="grid gap-2">
          <dt className="text-muted-foreground">{t("bankIban")}</dt>
          <dd className="flex flex-wrap items-center justify-between gap-2">
            <bdi dir="ltr" className="font-latin text-[15px] font-bold tracking-wide tabular-nums" data-testid="portal-iban">
              {formatIban(iban)}
            </bdi>
            <button
              type="button"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border px-3 text-[13px] font-semibold hover:bg-surface"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(iban);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  // no clipboard (old browser / denied): the IBAN stays on screen to copy by hand
                }
              }}
            >
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              {copied ? t("bankCopied") : t("bankCopy")}
            </button>
          </dd>
        </div>
      </dl>
      {/* the signed contract keeps the account it was sent with: say plainly which one counts now (Sara, Dec 2026) */}
      {contractIban && org.bank_iban && contractIban.replace(/\s/g, "") !== org.bank_iban.replace(/\s/g, "") && (
        <p className="rounded-xl bg-warning-soft px-3 py-2 text-[13px] font-semibold" data-testid="bank-changed">{t("bankChanged")}</p>
      )}
      <p className="text-[13px] text-muted-foreground">{t("bankWarning")}</p>
      {due.some((d) => d.target) && number && token && <TransferUpload key={due.map((d) => `${d.target}:${d.amount}`).join("|")} due={due.filter((d) => d.target)} label={label} number={number} token={token} actions={transfer} />}
      {proofs.length > 0 && <ProofList proofs={proofs} due={due} label={label} />}
    </section>
  );
}

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

/** «حوّلت؟ ارفع الإيصال»: pick the payment, the file (read to fill the form), check, send. */
function TransferUpload({ due, label, number, token, actions }: { due: BankDue[]; label: (d: BankDue) => string; number: string; token: string; actions?: TransferActions }) {
  const t = useTranslations("portal");
  const failure = useFailureText({ clientPage: true });
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [target, setTarget] = React.useState(due[0].target!);
  const [file, setFile] = React.useState<File | null>(null);
  const [reading, setReading] = React.useState(false);
  const [amount, setAmount] = React.useState(String(due[0].amount));
  const [date, setDate] = React.useState(today());
  const [reference, setReference] = React.useState("");
  const [pending, start] = React.useTransition();
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  // a later file wins over an older reading still on its way
  const pickNo = React.useRef(0);

  const errorText = (e: string) =>
    failure(e) ??
    (e === "fileTooLarge" ? t("transferTooLarge") : e === "fileType" ? t("transferFileType") : e === "transferTooMany" ? t("transferTooMany") : e === "transferNothingDue" ? t("transferNothingDue") : e === "rateLimited" ? t("errRate") : e === "linkInvalid" ? t("errLink") : t("errGeneric"));

  const pick = async (list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    setMsg(null);
    const no = ++pickNo.current;
    // a new pick replaces the old file at once: a refused one never leaves the previous file to send
    setFile(null);
    setReading(false);
    // photos are made small in the browser (JPEG); a PDF goes as it is
    const ready = f.type === "application/pdf" ? f : await shrinkImage(f, 2000);
    if (no !== pickNo.current) return;
    if (ready.size > 4 * 1024 * 1024) return setMsg({ ok: false, text: t("transferTooLarge") });
    if (!["image/jpeg", "image/png", "application/pdf"].includes(ready.type)) return setMsg({ ok: false, text: t("transferFileType") });
    setFile(ready);
    if (!actions?.read) return;
    const fd = new FormData();
    fd.set("number", number);
    fd.set("token", token);
    fd.set("file", ready);
    setReading(true);
    const r = await settle(() => actions.read!(fd));
    if (no !== pickNo.current) return;
    setReading(false);
    if (!r.ok) return setMsg({ ok: false, text: errorText(r.error) });
    // what the receipt says fills the form; he can still change it
    if (r.data?.amount != null) setAmount(String(r.data.amount));
    if (r.data?.date) setDate(r.data.date);
    if (r.data?.reference) setReference(r.data.reference);
    setMsg({ ok: true, text: r.data?.amount != null || r.data?.date ? t("transferRead") : t("transferNotRead") });
  };

  const amountNum = toNumber(amount);
  const ready = !!file && !reading && typeof amountNum === "number" && amountNum > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);

  if (!open) {
    return (
      <div className="grid gap-2 border-t border-border pt-4">
        <p className="text-[14px] font-semibold">{t("transferAsk")}</p>
        <p className="text-[13px] text-muted-foreground">{t("transferHint")}</p>
        <Button type="button" variant="secondary" className="justify-self-start" onClick={() => setOpen(true)} data-testid="transfer-open">
          <FileUp /> {t("transferUpload")}
        </Button>
        {msg && <p className={msg.ok ? "text-[13px] text-success" : "text-[13px] text-danger"}>{msg.text}</p>}
      </div>
    );
  }
  return (
    <div className="grid gap-3 border-t border-border pt-4" data-testid="transfer-form">
      <p className="text-[14px] font-semibold">{t("transferUpload")}</p>
      {due.length > 1 && (
        <Field id="tr-target" label={t("transferFor")}>
          <select
            id="tr-target"
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              const d = due.find((x) => x.target === e.target.value);
              if (d && !file) setAmount(String(d.amount));
            }}
            className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-[16px] sm:text-[14px]"
          >
            {due.map((d) => (
              <option key={d.target} value={d.target}>
                {label(d)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" loading={reading} onClick={() => picker.current?.click()} data-testid="transfer-file">
          <Receipt /> {file ? t("transferOtherFile") : t("transferPickFile")}
        </Button>
        <input ref={picker} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => pick(e.target.files)} data-testid="transfer-input" />
        {file && <span className="min-w-0 truncate text-[13px] text-muted-foreground">{reading ? t("transferReading") : file.name}</span>}
      </div>
      <div className="field-row grid gap-3 sm:grid-cols-2">
        <Field id="tr-amount" label={t("transferAmount")}>
          <Input id="tr-amount" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} className="font-latin rtl:text-right" />
        </Field>
        <Field id="tr-date" label={t("transferDate")}>
          <Input id="tr-date" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field id="tr-ref" label={t("transferReference")} optional={t("optional")}>
        <Input id="tr-ref" dir="ltr" value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} className="font-latin rtl:text-right" />
      </Field>
      <p className="text-[12px] text-muted-foreground">{t("transferNote")}</p>
      {msg && <p className={msg.ok ? "text-[13px] text-success" : "text-[13px] text-danger"}>{msg.text}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          loading={pending}
          disabled={!ready}
          data-testid="transfer-send"
          onClick={() =>
            start(async () => {
              if (!actions?.send || !file) return;
              setMsg(null);
              const fd = new FormData();
              fd.set("number", number);
              fd.set("token", token);
              fd.set("target", target);
              fd.set("amount", amount);
              fd.set("date", date);
              fd.set("reference", reference.trim());
              fd.set("file", file);
              const r = await settle(() => actions.send!(fd));
              if (!r.ok) return setMsg({ ok: false, text: errorText(r.error) });
              setFile(null);
              setReference("");
              setOpen(false);
              setMsg({ ok: true, text: t("transferSent") });
              router.refresh();
            })
          }
        >
          <Send /> {t("transferSend")}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          {t("transferCancel")}
        </Button>
      </div>
    </div>
  );
}

/** the receipts he sent and where each stands (a rejected one says why) */
function ProofList({ proofs, due, label }: { proofs: PortalTransferProof[]; due: BankDue[]; label: (d: BankDue) => string }) {
  const t = useTranslations("portal");
  const { fmt } = useFormatter();
  return (
    <div className="grid gap-2 border-t border-border pt-4" data-testid="transfer-proofs">
      <p className="text-[14px] font-semibold">{t("transferMine")}</p>
      <ul className="grid gap-2">
        {proofs.map((p, i) => {
          const d = due.find((x) => x.target === p.target);
          // named by the database (also once paid); a settlement payment in the page's language
          const name = label({ label: p.label ?? d?.label ?? "", amount: 0, kind: p.kind ?? d?.kind ?? undefined, seq: p.seq ?? d?.seq, due_event: p.due_event ?? d?.due_event, name: p.name ?? d?.name }) || null;
          return (
            <li key={`${p.created_at}-${i}`} className="grid gap-1 rounded-2xl bg-surface-2 px-3 py-2.5 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <span className="font-latin font-bold tabular-nums">{fmt.money(p.amount)}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · {fmt.date(p.date)}
                    {name ? ` · ${name}` : ""}
                  </span>
                </span>
                <Badge tone={p.status === "confirmed" ? "success" : p.status === "rejected" ? "danger" : "warning"}>
                  {/* closed by finance because the money was recorded already */}
                  {p.status === "confirmed" && p.recorded === false ? t("transfer_recorded") : t(`transfer_${p.status}` as "transfer_pending")}
                </Badge>
              </div>
              {p.status === "rejected" && p.reason && <p className="text-danger">{t("transferWhy", { reason: p.reason })}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
