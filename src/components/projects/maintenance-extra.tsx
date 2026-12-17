"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { FormDialog, NumberInput, str, useActionRunner } from "@/components/forms/form-kit";
import { useFormatter } from "@/components/formatter-provider";
import { DocNo } from "@/components/doc-no";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import type { ActionResult } from "@/lib/actions";
import type { MaintenanceItem, MaintenancePageData, SubOrderView } from "@/lib/data/maintenance";
import { extraWorkStep, orderMargin, orderSplit } from "@/lib/maintenance-order";
import { toNumber } from "@/lib/validation/numbers";

export type ExtraWorkActions = {
  priceExtra?: (i: unknown) => Promise<ActionResult>;
  sendExtra?: (i: unknown) => Promise<ActionResult>;
  offerOrder?: (i: unknown) => Promise<ActionResult>;
  withdrawOrder?: (i: unknown) => Promise<ActionResult>;
};
type Rights = NonNullable<MaintenancePageData["extraWork"]>;

const AD_TONE = { draft: "warning", pending_approval: "warning", approved: "info", sent: "info", accepted: "success" } as const;
const ORDER_TONE = { offered: "warning", accepted: "success", declined: "neutral", withdrawn: "neutral" } as const;
const money2 = (v: string) => {
  const n = toNumber(v);
  return typeof n === "number" ? Math.round(n * 100) / 100 : NaN;
};

/**
 * Piece 4ز: a request the warranty doesn't cover is new work — priced to the client as additional works on
 * its contract, and once he accepted, offered to a subcontractor as a paid work order (his price only).
 */
export function MaintenanceExtraWork({ r, rights, actions, base = "" }: { r: MaintenanceItem; rights?: Rights; actions?: ExtraWorkActions; base?: string }) {
  const t = useTranslations("maintenance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [pricing, setPricing] = React.useState(false);
  const [ordering, setOrdering] = React.useState(false);
  const [withdrawing, setWithdrawing] = React.useState<SubOrderView | null>(null);
  const [withdrawReason, setWithdrawReason] = React.useState("");
  const extra = r.extra ?? { addendum: null, orders: [] };
  const step = extraWorkStep({ covered: r.covered, status: r.status, items: r.items, warrantyActive: r.warrantyActive, addendum: extra.addendum, orders: extra.orders });
  // nothing priced yet: only for whoever can price it (a field supervisor saw an empty box — Munira)
  if (!extra.addendum && extra.orders.length === 0 && !(step === "price" && rights?.price && actions?.priceExtra)) return null;
  const a = extra.addendum;
  const accepted = extra.orders.find((o) => o.status === "accepted");
  const canPrice = step === "price" && rights?.price && actions?.priceExtra;
  return (
    <div className="grid gap-2 rounded-xl border border-border px-3 py-2 text-[13px]" data-testid="mr-extra">
      <p className="font-semibold">{t("xwTitle")}</p>
      {canPrice && (
        <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => setPricing(true)} data-testid="mr-extra-price">{t("xwPrice")}</Button>
      )}
      {a && (
        <p className="flex flex-wrap items-center gap-2" data-testid="mr-extra-addendum">
          <span className="min-w-0">{t.rich("xwAddendum", { number: () => <DocNo>{a.number}</DocNo>, total: fmt.money(a.total) })}</span>
          <Badge tone={AD_TONE[a.status as keyof typeof AD_TONE] ?? "neutral"}>{t(`xwAd_${a.status}`)}</Badge>
          <Link href={`${base}/projects/${r.contract}?tab=payments#addenda`} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{t("xwInFile")}</Link>
        </p>
      )}
      {step === "send" && rights?.price && actions?.sendExtra && a && (
        <Button size="sm" variant="secondary" className="justify-self-start" disabled={pending} onClick={() => run(() => actions.sendExtra!({ id: a.id }))} data-testid="mr-extra-send">{t("xwSend")}</Button>
      )}
      {step === "approve" && <p className="text-muted-foreground" data-testid="mr-extra-approval">{t(a?.status === "draft" ? "xwDraft" : "xwAwaitApproval")}</p>}
      {step === "client" && <p className="text-muted-foreground">{t("xwAfterClient")}</p>}
      {extra.orders.map((o) => (
        <p key={o.id} className="flex flex-wrap items-center gap-2" data-testid={`mr-order-${o.status}`}>
          <span className="min-w-0">
            {o.status === "offered" && t("xwOrderOffered", { name: o.sub_name, total: fmt.money(o.total) })}
            {o.status === "accepted" && t("xwOrderAccepted", { name: o.sub_name, total: fmt.money(o.total), date: fmt.date(o.answered_at ?? o.created_at) })}
            {o.status === "declined" && t("xwOrderDeclined", { name: o.sub_name, reason: o.decline_reason ?? "" })}
            {o.status === "withdrawn" && t("xwOrderWithdrawn", { name: o.sub_name, reason: o.withdraw_reason?.startsWith("addendum_") ? t("xwAddendumGone") : o.withdraw_reason ?? "" })}
          </span>
          <Badge tone={ORDER_TONE[o.status]}>{t(`xwOrder_${o.status}`)}</Badge>
          {o.status === "offered" && rights?.order && actions?.withdrawOrder && (
            <Button size="sm" variant="ghost" onClick={() => { setWithdrawReason(""); setWithdrawing(o); }} data-testid="mr-order-withdraw">{t("xwWithdraw")}</Button>
          )}
        </p>
      ))}
      {step === "order" && rights?.order && actions?.offerOrder && a && (
        <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => setOrdering(true)} data-testid="mr-order-new">{t("xwOrderBtn")}</Button>
      )}
      {/* the order's profit (costs.view): the client's price before VAT less his cost before the VAT we recover */}
      {rights?.seeCost && a?.status === "accepted" && accepted && (
        <p className="text-muted-foreground" data-testid="mr-extra-profit">
          {t("xwProfit", { revenue: fmt.money(a.amount), cost: fmt.money(accepted.cost), profit: fmt.money(a.amount - accepted.cost) })}
        </p>
      )}
      {pricing && <PriceDialog r={r} rights={rights!} onClose={() => setPricing(false)} save={actions!.priceExtra!} />}
      {ordering && a && <OrderDialog r={r} addendum={a} rights={rights!} onClose={() => setOrdering(false)} offer={actions!.offerOrder!} base={base} />}
      {withdrawing && (
        <FormDialog
          open
          onOpenChange={(o) => !o && setWithdrawing(null)}
          title={t("xwWithdrawTitle", { name: withdrawing.sub_name })}
          pending={pending}
          danger
          submitDisabled={withdrawReason.trim().length < 3}
          submitLabel={t("xwWithdraw")}
          onSubmit={(fd) => run(() => actions!.withdrawOrder!({ id: withdrawing.id, reason: str(fd, "reason").trim() }), { onSuccess: () => setWithdrawing(null) })}
        >
          <Field id={`xw-reason-${withdrawing.id}`} label={t("xwReasonInternal")}>
            <Textarea name="reason" rows={2} minLength={3} maxLength={500} required autoFocus dir="auto" value={withdrawReason} onChange={(e) => setWithdrawReason(e.target.value)} data-testid="xw-reason" />
          </Field>
          <p className="text-[13px] text-muted-foreground">{t("xwWithdrawNote")}</p>
        </FormDialog>
      )}
    </div>
  );
}

