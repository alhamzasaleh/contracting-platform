"use client";
import { DocNo } from "@/components/doc-no";
import { Calculator, Check, ChevronDown, FilePlus2, FileText, Pencil, Send, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { RecordPaymentDialog } from "@/components/finance/record-payment-dialog";
import { FormDialog, NumberInput, useActionRunner } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import type { AddendumView, ContractDetail } from "@/lib/data/contracts";
import type { AddendumStatus } from "@/lib/supabase/database.types";
import { toNumber } from "@/lib/validation/numbers";
import { deliveryWithAddenda } from "@/lib/contracts";
import { IconButton } from "@/components/ui/icon-action";
export { deliveryWithAddenda };

const TONE: Record<AddendumStatus, "neutral" | "primary" | "warning" | "success" | "danger"> = {
  draft: "neutral",
  pending_approval: "warning",
  approved: "primary",
  sent: "primary",
  accepted: "success",
  rejected: "danger",
  cancelled: "neutral",
};

export type AddendaActions = {
  save: (i: Record<string, unknown>) => Promise<ActionResult<{ status: string }>>;
  send: (i: { id: string }) => Promise<ActionResult>;
  cancel: (i: { id: string }) => Promise<ActionResult>;
  decide: (i: Record<string, unknown>) => Promise<ActionResult>;
  /** money received for the addendum's own payment (full or partial) */
  paid: (i: Record<string, unknown>) => Promise<ActionResult>;
  /** its estimated cost (costs.view): counted in the project's estimate and profit */
  saveCost?: (i: { addendum_id: string; material_cost: number; other_cost: number }) => Promise<ActionResult>;
};

const riyadhToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });


