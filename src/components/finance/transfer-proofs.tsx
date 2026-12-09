"use client";
import { AlertTriangle, Check, ExternalLink, Receipt, X } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { RecordPaymentDialog } from "@/components/finance/record-payment-dialog";
import { FormDialog, useActionRunner } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { WhatsAppButton } from "@/components/whatsapp-button";
import type { ActionResult } from "@/lib/actions";
import type { TransferProofItem } from "@/lib/transfers";
import { ltr } from "@/lib/utils";
import { formatIban } from "@/lib/validation/iban";

export type TransferProofActions = {
  confirm?: (i: { id: string; record: true; paid_on: string; amount: number; reference: string | null } | { id: string; record: false }) => Promise<ActionResult>;
  reject?: (i: { id: string; reason: string }) => Promise<ActionResult>;
};

/**
 * The transfer receipts the client sent for one payment (owner, Nov 2026). Finance opens the file,
 * checks the bank, then confirms (records the money with the usual dialog, filled from the receipt),
 * closes it when that money was already recorded, or rejects it with a reason the client reads — and
 * tells him from the owner's WhatsApp. What the AI read and every difference are shown.
 */
export function TransferProofs({
  proofs,
  left,
  description,
  today,
  canDecide,
  actions,
  client,
}: {
  proofs: TransferProofItem[];
  /** what is still left on the payment */
  left: number;
  description: string;
  today: string;
  canDecide: boolean;
  actions?: TransferProofActions;
  /** for the ready WhatsApp message after a rejection */
  client?: { name: string; phone: string | null | undefined; /** the project as the client knows it (`waProjectName`) */ project: string; org: string };
}) {
  const t = useTranslations("transfers");
  const tw = useTranslations("wa");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [confirming, setConfirming] = React.useState<TransferProofItem | null>(null);
  const [rejecting, setRejecting] = React.useState<TransferProofItem | null>(null);
  const [reason, setReason] = React.useState("");
  if (!proofs.length) return null;
  const waiting = proofs.filter((p) => p.status === "pending");
  const rejected = proofs.filter((p) => p.status === "rejected");
  const confirmed = proofs.filter((p) => p.status === "confirmed");
  return (
    <div className="grid gap-2" data-testid="transfer-proofs-staff">
      {waiting.map((p) => (
        <div key={p.id} className="grid gap-2 rounded-xl border border-warning/40 bg-warning-soft/40 p-3 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 font-semibold">
              <Receipt className="size-4 shrink-0" aria-hidden />
              {t("title", { amount: fmt.money(p.amount), date: fmt.date(p.date) })}
            </span>
            <a href={`/api/transfer-proofs/${p.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
              <ExternalLink className="size-3.5" aria-hidden /> {t("open")}
            </a>
          </div>
          <p className="text-muted-foreground">
            {p.reference ? t("reference", { ref: p.reference }) : t("noReference")} · {t("sent", { at: fmt.dateTime(p.created_at) })}
          </p>
          {p.read ? (
            <p className="text-muted-foreground">
              {t("read", {
                amount: p.read.amount != null ? fmt.money(p.read.amount) : "—",
                date: p.read.date ? fmt.date(p.read.date) : "—",
                ref: p.read.reference ?? "—",
              })}
              {p.read.beneficiary_iban && (
                <>
                  {" · "}
                  {t("readIban")}{" "}
                  <bdi dir="ltr" className="font-latin">
                    {/^SA\d{22}$/.test(p.read.beneficiary_iban.replace(/\s/g, "")) ? formatIban(p.read.beneficiary_iban.replace(/\s/g, "")) : p.read.beneficiary_iban}
                  </bdi>
                </>
              )}
            </p>
          ) : (
            <p className="text-muted-foreground">{t("notRead")}</p>
          )}
          {p.flags.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label={t("flagsTitle")}>
              {p.flags.map((f) => (
                <li key={f}>
                  <Badge tone="danger">
                    <AlertTriangle className="size-3" aria-hidden /> {t(`flag_${f}` as "flag_unreadable")}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[12px] text-muted-foreground">{t("checkBank")}</p>
          {canDecide && (
            <div className="flex flex-wrap gap-1.5">
              {left > 0.005 && (
                <Button size="sm" onClick={() => setConfirming(p)} data-testid="transfer-confirm">
                  <Check /> {t("confirm")}
                </Button>
              )}
              {/* recorded by hand already (fully or partly): close it — never record the same transfer twice */}
              <Button size="sm" variant={left > 0.005 ? "secondary" : "primary"} loading={pending} onClick={() => run(actions?.confirm && (() => actions.confirm!({ id: p.id, record: false })))} data-testid="transfer-close">
                <Check /> {t("close")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setReason("");
                  setRejecting(p);
                }}
                data-testid="transfer-reject"
              >
                <X /> {t("reject")}
              </Button>
            </div>
          )}
        </div>
      ))}
      {confirmed.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-success-soft/50 px-3 py-2 text-[12px]" data-testid="transfer-confirmed">
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <Check className="size-3.5 shrink-0 text-success" aria-hidden />
            {t(p.by_staff ? "staffLine" : p.recorded === false ? "closedLine" : "confirmedLine", { amount: fmt.money(p.amount), date: fmt.date(p.date), at: p.decided_at ? fmt.date(p.decided_at) : "—" })}
          </span>
          {/* the same transfer recorded twice: warned, never blocked */}
          {p.by_staff && p.flags.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label={t("flagsTitle")}>
              {p.flags.map((f) => (
                <li key={f}>
                  <Badge tone="danger">
                    <AlertTriangle className="size-3" aria-hidden /> {t(`flag_${f}` as "flag_unreadable")}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
          <a href={`/api/transfer-proofs/${p.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            <ExternalLink className="size-3.5" aria-hidden /> {t("open")}
          </a>
        </div>
      ))}
      {rejected.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-sunken/60 px-3 py-2 text-[12px]" data-testid="transfer-rejected">
          <span className="min-w-0 text-muted-foreground">{t("rejectedLine", { amount: fmt.money(p.amount), reason: p.reason ?? "" })}</span>
          {client && (
            <WhatsAppButton
              phone={client.phone}
              label={tw("btnTransferRejected")}
              text={tw("transferRejected", { name: client.name, amount: fmt.money(p.amount), project: client.project, reason: p.reason ?? "", org: client.org })}
            />
          )}
        </div>
      ))}
      {confirming && (
        <RecordPaymentDialog
          title={t("confirmTitle")}
          description={description}
          outstanding={left}
          today={today}
          initial={{ amount: Math.min(confirming.amount, left), date: confirming.date, reference: confirming.reference }}
          transferOnly
          onClose={() => setConfirming(null)}
          submit={actions?.confirm && ((v) => actions.confirm!({ id: confirming.id, record: true, paid_on: v.paid_on, amount: v.amount, reference: v.reference }))}
        />
      )}
      {rejecting && (
        <FormDialog
          open
          onOpenChange={(v) => !v && setRejecting(null)}
          title={t("rejectTitle")}
          description={t("rejectHint")}
          pending={pending}
          onSubmit={() => run(actions?.reject && (() => actions.reject!({ id: rejecting.id, reason: reason.trim() })), { onSuccess: () => setRejecting(null) })}
        >
          <Field id="tp-reason" label={t("reason")}>
            <Textarea id="tp-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} placeholder={t("reasonExample")} />
          </Field>
        </FormDialog>
      )}
    </div>
  );
}