function MarginLine({ clientNet, subNet, min }: { clientNet: number; subNet: number; min: number | null }) {
  const t = useTranslations("maintenance");
  const { fmt } = useFormatter();
  const m = orderMargin(clientNet, subNet);
  if (m == null || !(subNet > 0)) return null;
  const low = min != null && m < min;
  return (
    <p className={low ? "rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" : "text-[13px] text-muted-foreground"} data-testid="xw-margin">
      {low ? t("xwMarginLow", { margin: fmt.number(m, 1), min: fmt.number(min!, 1) }) : t("xwMargin", { margin: fmt.number(m, 1) })}
    </p>
  );
}

function PriceDialog({ r, rights, onClose, save }: { r: MaintenanceItem; rights: Rights; onClose: () => void; save: (i: unknown) => Promise<ActionResult> }) {
  const t = useTranslations("maintenance");
  const { run, pending } = useActionRunner();
  const { fmt } = useFormatter();
  const [amount, setAmount] = React.useState("");
  const [cost, setCost] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [desc, setDesc] = React.useState("");
  const value = money2(amount);
  const costValue = cost.trim() === "" ? null : money2(cost);
  // what the client pays on his page and invoice (VAT only once the company is registered)
  const vat = rights.companyRegistered !== false && value > 0 ? Math.round(value * rights.vatRate) / 100 : 0;
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("xwPriceTitle", { number: r.number.replace(/-/g, "\u2011") })}
      description={t("xwPriceIntro")}
      pending={pending}
      submitDisabled={!(value > 0) || (costValue != null && !(costValue >= 0)) || title.trim().length < 2 || desc.trim().length < 2}
      submitLabel={t("xwSave")}
      onSubmit={(fd) => run(() => save({ request: r.id, title: str(fd, "title").trim(), description: str(fd, "description").trim(), amount: value, cost: rights.seeCost ? costValue : null }), { onSuccess: onClose })}
    >
      {/* the client's own words to refer to, never copied onto the official document (Sara) */}
      <blockquote className="whitespace-pre-line rounded-2xl bg-sand/60 px-4 py-2 text-[13px]" dir="auto" data-testid="xw-request">{t("xwHisWords", { body: r.body })}</blockquote>
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id={`xw-amount-${r.id}`} label={t("xwAmount")}>
          <NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="xw-amount" />
        </Field>
        {rights.seeCost && (
          <Field id={`xw-cost-${r.id}`} label={t(rights.companyRegistered === false ? "xwCostAll" : "xwCost")}>
            <NumberInput value={cost} onChange={(e) => setCost(e.target.value)} data-testid="xw-cost" />
          </Field>
        )}
      </div>
      {value > 0 && (
        <p className="text-[13px] text-muted-foreground" data-testid="xw-client-pays">
          {vat > 0 ? t("xwClientPaysVat", { total: fmt.money(value + vat), vat: fmt.money(vat) }) : t("xwClientPays", { total: fmt.money(value) })}
        </p>
      )}
      {rights.seeCost && value > 0 && costValue != null && <MarginLine clientNet={value} subNet={costValue} min={rights.minMargin} />}
      <Field id={`xw-title-${r.id}`} label={t("xwTitleField")}>
        <Input name="title" required minLength={2} maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("xwTitleHint")} data-testid="xw-title" />
      </Field>
      <Field id={`xw-desc-${r.id}`} label={t("xwDesc")}>
        <Textarea name="description" rows={2} required minLength={2} maxLength={4000} value={desc} onChange={(e) => setDesc(e.target.value)} dir="auto" data-testid="xw-desc" />
      </Field>
    </FormDialog>
  );
}