/** §3.8 additional works on a contract: draft → owner approval → client page → accepted. */
export function AddendaSection({ detail, actions, recordProof, base = "", payInList = false }: {
  detail: ContractDetail; actions?: AddendaActions; recordProof?: (fd: FormData) => Promise<ActionResult>; base?: string;
  /** the project file: an accepted addendum's money is recorded from its row in the payments list, not here too */
  payInList?: boolean;
}) {
  const t = useTranslations("addenda");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [editing, setEditing] = React.useState<Partial<AddendumView> | null>(null);
  const [paying, setPaying] = React.useState<AddendumView | null>(null);
  const [costing, setCosting] = React.useState<AddendumView | null>(null);
  const c = detail.contract;
  if (c.status !== "accepted" && detail.addenda.length === 0) return null;
  const delivery = deliveryWithAddenda(c.start_date, c.duration_days, detail.addenda);
  const settled = (a: AddendumView) => a.status === "accepted" || a.status === "cancelled";
  const open = payInList ? detail.addenda.filter((a) => !settled(a)) : detail.addenda;
  const done = payInList ? detail.addenda.filter(settled) : [];
  // one clay button per screen: in the payments tab the payments list holds it
  const lead = payInList ? "secondary" : "primary";

  return (
    <section id="addenda" className="grid scroll-mt-24 gap-3 rounded-3xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[15px] font-bold">{t("title")}</p>
          {delivery.extra > 0 && <p className="text-[13px] text-muted-foreground">{t("newDelivery", { date: fmt.date(delivery.date), n: delivery.extra })}</p>}
        </div>
        {detail.canManage && c.status === "accepted" && (
          <Button size="sm" variant="secondary" onClick={() => setEditing({})}>
            <FilePlus2 /> {t("new")}
          </Button>
        )}
      </div>
      <p className="text-[12px] text-muted-foreground">{t("rule")}</p>
      {detail.addenda.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("none")}</p>
      ) : (
        <>
        {/* the project file: what waits for a decision stays open; accepted / cancelled ones fold away, an
            accepted one's money is already a line of the payments list (Sara, Dec 2026) */}
        {[open, done].map((list, i) => {
          if (!list.length) return null;
          const ul = (
        <ul className="grid gap-2">
          {list.map((a) => (
            <li key={a.id} className="grid gap-2 rounded-2xl bg-surface-sunken/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex flex-wrap items-center gap-2 font-bold">
                  <DocNo>{a.number}</DocNo> {a.title}
                  <Badge tone={TONE[a.status]}>{t(`st_${a.status}`)}</Badge>
                  {a.status === "accepted" && <Badge tone={a.payment_status === "paid" ? "success" : "warning"}>{t(`pay_${a.payment_status}`)}</Badge>}
                </p>
                <p className="font-latin font-bold tabular-nums">{fmt.money(a.total)}</p>
              </div>
              <p className="whitespace-pre-line text-[13px]">{a.description}</p>
              <p className="text-[12px] text-muted-foreground">
                {t("extraDays", { n: a.extra_days })}
                {detail.canSeeMoney && a.status === "accepted" && (a.paid_amount ?? 0) > 0 && a.payment_status !== "paid" && ` · ${t("receivedSoFar", { amount: fmt.money(a.paid_amount ?? 0) })}`}
                {a.accepted_at && ` · ${t("acceptedBy", { name: a.accepted_name ?? "", date: fmt.dateTime(a.accepted_at) })}`}
                {detail.canCosts && a.cost && ` · ${t("estimatedIs", { amount: fmt.money(a.cost.material + a.cost.other) })}`}
              </p>
              <div className="flex flex-wrap gap-2">
                {a.status !== "cancelled" && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href={`${base}/print/addenda/${a.number}`} target="_blank">
                      <FileText /> {t("document")}
                    </Link>
                  </Button>
                )}
                {detail.canManage && ["draft", "rejected"].includes(a.status) && (
                  <IconButton label={t("edit")} onClick={() => setEditing(a)}>
                    <Pencil />
                  </IconButton>
                )}
                {a.before_vat && (
                  <p className="basis-full text-[13px] text-warning" data-testid="addendum-before-vat">{t(a.status === "draft" ? "beforeVatDraft" : "beforeVat")}</p>
                )}
                {a.status === "pending_approval" && detail.canDecide && a.approval_id && !a.before_vat && actions && (
                  <>
                    <Button size="sm" variant={lead} loading={pending} onClick={() => run(() => actions.decide({ approval_id: a.approval_id, decision: "approved" }))}>
                      <Check /> {t("approve")}
                    </Button>
                    <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => actions.decide({ approval_id: a.approval_id, decision: "rejected" }))}>
                      {t("reject")}
                    </Button>
                  </>
                )}
                {a.status === "approved" && detail.canManage && !a.before_vat && actions && (
                  <Button size="sm" variant={lead} loading={pending} onClick={() => run(() => actions.send({ id: a.id }))}>
                    <Send /> {t("send")}
                  </Button>
                )}
                {!payInList && a.status === "accepted" && a.payment_status === "requested" && detail.canFinance && actions && (
                  <Button size="sm" variant="soft" disabled={pending} onClick={() => setPaying(a)}>
                    <Check /> {t("markPaid")}
                  </Button>
                )}
                {detail.canManage && detail.canCosts && !["cancelled", "rejected"].includes(a.status) && actions?.saveCost && (
                  <Button size="sm" variant="ghost" disabled={pending} onClick={() => setCosting(a)}>
                    <Calculator /> {t("estimate")}
                  </Button>
                )}
                {detail.canManage && !["accepted", "cancelled"].includes(a.status) && actions && (
                  <Button size="sm" variant="ghost" className="text-danger" disabled={pending} onClick={() => run(() => actions.cancel({ id: a.id }))}>
                    <X /> {t("cancel")}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
          );
          return i === 0 || !payInList ? (
            <React.Fragment key={i}>{ul}</React.Fragment>
          ) : (
            <details key={i} className="group rounded-2xl border border-border" data-testid="addenda-done">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 text-[13px] font-bold [&::-webkit-details-marker]:hidden">
                <span>
                  {t("doneList")} <span className="font-latin font-normal text-muted-foreground tabular-nums">({list.length})</span>
                </span>
                <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <div className="p-2">{ul}</div>
            </details>
          );
        })}
        </>
      )}
      {paying && (
        <RecordPaymentDialog
          description={`${paying.number} · ${paying.title}`}
          outstanding={Math.max(0, Math.round((paying.total - (paying.paid_amount ?? 0)) * 100) / 100)}
          today={riyadhToday()}
          onClose={() => setPaying(null)}
          submit={actions && ((v) => actions.paid({ addendum_id: paying.id, ...v }))}
          proof={{ target: `ad:${paying.id}`, submit: recordProof }}
        />
      )}
      {costing && actions?.saveCost && <CostDialog a={costing} onClose={() => setCosting(null)} save={actions.saveCost} />}
      {editing && <AddendumDialog contractId={c.id} vatPercent={detail.vatPercent} initial={editing} onClose={() => setEditing(null)} save={actions?.save} />}
    </section>
  );
}

