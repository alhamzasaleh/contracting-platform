"use client";
/**
 * «جاري المالك» (piece 5د-1, Abdulaziz's sheet, Dec 2026): the owner's own money in and out of the company —
 * drawings, an advance to himself and its repayment, a deposit. The owner alone sees it; the bank / box follow
 * each voucher (cash_movements kind `owner`). Never edited: a mistake is cancelled with a reason, then recorded again.
 */
import { AlertTriangle, MoreHorizontal, Plus, XCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DocNo } from "@/components/doc-no";
import { FormDialog, NumberInput, useActionRunner } from "@/components/forms/form-kit";
import { useFormatter } from "@/components/formatter-provider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-action";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import type { ActionResult } from "@/lib/actions";
import type { OwnerAccountData } from "@/lib/data/owner-account";
import { filterOwner, OWNER_KINDS, ownerAdvances, ownerAfter, ownerCancelEffect, ownerSigned, ownerYear, ownerYears, repayError, type OwnerFilter, type OwnerKind, type OwnerMove } from "@/lib/finance/owner-account";
import { toNumber } from "@/lib/validation/numbers";
import { cn, ltr } from "@/lib/utils";

export type OwnerActions = {
  record: (i: Record<string, unknown>) => Promise<ActionResult<{ number: string }>>;
  cancel: (i: { id: string; reason: string }) => Promise<ActionResult>;
};

const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);

