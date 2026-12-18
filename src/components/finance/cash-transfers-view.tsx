"use client";
/**
 * «النقدية» (cash sheet piece 1, Abdulaziz's sheet, Dec 2026): the bank and the box now, and the internal transfer
 * vouchers between them (TR-) — cash drawn from the bank into the box, or deposited from the box into the bank.
 * finance.manage records, the owner alone cancels with a reason; never edited.
 */
import { AlertTriangle, ArrowLeftRight, MoreHorizontal, XCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DocNo } from "@/components/doc-no";
import { CashTile, CustodyTile } from "@/components/finance/owner-dashboard";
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
import type { CashTransfersData } from "@/lib/data/cash-transfers";
import { filterTransfers, TRANSFER_DIRECTIONS, transferAfter, cancelledDay, transferCancelEffect, transferTotals, transferYears, type CashTransfer, type TransferDirection, type TransferFilter } from "@/lib/finance/cash-transfer";
import { toNumber } from "@/lib/validation/numbers";
import { cn, ltr } from "@/lib/utils";

export type CashTransferActions = {
  record: (i: Record<string, unknown>) => Promise<ActionResult<{ number: string }>>;
  cancel: (i: { id: string; reason: string }) => Promise<ActionResult>;
};

const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);

export function CashTransfersView({ data, actions, base = "" }: { data: CashTransfersData; actions?: CashTransferActions; /** "/dev/preview" in the preview */ base?: string }) {
  const t = useTranslations("cashTransfer");
  const { fmt } = useFormatter();
  const thisYear = data.today.slice(0, 4);
  const [way, setWay] = React.useState<TransferFilter>("all");
  const [year, setYear] = React.useState<string>(thisYear);
  const [open, setOpen] = React.useState(false);
  const list = filterTransfers(data.transfers, way, year);
  return (
    // the floating assistant steps aside up to 1150 px (Sara: it covered a line's «⋯»)
    <div className="grid gap-4" data-editor>
      <Card className="grid gap-4 p-5" data-testid="cash-head">
        <div className="grid gap-2 sm:grid-cols-2">
          {(["bank", "box"] as const).map((k) => {
            const side = data[k];
            // the home page's tile (Sara): written balance, in / out after it, the movements behind the figure
            return side ? <CashTile key={k} title={t(`${k}Now`)} side={side} base={base} testId={`cash-${k}`} /> : null;
          })}
          {data.custody && <CustodyTile custody={data.custody} base={base} />}
        </div>
        {(["bank", "box"] as const).map((k) =>
          data[k] ? null : (
            // a balance never written is one line, never an empty card (the layout check)
            <p key={k} className="text-[13px] text-muted-foreground" data-testid={`cash-${k}`}>
              <span className="font-bold text-foreground">{t(`${k}Now`)}</span> · {t("notWritten")}
            </p>
          ),
        )}
        {actions && data.canRecord && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {data.canWriteBalance && (!data.bank || !data.box) && (
              <Button asChild variant="secondary" data-testid="cash-write-balance">
                <Link href={`${base}/dashboard#cash`}>{t("writeBalance")}</Link>
              </Button>
            )}
            <Button onClick={() => setOpen(true)} data-testid="cash-transfer-record">
              <ArrowLeftRight /> {t("record")}
            </Button>
          </div>
        )}
      </Card>

      {data.transfers.length > 0 && (
        <div className="grid gap-2 sm:flex sm:items-center sm:justify-between">
          <Segmented natural name={t("filter")} value={way} onChange={setWay} className="flex w-full sm:inline-flex sm:w-auto" options={(["all", ...TRANSFER_DIRECTIONS] as const).map((k) => ({ value: k, label: t(`filter_${k}`) }))} />
          <NativeSelect aria-label={t("year")} value={year} onChange={(e) => setYear(e.target.value)} className="w-full sm:w-auto" data-testid="cash-year">
            {transferYears(data.transfers, thisYear).map((y) => <option key={y} value={y}>{y}</option>)}
            <option value="all">{t("yearAll")}</option>
          </NativeSelect>
        </div>
      )}

      {list.length > 0 && (() => {
        const sums = transferTotals(list);
        return (
          <p className="text-[13px] text-muted-foreground" data-testid="cash-transfer-totals">
            {t("totalsYear", { year: year === "all" ? t("yearAll") : year })}{" "}
            {[sums.to_cash > 0 ? t("totalOut", { amount: fmt.money(sums.to_cash) }) : null, sums.to_bank > 0 ? t("totalIn", { amount: fmt.money(sums.to_bank) }) : null].filter(Boolean).join(" · ")}
          </p>
        );
      })()}
      <Card className="p-2" data-testid="cash-transfer-list">
        {list.length === 0 ? (
          <p className="p-4 text-center text-[14px] text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="grid">
            {list.map((x) => <TransferLine key={x.id} x={x} data={data} base={base} cancel={data.canCancel ? actions?.cancel : undefined} />)}
          </ul>
        )}
      </Card>

      {open && actions && <RecordDialog data={data} base={base} onClose={() => setOpen(false)} record={actions.record} />}
    </div>
  );
}