function OrderDialog({ r, addendum, rights, onClose, offer, base }: { r: MaintenanceItem; addendum: NonNullable<NonNullable<MaintenanceItem["extra"]>["addendum"]>; rights: Rights; onClose: () => void; offer: (i: unknown) => Promise<ActionResult>; base: string }) {
  const t = useTranslations("maintenance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  // whoever declined it isn't offered it again first
  const declined = new Set(r.extra?.orders.filter((o) => o.status === "declined").map((o) => o.sub_number));
  const subs = [...rights.subs].sort((x, y) => Number(declined.has(x.number)) - Number(declined.has(y.number)) || Number(x.link_live === false) - Number(y.link_live === false));
  // never one who can't receive it, nor one who declined it: else nobody is picked for the user (Sara)
  const [sub, setSub] = React.useState(subs.find((x) => x.link_live !== false && !declined.has(x.number))?.id ?? "");
  const [amount, setAmount] = React.useState(addendum.cost != null && addendum.cost > 0 ? String(addendum.cost) : "");
  const [includes, setIncludes] = React.useState(false);
  const [scope, setScope] = React.useState(addendum.description.slice(0, 1000));
  const chosen = subs.find((x) => x.id === sub);
  const value = money2(amount);
  const split = value > 0 && chosen ? orderSplit(value, includes, chosen.registered, rights.vatRate, rights.companyRegistered !== false) : null;
  const noLink = chosen?.link_live === false;
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("xwOrderTitle")}
      description={t("xwOrderIntro")}
      pending={pending}
      submitDisabled={!chosen || !(value > 0) || noLink || scope.trim().length < 5}
      submitLabel={t("xwOrderSend")}
      onSubmit={(fd) => run(() => offer({ addendum: addendum.id, sub, scope: str(fd, "scope").trim(), amount: value, includes_vat: chosen?.registered ? includes : false }), { onSuccess: onClose })}
    >
      {subs.length === 0 ? (
        <p className="text-muted-foreground">{t("xwNoSubs")}</p>
      ) : (
        <Field id={`xw-sub-${r.id}`} label={t("xwSub")}>
          <NativeSelect value={sub} onChange={(e) => setSub(e.target.value)} data-testid="xw-sub">
            {!sub && <option value="">{t("xwPickSub")}</option>}
            {subs.map((x) => (
              <option key={x.id} value={x.id}>{x.link_live === false ? t("xwSubNoLink", { name: x.name }) : declined.has(x.number) ? t("xwSubDeclined", { name: x.name }) : x.name}</option>
            ))}
          </NativeSelect>
        </Field>
      )}
      {noLink && chosen && (
        <p className="rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="xw-no-link">
          {t("xwNoLink")}{" "}
          <Link href={`${base}/projects/subcontractors/${chosen.number}`} className="font-semibold text-primary underline-offset-4 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="xw-no-link-card">{t("xwHisCard")}</Link>
        </p>
      )}
      <Field id={`xw-sub-amount-${r.id}`} label={t("xwSubAmount")}>
        <NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="xw-sub-amount" />
      </Field>
      {chosen?.registered && (
        <label className="flex min-h-11 items-center gap-3 text-[14px]">
          <Switch checked={includes} onCheckedChange={setIncludes} data-testid="xw-includes" />
          {t("xwIncludes")}
        </label>
      )}
      {split && (
        <p className="text-[13px] text-muted-foreground" data-testid="xw-split">
          {split.vat > 0 ? t("xwSplitVat", { total: fmt.money(split.total), vat: fmt.money(split.vat), net: fmt.money(split.cost) }) : t("xwSplitNone", { total: fmt.money(split.total) })}
        </p>
      )}
      {split && <MarginLine clientNet={addendum.amount} subNet={split.cost} min={rights.minMargin} />}
      <Field id={`xw-scope-${r.id}`} label={t("xwScope")}>
        <Textarea name="scope" rows={3} required minLength={5} maxLength={1000} value={scope} onChange={(e) => setScope(e.target.value)} dir="auto" data-testid="xw-scope" />
      </Field>
    </FormDialog>
  );
}