export function OwnerAccountView({ data, actions, base = "" }: { data: OwnerAccountData; actions?: OwnerActions; /** "/dev/preview" in the preview */ base?: string }) {
  const t = useTranslations("owner");
  const { fmt } = useFormatter();
  const thisYear = data.today.slice(0, 4);
  const [kind, setKind] = React.useState<OwnerFilter>("all");
  const [year, setYear] = React.useState<string>(thisYear);
  const [open, setOpen] = React.useState(false);
  const { owed, open: advances } = ownerAdvances(data.moves);
  const totals = ownerYear(data.moves, year);
  const list = filterOwner(data.moves, kind, year);
  return (
    <div className="grid gap-4" data-editor>
      <Card className="grid gap-4 p-5" data-testid="owner-head">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            {owed > 0.005 ? (
              <p className="text-[15px]" data-testid="owner-owed">
                {t("owed")} <span className="whitespace-nowrap text-[22px] font-bold tabular-nums">{fmt.money(owed)}</span>
              </p>
            ) : (
              <p className="text-[15px] font-semibold" data-testid="owner-owed">{t("noOwed")}</p>
            )}
            {advances.length > 0 && (
              <ul className="grid gap-0.5 text-[13px] text-muted-foreground" data-testid="owner-advances">
                {advances.map((a) => (
                  <li key={a.number}>
                    <DocNo>{a.number}</DocNo> · {fmt.date(a.moved_on)} · {t("advanceLeft", { amount: fmt.money(a.left) })}
                    {a.due_on ? <> · {t("advanceDue", { day: fmt.date(a.due_on) })}</> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {actions && (
            <Button onClick={() => setOpen(true)} data-testid="owner-record">
              <Plus /> {t("record")}
            </Button>
          )}
        </div>
        {data.moves.length > 0 && (<>
        <p className="-mb-2 text-[13px] font-semibold text-muted-foreground" data-testid="owner-totals-title">{year === "all" ? t("totalsAll") : t("totalsYear", { year })}</p>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-2" data-testid="owner-totals">
          {OWNER_KINDS.map((k) => (
            <div key={k} className="@container grid gap-0.5 rounded-2xl bg-muted/60 px-3 py-2">
              <span className="text-[12px] text-muted-foreground">{t(`total_${k}`)}</span>
              <span className="whitespace-nowrap text-[max(13px,min(9cqi,17px))] font-semibold tabular-nums" data-testid={`owner-total-${k}`}>{fmt.money(totals[k])}</span>
            </div>
          ))}
        </div>
        </>)}
      </Card>

      {data.moves.length > 0 && <div className="grid gap-2 sm:flex sm:items-center sm:justify-between">
        <Segmented natural name={t("filter")} value={kind} onChange={setKind} className="flex w-full sm:inline-flex sm:w-auto" options={(["all", "drawing", "advance", "deposit"] as const).map((k) => ({ value: k, label: t(`filter_${k}`) }))} />
        <NativeSelect aria-label={t("year")} value={year} onChange={(e) => setYear(e.target.value)} className="w-full sm:w-auto" data-testid="owner-year">
          {ownerYears(data.moves, thisYear).map((y) => <option key={y} value={y}>{y}</option>)}
          <option value="all">{t("yearAll")}</option>
        </NativeSelect>
      </div>}

      <Card className="p-2" data-testid="owner-list">
        {list.length === 0 ? (
          <p className="p-4 text-center text-[14px] text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="grid">
            {list.map((m) => <OwnerLine key={m.id} m={m} data={data} base={base} cancel={actions?.cancel} />)}
          </ul>
        )}
      </Card>

      {open && actions && <RecordDialog data={data} onClose={() => setOpen(false)} record={actions.record} />}
    </div>
  );
}

function OwnerLine({ m, data, base, cancel }: { m: OwnerMove; data: OwnerAccountData; base: string; cancel?: OwnerActions["cancel"] }) {
  const t = useTranslations("owner");
  const { fmt } = useFormatter();
  const dead = m.status === "cancelled";
  const signed = ownerSigned(m.kind, m.amount);
  return (
    <li className="grid gap-0.5 border-t border-border/60 px-3 py-2.5 first:border-t-0" data-testid="owner-line">
      {/* the kind and its amount first: the list is read by its amounts (Sara, 5د-1) */}
      <div className="flex items-center gap-3">
        <span className={cn("min-w-0 flex-1 text-[14px] font-semibold", dead && "text-muted-foreground line-through")}>{t(`kind_${m.kind}`)}</span>
        <span className={cn("whitespace-nowrap text-[15px] font-semibold tabular-nums", dead ? "text-muted-foreground line-through" : signed < 0 ? "text-foreground" : "text-success")} data-testid="owner-amount">
          {fmt.signedMoney(signed)}
        </span>
        {cancel && !dead && <CancelMove m={m} data={data} cancel={cancel} />}
      </div>
      <span className="text-[12px] text-muted-foreground">
        {/* its printed voucher (piece 5د-2) */}
        <Link href={`${base}/print/owner/${encodeURIComponent(m.number)}`} className="inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-2 sm:min-h-0" data-testid="owner-voucher-link"><DocNo>{m.number}</DocNo></Link> · {t(`account_${m.account}`)} · <span className="whitespace-nowrap">{fmt.date(m.moved_on)}</span>
        {m.due_on && !dead ? <> · <span className="whitespace-nowrap">{t("advanceDue", { day: fmt.date(m.due_on) })}</span></> : null}
        {m.reference ? <> · {ltr(m.reference)}</> : null}
      </span>
      {m.note && <span className="text-[13px]">{m.note}</span>}
      {dead && <span className="text-[13px] text-danger" data-testid="owner-cancelled">{t("cancelledWhy", { reason: m.cancel_reason ?? "" })}</span>}
    </li>
  );
}

function CancelMove({ m, data, cancel }: { m: OwnerMove; data: OwnerAccountData; cancel: OwnerActions["cancel"] }) {
  const moves = data.moves;
  const { fmt } = useFormatter();
  // what the voucher is and what cancelling it does, before the owner confirms (Sara, 5د-1)
  const effect = ownerCancelEffect(moves, m, m.account === "bank" ? data.bank : data.box);
  const t = useTranslations("owner");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const { run, pending } = useActionRunner();
  const [ask, setAsk] = React.useState(false);
  const [reason, setReason] = React.useState("");
  // an advance whose cancellation leaves more repaid than lent: the latest repayment first (the database says the same)
  const others = moves.filter((x) => x.status === "live" && x.id !== m.id);
  const lent = others.filter((x) => x.kind === "advance").reduce((s, x) => s + x.amount, 0);
  const back = others.filter((x) => x.kind === "repay").reduce((s, x) => s + x.amount, 0);
  const repayFirst = m.kind === "advance" && back > lent + 0.005
    ? others.filter((x) => x.kind === "repay").sort((a, b) => b.moved_on.localeCompare(a.moved_on) || b.created_at.localeCompare(a.created_at))[0]?.number ?? null
    : null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t("more")} data-testid="owner-more"><MoreHorizontal /></IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem destructive disabled={!!repayFirst} onSelect={() => setAsk(true)} data-testid="owner-cancel">
            <XCircle /> {t("cancel")}
          </DropdownMenuItem>
          {repayFirst && <p className="max-w-60 px-3 pb-2 text-[12px] text-muted-foreground" data-testid="owner-repay-first">{t("repayFirst", { number: ltr(repayFirst) })}</p>}
        </DropdownMenuContent>
      </DropdownMenu>
      <FormDialog
        open={ask}
        onOpenChange={(o) => { setAsk(o); if (!o) setReason(""); }}
        title={t("cancelTitle", { number: ltr(m.number) })}
        pending={pending}
        danger
        cancelLabel={tc("back")}
        submitLabel={t("cancel")}
        submitDisabled={reason.trim().length < 3}
        onSubmit={() => run(() => cancel({ id: m.id, reason: reason.trim() }), { onSuccess: () => setAsk(false) })}
      >
        <div className="grid gap-1 rounded-2xl bg-muted/60 px-4 py-3 text-[14px]" data-testid="owner-cancel-what">
          <p className="font-semibold">
            {t(`kind_${m.kind}`)} · <span className="whitespace-nowrap tabular-nums">{fmt.money(m.amount)}</span> · {t(`account_${m.account}`)} · <span className="whitespace-nowrap">{fmt.date(m.moved_on)}</span>
          </p>
          {effect.balance && (
            <p data-testid="owner-cancel-balance">{t(`cancelAfter_${m.account}`, { now: fmt.money(effect.balance.now), after: fmt.money(effect.balance.after) })}</p>
          )}
          {effect.owed && (
            <p data-testid="owner-cancel-owed">{t("cancelOwed", { now: fmt.money(effect.owed.now), after: fmt.money(effect.owed.after) })}</p>
          )}
        </div>
        <p className="text-[13px] text-muted-foreground">{t("cancelSay")}</p>
        <Field id="om-why" label={t("cancelReason")} error={reason.trim().length > 0 && reason.trim().length < 3 ? te("reasonShort") : undefined}>
          <Textarea id="om-why" value={reason} maxLength={300} rows={2} onChange={(e) => setReason(e.target.value)} data-testid="owner-cancel-reason" />
        </Field>
      </FormDialog>
    </>
  );
}

function RecordDialog({ data, onClose, record }: { data: OwnerAccountData; onClose: () => void; record: OwnerActions["record"] }) {
  const t = useTranslations("owner");
  const te = useTranslations("errors");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [kind, setKind] = React.useState<OwnerKind>("drawing");
  const [amount, setAmount] = React.useState("");
  const [account, setAccount] = React.useState<"bank" | "cash">("bank");
  const [day, setDay] = React.useState(data.today);
  const [due, setDue] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [note, setNote] = React.useState("");
  // one key per dialog: sending again after a lost answer finds the voucher it made
  const [key] = React.useState(() => crypto.randomUUID());
  const value = num(amount);
  const future = !!day && day > data.today;
  const cents = amount.trim() !== "" && Math.round(value * 100) / 100 !== value;
  const over = kind === "repay" && value > 0 ? repayError(data.moves, value) : null;
  const nothingOwed = kind === "repay" && ownerAdvances(data.moves).owed <= 0.005;
  const { owed: owedNow, open: openAdvances } = ownerAdvances(data.moves);
  // money can't come back before it went out (Munira): never before the oldest advance still owed
  const repayEarly = kind === "repay" && !!day && openAdvances.length > 0 && day < openAdvances[0].moved_on;
  // a balance going below zero is saved only once confirmed (the sheet's ق6 / criterion 9)
  const [sure, setSure] = React.useState(false);
  const dueBad = kind === "advance" && !!due && !!day && due < day;
  const side = account === "bank" ? data.bank : data.box;
  const amountBad = cents || !!over;
  const dayBad = future || repayEarly;
  // the balance line never stands next to an amount or a day that is wrong (Sara, 5د-1)
  const after = value > 0 && day && !amountBad && !dayBad ? ownerAfter(side, kind, value, day) : null;
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("recordTitle")}
      pending={pending}
      submitLabel={t("save")}
      submitDisabled={!(value > 0) || cents || future || !day || !!over || dueBad || repayEarly || (kind === "repay" && owedNow <= 0.005) || (!!after?.negative && !sure)}
      noAutoFocus
      onSubmit={() => run(() => record({ key, kind, account, amount: value, day, due: kind === "advance" && due ? due : null, reference: reference.trim() || null, note: note.trim() || null }), { onSuccess: onClose })}
    >
      <Segmented name={t("kind")} value={kind} onChange={setKind} options={OWNER_KINDS.map((k) => ({ value: k, label: t(`kind_${k}`) }))} />
      {kind === "repay" && owedNow <= 0.005 && <p className="text-[13px] text-muted-foreground" data-testid="owner-nothing-owed">{t("nothingOwed")}</p>}
      <Field id="om-a" label={t("amount")} error={over && !nothingOwed ? t("moreThanOwed", { amount: fmt.money(over.owed) }) : cents ? t("cents") : undefined}>
        <NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="owner-amount-input" />
      </Field>
      <Segmented name={t("account")} value={account} onChange={setAccount} options={(["bank", "cash"] as const).map((a) => ({ value: a, label: t(`account_${a}`) }))} />
      {after && !after.covered && (
        <p className={cn("text-[13px]", after.negative ? "font-semibold text-danger" : "text-muted-foreground")} data-testid="owner-after">
          {t(after.negative ? `negative_${account}` : `after_${account}`, { now: fmt.money(side!.now), amount: fmt.money(after.after) })}
        </p>
      )}
      {!side && value > 0 && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="owner-no-balance">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t(`noBalance_${account}`)}
        </p>
      )}
      {after?.negative && (
        <label className="flex min-h-11 items-center gap-2 text-[14px]">
          <input type="checkbox" className="size-5 accent-primary" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="owner-negative-ok" />
          {t("negativeOk")}
        </label>
      )}
      <Field id="om-d" label={t("day")} error={future ? te("futureDate") : repayEarly ? t("repayBefore", { day: fmt.date(openAdvances[0].moved_on) }) : undefined}>
        <Input id="om-d" type="date" value={day} max={data.today} onChange={(e) => setDay(e.target.value)} data-testid="owner-day" />
      </Field>
      {after?.covered && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="owner-covered">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t(`covered_${account}`, { day: fmt.date(side!.on) })}
        </p>
      )}
      {kind === "advance" && (
        <Field id="om-due" label={t("due")} optional={t("optional")} error={dueBad ? te("ownerDueBefore") : undefined}>
          <Input id="om-due" type="date" value={due} min={day} onChange={(e) => setDue(e.target.value)} data-testid="owner-due" />
        </Field>
      )}
      <Field id="om-r" label={t("reference")} optional={t("optional")}>
        <Input id="om-r" value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Field id="om-n" label={t("note")} optional={t("optional")}>
        <Textarea id="om-n" value={note} maxLength={300} rows={2} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