function TransferLine({ x, data, base, cancel }: { x: CashTransfer; data: CashTransfersData; base: string; cancel?: CashTransferActions["cancel"] }) {
  const t = useTranslations("cashTransfer");
  const { fmt } = useFormatter();
  const dead = x.status === "cancelled";
  return (
    <li className="grid gap-0.5 border-t border-border/60 px-3 py-2.5 first:border-t-0" data-testid="cash-transfer-line">
      <div className="flex items-center gap-3">
        <span className={cn("min-w-0 flex-1 text-[14px] font-semibold", dead && "text-muted-foreground line-through")}>{t(`way_${x.direction}`)}</span>
        <span className={cn("whitespace-nowrap text-[15px] font-semibold tabular-nums", dead && "text-muted-foreground line-through")} data-testid="cash-transfer-amount">{fmt.money(x.amount)}</span>
        {cancel && !dead ? <CancelTransfer x={x} data={data} cancel={cancel} /> : cancel ? <span aria-hidden className="w-11 shrink-0" /> : null}
      </div>
      <span className="text-[12px] text-muted-foreground">
        <Link href={`${base}/print/cash-transfers/${encodeURIComponent(x.number)}`} className="inline-flex items-center font-semibold text-foreground underline underline-offset-2 pointer-coarse:min-h-11" data-testid="cash-transfer-link"><DocNo>{x.number}</DocNo></Link> · <span className="whitespace-nowrap">{fmt.date(x.moved_on)}</span>
        {x.reference ? <> · {ltr(x.reference)}</> : null}
      </span>
      <span className="text-[13px]">{x.reason}</span>
      {dead && <span className="text-[13px] text-danger" data-testid="cash-transfer-cancelled">{x.cancelled_at ? t("cancelledOn", { day: fmt.date(cancelledDay(x.cancelled_at)), reason: x.cancel_reason ?? "" }) : t("cancelledWhy", { reason: x.cancel_reason ?? "" })}</span>}
    </li>
  );
}

function CancelTransfer({ x, data, cancel }: { x: CashTransfer; data: CashTransfersData; cancel: CashTransferActions["cancel"] }) {
  const t = useTranslations("cashTransfer");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [ask, setAsk] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [sure, setSure] = React.useState(false);
  const effect = transferCancelEffect(x, data);
  const negative = (["bank", "box"] as const).filter((k) => effect[k]?.negative);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t("more")} data-testid="cash-transfer-more"><MoreHorizontal /></IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem destructive onSelect={() => setAsk(true)} data-testid="cash-transfer-cancel">
            <XCircle /> {t("cancel")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FormDialog
        open={ask}
        onOpenChange={(o) => { setAsk(o); if (!o) { setReason(""); setSure(false); } }}
        title={t("cancelTitle", { number: ltr(x.number) })}
        pending={pending}
        danger
        cancelLabel={tc("back")}
        submitLabel={t("cancel")}
        submitDisabled={reason.trim().length < 3 || (negative.length > 0 && !sure)}
        onSubmit={() => run(() => cancel({ id: x.id, reason: reason.trim() }), { onSuccess: () => setAsk(false) })}
      >
        <div className="grid gap-1 rounded-2xl bg-muted/60 px-4 py-3 text-[14px]" data-testid="cash-transfer-cancel-what">
          <p className="font-semibold">
            {t(`way_${x.direction}`)} · <span className="whitespace-nowrap tabular-nums">{fmt.money(x.amount)}</span> · <span className="whitespace-nowrap">{fmt.date(x.moved_on)}</span>
          </p>
          {(["bank", "box"] as const).map((k) => {
            const e = effect[k];
            return e ? <p key={k} className={cn(e.negative && "font-semibold text-danger")}>{t(`cancelAfter_${k}`, { now: fmt.money(e.now), after: fmt.money(e.after) })}</p> : null;
          })}
          {!effect.bank && !effect.box && <p className="text-muted-foreground" data-testid="cash-transfer-cancel-covered">{t("cancelCovered")}</p>}
        </div>
        {negative.length > 0 && (
          <label className="flex min-h-11 items-center gap-2 text-[14px]">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="cash-transfer-cancel-negative-ok" />
            {t(negative[0] === "bank" ? "negativeOk_bank" : "negativeOk_box")}
          </label>
        )}
        <Field id="tr-why" label={t("cancelReason")} error={reason.trim().length > 0 && reason.trim().length < 3 ? te("reasonShort") : undefined}>
          <Textarea id="tr-why" value={reason} maxLength={300} rows={2} onChange={(e) => setReason(e.target.value)} data-testid="cash-transfer-cancel-reason" />
        </Field>
      </FormDialog>
    </>
  );
}

