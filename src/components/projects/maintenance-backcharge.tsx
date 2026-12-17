"use client";
import { MinusCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { FormDialog, NumberInput, str, useActionRunner } from "@/components/forms/form-kit";
import { useFormatter } from "@/components/formatter-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions";
import type { MaintenanceBackcharge, MaintenanceItem } from "@/lib/data/maintenance";
import { backchargeLeft, backchargeTargets, backchargeVat } from "@/lib/maintenance-backcharge";
import { toNumber } from "@/lib/validation/numbers";

export type BackchargeActions = {
  recordBackcharge?: (i: unknown) => Promise<ActionResult>;
  decideBackcharge?: (i: unknown) => Promise<ActionResult>;
  cancelBackcharge?: (i: unknown) => Promise<ActionResult>;
};
export type BackchargeRights = { record: boolean; decide: boolean; owner: boolean; /** our invoice / credit note open with finance.view (4هـ-3) */ invoices?: boolean };

const TONE = { pending: "warning", approved: "success", rejected: "neutral", cancelled: "neutral" } as const;

/**
 * The repair's cost taken off the subcontractor who declined it (piece 4هـ-2, Saleh: a manual entry the owner
 * approves, never automatic). Its lines, and the button while someone can still be charged.
 */
export function MaintenanceBackcharges({ r, rights, actions, subLinks, base = "" }: { r: MaintenanceItem; rights?: BackchargeRights; actions?: BackchargeActions; /** his name opens his page (purchases.view + costs.view), as the forward line */ subLinks?: boolean; base?: string }) {
  const t = useTranslations("maintenance");
  const [open, setOpen] = React.useState(false);
  const list = r.backcharges ?? [];
  const targets = rights?.record && actions?.recordBackcharge ? backchargeTargets(r) : [];
  if (!list.length && !targets.length) return null;
  return (
    <div className="grid gap-2" data-testid="mr-backcharges">
      {list.map((b) => (
        <BackchargeLine key={b.id} b={b} rights={rights} actions={actions} base={base} taxNow={r.backchargeTax?.[b.sub_id]}
          subHref={subLinks ? (() => { const n = r.forwards?.find((f) => f.sub_id === b.sub_id)?.sub_number; return n ? `${base}/projects/subcontractors/${n}` : null; })() : null} />
      ))}
      {targets.length > 0 && (
        <>
          <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => setOpen(true)} data-testid="mr-backcharge">
            <MinusCircle /> {t("bcButton")}
          </Button>
          {open && (
            <RecordDialog r={r} targets={targets} owner={!!rights?.owner} onClose={() => setOpen(false)} record={actions!.recordBackcharge!}
              subHref={(id) => { const n = r.forwards?.find((f) => f.sub_id === id)?.sub_number; return subLinks && n ? `${base}/projects/subcontractors/${n}` : null; }} />
          )}
        </>
      )}
    </div>
  );
}