/** The addendum's estimated cost: materials (compared with purchases for over-budget alerts) and the rest. */
function CostDialog({ a, onClose, save }: { a: AddendumView; onClose: () => void; save: NonNullable<AddendaActions["saveCost"]> }) {
  const t = useTranslations("addenda");
  const { run, pending } = useActionRunner();
  const [material, setMaterial] = React.useState(a.cost ? String(a.cost.material) : "");
  const [other, setOther] = React.useState(a.cost ? String(a.cost.other) : "");
  const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("estimateTitle", { number: a.number })}
      pending={pending}
      onSubmit={() => run(() => save({ addendum_id: a.id, material_cost: num(material), other_cost: num(other) }), { onSuccess: onClose })}
    >
      <p className="text-[13px] text-muted-foreground">{t("estimateHint")}</p>
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id="ad-cost-m" label={t("estMaterials")}>
          <NumberInput value={material} onChange={(e) => setMaterial(e.target.value)} />
        </Field>
        <Field id="ad-cost-o" label={t("estOther")}>
          <NumberInput value={other} onChange={(e) => setOther(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

function AddendumDialog({ contractId, vatPercent, initial, onClose, save }: { contractId: string; vatPercent: number; initial: Partial<AddendumView>; onClose: () => void; save?: AddendaActions["save"] }) {
  const t = useTranslations("addenda");
  const { fmt } = useFormatter();
  const { run, pending, fieldText } = useActionRunner();
  const [title, setTitle] = React.useState(initial.title ?? "");
  const [description, setDescription] = React.useState(initial.description ?? "");
  const [amount, setAmount] = React.useState(initial.amount != null ? String(initial.amount) : "");
  const [days, setDays] = React.useState(initial.extra_days != null ? String(initial.extra_days) : "0");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);
  const vat = Math.round(num(amount) * vatPercent) / 100;
  const submit = (send: boolean) =>
    run(
      save &&
        (() =>
          save({
            ...(initial.id ? { id: initial.id } : {}),
            contract_id: contractId,
            title,
            description,
            amount: num(amount),
            extra_days: Math.round(num(days)),
            submit: send,
          })),
      { onFieldErrors: setErrors, onSuccess: onClose },
    );
  return (
    <FormDialog
      open
      wide
      onOpenChange={(v) => !v && onClose()}
      title={initial.id ? t("edit") : t("new")}
      pending={pending}
      submitLabel={t("submit")}
      onSubmit={() => submit(true)}
      footerExtra={
        <Button type="button" variant="ghost" disabled={pending} onClick={() => submit(false)}>
          {t("saveDraft")}
        </Button>
      }
    >
      <Field id="ad-title" label={t("fieldTitle")} error={fieldText(errors.title)}>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("titleHint")} autoFocus />
      </Field>
      <Field id="ad-desc" label={t("fieldScope")} hint={t("scopeHint")} error={fieldText(errors.description)}>
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} />
      </Field>
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id="ad-amount" label={t("amount")} hint={vatPercent > 0 ? t("plusVat", { vat: fmt.money(vat) }) : t("noVat")}>
          <NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field id="ad-days" label={t("extraDaysLabel")}>
          <NumberInput value={days} onChange={(e) => setDays(e.target.value)} suffix={t("daysUnit")} />
        </Field>
      </div>
      <p className="text-[12px] text-muted-foreground">{t("submitHint")}</p>
    </FormDialog>
  );
}