function RecordDialog({ data, base, onClose, record }: { data: CashTransfersData; base: string; onClose: () => void; record: CashTransferActions["record"] }) {
  const t = useTranslations("cashTransfer");
  const te = useTranslations("errors");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [direction, setDirection] = React.useState<TransferDirection>("to_cash");
  const [amount, setAmount] = React.useState("");
  const [day, setDay] = React.useState(data.today);
  const [reason, setReason] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [sure, setSure] = React.useState(false);
  // one key per dialog: sending again after a lost answer finds the voucher it made
  const [key] = React.useState(() => crypto.randomUUID());
  const value = num(amount);
  const future = !!day && day > data.today;
  const cents = amount.trim() !== "" && Math.round(value * 100) / 100 !== value;
  const reasonShort = reason.trim().length > 0 && reason.trim().length < 3;
  const after = value > 0 && day && !cents && !future ? transferAfter(data, direction, value, day) : null;
  const src = after ? (after.source === "bank" ? after.bank : after.box) : null;
  const negative = !!src?.negative;
  const covered = (["bank", "box"] as const).filter((k) => after?.[k]?.covered);
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("recordTitle")}
      pending={pending}
      submitLabel={t("save")}
      submitDisabled={!(value > 0) || cents || future || !day || reason.trim().length < 3 || (negative && !sure)}
      noAutoFocus
      onSubmit={() => run(() => record({ key, direction, amount: value, day, reason: reason.trim(), reference: reference.trim() || null }), { onSuccess: onClose })}
    >
      <Segmented name={t("way")} value={direction} onChange={(v) => { setDirection(v); setSure(false); }} options={TRANSFER_DIRECTIONS.map((k) => ({ value: k, label: t(`way_${k}`) }))} />
      <Field id="tr-a" label={t("amount")} error={cents ? t("cents") : undefined}>
        <NumberInput id="tr-a" value={amount} onChange={(e) => { setAmount(e.target.value); setSure(false); }} data-testid="cash-transfer-amount-input" />
      </Field>
      {after && (after.bank || after.box) && (
        <div className="grid gap-0.5 text-[13px]" data-testid="cash-transfer-after">
          {(["bank", "box"] as const).map((k) => {
            const s = after[k];
            if (!s || s.covered) return null;
            return (
              <p key={k} className={cn(s.negative ? "font-semibold text-danger" : "text-muted-foreground")}>
                {t(`after_${k}`, { now: fmt.money(data[k]!.now), after: fmt.money(s.after) })}
              </p>
            );
          })}
        </div>
      )}
      {negative && (
        <label className="flex min-h-11 items-center gap-2 text-[14px]">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="cash-transfer-negative-ok" />
          {t(after?.source === "bank" ? "negativeOk_bank" : "negativeOk_box")}
        </label>
      )}
      <Field id="tr-d" label={t("day")} error={future ? te("futureDate") : undefined}>
        <Input id="tr-d" type="date" value={day} max={data.today} onChange={(e) => setDay(e.target.value)} data-testid="cash-transfer-day" />
      </Field>
      {covered.length > 0 && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="cash-transfer-covered">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {covered.length === 2 && data.bank!.on === data.box!.on ? t("covered_both", { day: fmt.date(data.bank!.on) }) : covered.map((k) => t(`covered_${k}`, { day: fmt.date(data[k]!.on) })).join(" ")}
        </p>
      )}
      {after && (!data.bank || !data.box) && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="cash-transfer-unwritten">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t(!data.box ? (direction === "to_cash" ? "boxNotWritten_to_cash" : "boxNotWritten_to_bank") : "bankNotWritten")}
        </p>
      )}
      {/* only where it helps: a withdrawal to the box (Sara) */}
      {direction === "to_cash" && (
        <p className="text-[13px] text-muted-foreground" data-testid="cash-transfer-custody-note">
          {data.pettyHref
            ? t.rich("custodyNote", { a: (c) => <Link href={`${base}${data.pettyHref}`} target="_blank" rel="noopener" className="font-semibold text-primary underline underline-offset-2">{c}</Link> })
            : t("custodyNotePlain")}
        </p>
      )}
      <Field id="tr-r" label={t("reason")} error={reasonShort ? te("reasonShort") : undefined}>
        <Textarea id="tr-r" value={reason} maxLength={300} rows={2} onChange={(e) => setReason(e.target.value)} data-testid="cash-transfer-reason" />
      </Field>
      <Field id="tr-ref" label={t("reference")} optional={t("optional")}>
        <Input id="tr-ref" value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
