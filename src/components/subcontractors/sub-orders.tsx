"use client";
import { ClipboardList } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { useListSep } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import type { SubOrder } from "@/lib/sub-portal";
import { iso } from "@/lib/utils";

export type SubOrderAction = (i: unknown) => Promise<ActionResult>;

const TONE = { offered: "warning", accepted: "success", declined: "neutral", withdrawn: "neutral" } as const;

/**
 * Paid extra work offered to him from a maintenance request (piece 4ز), on his own page:
 * the work and his own price only (never the client's price nor our numbers). Accepting
 * makes an agreement on that project; declining needs a reason.
 */
export function SubOrdersSection({ items, number, token, action }: { items: SubOrder[]; number: string; token: string; action?: SubOrderAction }) {
  const t = useTranslations("subOrder");
  if (!items.length) return null;
  const open = items.some((o) => o.status === "offered");
  return (
    <section id="orders" className="grid scroll-mt-4 gap-3 rounded-3xl border border-border bg-surface p-5 shadow-sm" aria-labelledby="sub-orders-title" data-testid="sub-orders">
      <h2 id="sub-orders-title" className="flex items-center gap-2 text-[18px] font-bold">
        <ClipboardList className="size-5 text-primary" /> {t("title")}
      </h2>
      {open && <p className="text-[13px] text-muted-foreground">{t("intro")}</p>}
      <div className="grid gap-3">
        {items.map((o) => (
          <Item key={o.id} o={o} number={number} token={token} action={action} />
        ))}
      </div>
    </section>
  );
}

function Item({ o, number, token, action }: { o: SubOrder; number: string; token: string; action?: SubOrderAction }) {
  const t = useTranslations("subOrder");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const { fmt } = useFormatter();
  const sep = useListSep();
  const failure = useFailureText({ clientPage: true });
  const router = useRouter();
  const [mode, setMode] = React.useState<"none" | "accept" | "decline">("none");
  const [reason, setReason] = React.useState("");
  const [msg, setMsg] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const place = [o.district, o.city].filter(Boolean).join(sep);

  const send = (accept: boolean) =>
    start(async () => {
      setMsg(null);
      const r = action ? await settle(() => action({ number, token, order: o.id, accept, reason: accept ? null : reason.trim() })) : { ok: true as const };
      if (r.ok) {
        setMode("none");
        router.refresh();
      } else {
        const key = r.error ?? "error";
        setMsg(failure(key) ?? (te.has(key) ? te(key) : tc("error")));
      }
    });

  return (
    <article className="grid gap-3 rounded-2xl border border-border p-4" data-testid={`sub-order-${o.status}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold" dir="auto">{o.client}</p>
          <p className="text-[12px] text-muted-foreground">
            {place && `${place} · `}
            {t("sentOn", { date: fmt.date(o.sent_on) })}
          </p>
        </div>
        <Badge tone={TONE[o.status]}>{t(`st_${o.status}`)}</Badge>
      </div>
      <p className="whitespace-pre-line text-sm" dir="auto">{o.scope}</p>
      <p className={o.status === "withdrawn" ? "text-[15px] text-muted-foreground line-through" : "text-[15px] font-bold"} data-testid="sub-order-amount">
        {o.vat > 0
          ? t("amountVat", { amount: fmt.money(o.total), net: fmt.number(o.net, 2), vat: fmt.number(o.vat, 2) })
          : t("amount", { amount: fmt.money(o.total) })}
      </p>

      {o.status === "accepted" && <p className="text-[13px]">{t("acceptedOn", { date: fmt.date(o.answered_on ?? o.sent_on) })}</p>}
      {o.status === "withdrawn" && <p className="text-[13px] text-muted-foreground" data-testid="sub-order-withdrawn-note">{t("withdrawnOn", { date: fmt.date(o.answered_on ?? o.sent_on) })}</p>}
      {o.status === "declined" && <p className="text-[13px] text-muted-foreground">{t("declinedOn", { date: fmt.date(o.answered_on ?? o.sent_on), reason: iso(o.reason ?? "") })}</p>}

      {o.status === "offered" && mode === "none" && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setMode("accept")} data-testid="sub-order-accept">{t("accept")}</Button>
          <Button variant="secondary" onClick={() => setMode("decline")} data-testid="sub-order-decline">{t("decline")}</Button>
        </div>
      )}
      {o.status === "offered" && mode === "accept" && (
        <div className="grid gap-2 rounded-xl bg-muted/50 p-3">
          <p className="text-[13px]">{t("acceptNote")}</p>
          <div className="flex flex-wrap gap-2">
            <Button autoFocus disabled={pending} onClick={() => send(true)} data-testid="sub-order-accept-send">{t("acceptSend")}</Button>
            <Button variant="ghost" disabled={pending} onClick={() => setMode("none")}>{tc("cancel")}</Button>
          </div>
        </div>
      )}
      {o.status === "offered" && mode === "decline" && (
        <div className="grid gap-2 rounded-xl bg-muted/50 p-3">
          <label className="grid gap-1 text-[13px] font-semibold">
            {t("reason")}
            <Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} data-testid="sub-order-reason" />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={pending || reason.trim().length < 3} onClick={() => send(false)} data-testid="sub-order-decline-send">{t("declineSend")}</Button>
            <Button variant="ghost" disabled={pending} onClick={() => setMode("none")}>{tc("cancel")}</Button>
          </div>
        </div>
      )}
      {msg && <p className="text-[13px] font-semibold text-danger" role="alert">{msg}</p>}
    </article>
  );
}