function BackchargeLine({ b, rights, actions, subHref, base = "", taxNow }: { b: MaintenanceBackcharge; rights?: BackchargeRights; actions?: BackchargeActions; subHref?: string | null; base?: string; /** his tax state today: approving a waiting one whose state changed is refused — said before (Sara) */ taxNow?: { tax: string; rate: number } }) {
  const t = useTranslations("maintenance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [cancel, setCancel] = React.useState(false);
  const v = { name: b.sub_name, amount: fmt.money(b.amount), net: fmt.number(b.net ?? b.amount, 2), vat: fmt.number(b.vat ?? 0, 2) };
  const taxed = b.taxed === true || (b.vat ?? 0) > 0;
  // our invoice / credit note: a link with finance.view, else its number as text (rule 11)
  const doc = (number: string, key: "bcInvoice" | "bcCreditNote", path: string) =>
    rights?.invoices ? (
      <Link href={`${base}/${path}/${number}`} target={path.startsWith("print/") ? "_blank" : undefined} className="text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid={`mr-backcharge-${key === "bcInvoice" ? "invoice" : "credit"}`}>
        {t.rich(key, { number: () => <bdi dir="ltr" className="font-latin">{number}</bdi> })}
      </Link>
    ) : (
      <span data-testid={`mr-backcharge-${key === "bcInvoice" ? "invoice" : "credit"}`}>{t.rich(key, { number: () => <bdi dir="ltr" className="font-latin">{number}</bdi> })}</span>
    );
  const decide = b.status === "pending" && rights?.decide && actions?.decideBackcharge;
  // recorded with VAT and he no longer qualifies, or the other way: the database refuses approving it (rule 3) — said, and «رفض» is the step
  const taxChanged = b.status === "pending" && taxNow != null && (taxed ? "taxed" : "none") !== taxNow.tax;
  // his tax invoice sits on one of its offsets: cancelling is refused until it is moved (stage B) — said, never at the click (Sara)
  const cancelHeld = b.status === "approved" && b.offset_invoiced === true;
  // a waiting one is withdrawn by finance, an approved one cancelled by the owner only (the sheet)
  // the one who decides it approves or rejects — no third button for him (Sara)
  const canCancel = actions?.cancelBackcharge && ((b.status === "pending" && rights?.record && !decide) || (b.status === "approved" && rights?.owner));
  return (
    <div className="grid gap-1.5 rounded-xl border border-border px-3 py-2 text-[13px]" data-testid={`mr-backcharge-${b.status}`}>
      <p className="flex flex-wrap items-center gap-2">
        <span className={b.status === "cancelled" || b.status === "rejected" ? "min-w-0 line-through decoration-muted-foreground" : "min-w-0"}>{(b.vat ?? 0) > 0 ? t("bcLineVat", v) : t("bcLine", v)}</span>
        <Badge tone={TONE[b.status]}>{b.status === "pending" && decide ? t("bcPendingYou") : t(`bc_${b.status}`)}</Badge>
        {subHref && (
          <Link href={subHref} className="text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="mr-backcharge-sub">
            {t("fwdOpenSub")}
          </Link>
        )}
      </p>
      {(b.invoice || b.credit_note) && (
        <p className="flex flex-wrap items-center gap-x-3 text-[12px]">
          {b.invoice && doc(b.invoice, "bcInvoice", "invoices")}
          {b.credit_note && doc(b.credit_note, "bcCreditNote", "print/credit-notes")}
        </p>
      )}
      {b.note && <p className="text-muted-foreground">{b.note}</p>}
      <p className="text-[12px] text-muted-foreground">
        {b.status === "approved" && b.decided_at
          ? t(b.auto ? "bcApprovedAuto" : "bcApprovedOn", { date: fmt.date(b.decided_at) })
          : b.status === "rejected" && b.decided_at
            ? t("bcRejectedOn", { date: fmt.date(b.decided_at) })
            : b.status === "cancelled"
              ? t("bcCancelledOn", { date: fmt.date(b.cancelled_at ?? b.created_at), reason: b.cancel_reason ?? "" })
              : t(decide ? (taxed ? "bcWaitingYouTax" : "bcWaitingYou") : taxed ? "bcWaitingTax" : "bcWaiting", { date: fmt.date(b.created_at) })}
      </p>
      {(decide || canCancel) && (
        <div className="flex flex-wrap gap-2">
          {decide && (
            <>
              {taxChanged ? (
                <p className="basis-full text-[12px] text-warning" data-testid="mr-backcharge-tax-changed">
                  {taxNow?.tax === "no_address" ? t("bcTaxNoAddress") : t("bcTaxChanged")}
                  {taxNow?.tax === "no_address" && subHref && (
                    <Link href={subHref} className="ms-1.5 font-semibold text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="mr-backcharge-tax-card">{t("bcHisCard")}</Link>
                  )}
                </p>
              ) : (
                <Button size="sm" loading={pending} onClick={() => run(() => actions!.decideBackcharge!({ id: b.id, approve: true }))} data-testid="mr-backcharge-approve">
                  {t(taxed ? "bcApproveTax" : "bcApprove")}
                </Button>
              )}
              <Button size="sm" variant={taxChanged ? "primary" : "secondary"} disabled={pending} onClick={() => run(() => actions!.decideBackcharge!({ id: b.id, approve: false }))} data-testid="mr-backcharge-reject">
                {t("bcReject")}
              </Button>
            </>
          )}
          {canCancel && (
            <>
              <Button size="sm" variant="ghost" disabled={pending || cancelHeld} onClick={() => setCancel(true)} data-testid="mr-backcharge-cancel">
                {t(b.status === "pending" ? "bcWithdraw" : "bcCancel")}
              </Button>
              {cancelHeld && <p className="basis-full text-[12px] text-muted-foreground" data-testid="mr-backcharge-cancel-held">{t("bcCancelHeld")}</p>}
            </>
          )}
        </div>
      )}
      {cancel && <CancelDialog b={b} onClose={() => setCancel(false)} cancel={actions!.cancelBackcharge!} />}
    </div>
  );
}

function RecordDialog({ r, targets, owner, onClose, record, subHref }: { r: MaintenanceItem; targets: { id: string; name: string }[]; owner: boolean; onClose: () => void; record: (i: unknown) => Promise<ActionResult>; subHref: (id: string) => string | null }) {
  const t = useTranslations("maintenance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const left = backchargeLeft(r);
  const [sub, setSub] = React.useState(targets[0].id);
  const [amount, setAmount] = React.useState(String(left));
  const n = toNumber(amount);
  const value = typeof n === "number" ? Math.round(n * 100) / 100 : NaN;
  const over = value > left + 0.005;
  // piece 4هـ-3: both registered → our tax invoice, cost + VAT taken off; his address is needed on it
  const tax = r.backchargeTax?.[sub];
  const noAddress = tax?.tax === "no_address";
  const taxed = tax?.tax === "taxed";
  const split = tax?.tax === "taxed" && value > 0 && !over ? backchargeVat(value, tax.rate) : null;
  const bad = !(value > 0) || over || noAddress;
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("bcTitle", { number: r.number.replace(/-/g, "\u2011") })}
      description={t(owner ? "bcIntroOwner" : "bcIntro")}
      pending={pending}
      submitDisabled={bad}
      submitLabel={t(owner ? (taxed ? "bcSaveOwnerTax" : "bcSaveOwner") : "bcSave")}
      onSubmit={(fd) => run(() => record({ request: r.id, sub, amount: value, note: str(fd, "note").trim() || null }), { onSuccess: onClose })}
    >
      {targets.length > 1 ? (
        <Field id={`bc-sub-${r.id}`} label={t("bcWho")}>
          <NativeSelect value={sub} onChange={(e) => setSub(e.target.value)} data-testid="bc-sub">
            {targets.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </NativeSelect>
        </Field>
      ) : (
        <p className="text-[14px]">{t("bcWhoOne", { name: targets[0].name })}</p>
      )}
      {!noAddress && <Field
        id={`bc-amount-${r.id}`}
        label={t(taxed ? "bcAmountNet" : "bcAmount")}
        hint={over ? undefined : (r.cost ?? 0) - left > 0.005 ? t("bcAmountHintLeft", { cost: fmt.money(r.cost ?? 0), left: fmt.money(left) }) : t(taxed ? "bcAmountHintTax" : "bcAmountHint", { cost: fmt.money(left) })}
        error={over ? t((r.cost ?? 0) - left > 0.005 ? "bcOverLeft" : "bcOver", { cost: fmt.money(left) }) : undefined}
      >
        <NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="bc-amount" />
      </Field>}
      {split && (
        <div className="grid gap-0.5 rounded-2xl bg-muted/60 px-4 py-2 text-[13px]" data-testid="bc-split">
          <p>{t("bcSplitVat", { rate: tax!.rate, vat: fmt.money(split.vat) })}</p>
          <p>{t.rich("bcSplitTotal", { total: fmt.money(split.total), b: (c) => <b className="whitespace-nowrap">{c}</b> })}</p>
          <p className="text-muted-foreground">{t("bcSplitInvoice")}</p>
        </div>
      )}
      {noAddress && (
        <p className="flex flex-wrap items-center gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="bc-no-address">
          {t("bcNoAddress")}
          {subHref(sub) && <Link href={subHref(sub)!} className="inline-flex min-h-11 items-center font-semibold text-primary underline">{t("bcOpenSub")}</Link>}
        </p>
      )}
      {!noAddress && (
        <Field id={`bc-note-${r.id}`} label={t("bcNote")}>
          <Textarea name="note" rows={2} maxLength={500} data-testid="bc-note" />
        </Field>
      )}
    </FormDialog>
  );
}

function CancelDialog({ b, onClose, cancel }: { b: MaintenanceBackcharge; onClose: () => void; cancel: (i: unknown) => Promise<ActionResult> }) {
  const t = useTranslations("maintenance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const approved = b.status === "approved";
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(approved ? "bcCancelTitle" : "bcWithdrawTitle", { name: b.sub_name, amount: fmt.money(b.amount) })}
      description={approved ? (b.invoice ? t("bcCancelIntroInvoice", { amount: fmt.money(b.amount), invoice: b.invoice }) : t("bcCancelIntro", { amount: fmt.money(b.amount) })) : undefined}
      pending={pending}
      danger
      submitLabel={t(approved ? "bcCancel" : "bcWithdraw")}
      onSubmit={(fd) => run(() => cancel({ id: b.id, reason: str(fd, "reason").trim() }), { onSuccess: onClose })}
    >
      <Field id={`bc-reason-${b.id}`} label={approved && b.invoice ? t("bcReasonDoc") : t("bcReason")} hint={approved && b.invoice ? t("bcReasonHint") : undefined}>
        <Textarea name="reason" rows={2} minLength={3} maxLength={300} required data-testid="bc-reason" />
      </Field>
    </FormDialog>
  );
}
