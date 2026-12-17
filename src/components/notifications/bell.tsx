"use client";
import { kindLabel } from "@/lib/inbox";
import { Bell, Check, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useUnitText } from "@/components/forms/form-kit";
import * as React from "react";
import { toast } from "sonner";
import { markNotificationsRead } from "@/app/(app)/notifications/actions";
import { decideFromDashboard } from "@/app/(app)/reports/actions";
import { useFormatter } from "@/components/formatter-provider";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { NotificationItem } from "@/lib/notifications";
import { cn, iso, ltr } from "@/lib/utils";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import { ownerReminderDay } from "@/lib/finance/owner-account";

type Data = { items: NotificationItem[]; unread: number; canDecide: boolean };

/** Topbar bell: latest notifications, approve/reject inline, mark as read. */
export function NotificationBell({ data, base, preview }: { data: Data; base: string; preview: boolean }) {
  const t = useTranslations("notify");
  const tc = useTranslations("common");
  const failure = useFailureText();
  const router = useRouter();
  const { fmt } = useFormatter();
  const [items, setItems] = React.useState(data.items);
  const [unread, setUnread] = React.useState(data.unread);
  const [pending, startTransition] = React.useTransition();
  const [prev, setPrev] = React.useState(data);
  if (prev !== data) {
    setPrev(data);
    setItems(data.items);
    setUnread(data.unread);
  }

  const markRead = (id?: string) => {
    setItems((xs) => xs.map((x) => (!id || x.id === id ? { ...x, read: true } : x)));
    setUnread((n) => (id ? Math.max(0, n - (items.find((x) => x.id === id && !x.read) ? 1 : 0)) : 0));
    // best effort: the bell is already updated here; a failed call is retried with the next read
    if (!preview) void settle(() => markNotificationsRead(id ? { id } : {}));
  };

  const decide = (n: NotificationItem, decision: "approved" | "rejected") => {
    const approval_id = String(n.params.approval_id ?? "");
    if (preview) return toast(tc("saved"));
    startTransition(async () => {
      const r = await settle(() => decideFromDashboard({ approval_id, decision }));
      if (r.ok) {
        toast.success(decision === "approved" ? t("approved") : t("rejected"));
        markRead(n.id);
        router.refresh();
      } else toast.error(failure(r.error) ?? tc("error"));
    });
  };

  const text = useNotificationText();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={unread ? t("titleUnread", { n: unread }) : t("title")} className="relative">
          <Bell className="!size-[20px]" />
          {unread > 0 && (
            <span className="absolute -top-0.5 end-0.5 flex min-w-[20px] items-center justify-center rounded-full bg-primary px-1 font-latin text-[11px] font-bold leading-[20px] text-primary-foreground">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(24rem,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <p className="font-semibold">{t("title")}</p>
          <div className="flex items-center gap-3 text-sm">
            {unread > 0 && (
              <button type="button" className="text-primary hover:underline" onClick={() => markRead()}>
                {t("markAll")}
              </button>
            )}
            <Link href={`${base}/settings/notifications`} className="text-muted-foreground hover:text-foreground">
              {t("prefs")}
            </Link>
          </div>
        </div>
        <ul className="max-h-[70vh] overflow-y-auto">
          {items.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted-foreground">{t("empty")}</li>}
          {items.map((n) => {
            const isApproval = (n.kind === "approval" || n.kind === "approval_reminder" || n.kind === "sub_backcharge") && data.canDecide && !n.read && !!n.params.approval_id;
            return (
              <li key={n.id} className={cn("border-b border-border/60 px-4 py-3 last:border-0", !n.read && "bg-primary-soft/40")}>
                <div className="flex items-start gap-2">
                  {!n.read && <span aria-hidden className="mt-2 size-2 shrink-0 rounded-full bg-primary" />}
                  <div className="min-w-0 flex-1">
                    {n.link ? (
                      <Link href={`${base}${n.link}`} onClick={() => !n.read && markRead(n.id)} className="text-sm leading-6 hover:underline">
                        {text(n)}
                      </Link>
                    ) : (
                      <p className="text-sm leading-6">{text(n)}</p>
                    )}
                    <p className="mt-0.5 text-xs text-muted-foreground">{fmt.dateTime(n.created_at)}</p>
                    {isApproval && (
                      <div className="mt-2 flex gap-2">
                        <Button size="sm" onClick={() => decide(n, "approved")} disabled={pending}>
                          <Check /> {t("approve")}
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => decide(n, "rejected")} disabled={pending}>
                          <X /> {t("reject")}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The bell's text for one notification (every kind has one — a type check and a unit test keep it so). */
export function useNotificationText() {
  const t = useTranslations("notify");
  const { fmt } = useFormatter();
  const unitText = useUnitText();
  const packSize = (p: Record<string, unknown>) => `${fmt.number(Number(p.size ?? 0), Number(p.size ?? 0) % 1 ? 2 : 0)} ${unitText(String(p.unit ?? ""))}`.trim();
  return (n: NotificationItem): string => {
    const p = n.params;
    const s = (k: string) => (p[k] == null ? "" : String(p[k]));
    // a document number never breaks over two lines (non-breaking hyphens)
    const doc = (no: string) => ltr(no.replaceAll("-", "\u2011"));
    const withProject = (no: string) => (typeof p.project === "string" && p.project.trim() ? `${doc(no)} · \u2068${p.project.trim()}\u2069` : doc(no));
    const number = n.kind === "maintenance_request" ? doc(s("number")) : withProject(s("number"));
    switch (n.kind) {
      case "approval":
      case "approval_reminder":
        return t(n.kind, { what: t.has(`ap_${s("kind")}`) ? t(`ap_${s("kind")}`) : "", number });
      case "client_note":
        return t("client_note", { number, body: s("body") });
      case "stage_confirmed":
        return p.final ? t("stage_final", { number }) : p.auto ? t(p.payment ? "stage_auto_paid" : "stage_auto", { number, stage: iso(s("stage")) }) : t("stage_confirmed", { number, stage: iso(s("stage")) });
      case "contract_accepted":
        return t("contract_accepted", { number, name: s("name") });
      case "addendum_accepted":
        return t("addendum_accepted", { number, title: s("title") });
      case "payment_received":
        return t("payment_received", { amount: fmt.money(Number(p.amount ?? 0)), label: s("label"), number });
      case "payment_late":
        return t("payment_late", { days: fmt.number(Number(p.days ?? 0)), amount: fmt.money(Number(p.amount ?? 0)), label: s("label"), number });
      case "maintenance_request":
        return t("maintenance_request", { number: doc(s("number")), contract: withProject(s("contract")), body: s("body") });
      case "project_delay":
        return t("project_delay", { number, client: s("client"), days: fmt.number(Number(p.days ?? 0)) });
      case "project_over_budget":
        return t("project_over_budget", { number, client: s("client"), percent: fmt.number(Number(p.percent ?? 0)) });
      case "project_losing":
        return t(Number(p.profit) < 0 ? "project_losing" : "project_low", { number, client: s("client"), profit: fmt.money(Number(p.profit ?? 0)) });
      case "missed_visit":
        return t("missed_visit", { number, client: s("client"), days: fmt.number(Number(p.days ?? 0)) });
      case "subcontractor_due":
        return p.days
          ? t("sub_due_late", { number, name: s("name"), days: Number(p.days), amount: fmt.money(Number(p.amount ?? 0)) })
          : t(p.stage ? "sub_due_stage" : "sub_due_signing", { number, name: s("name"), seq: fmt.number(Number(p.seq ?? 0)), stage: iso(s("stage")), amount: fmt.money(Number(p.amount ?? 0)) }) +
              (p.payday ? t("sub_due_payday", { date: fmt.payDay(s("payday")) }) : "");
      case "maintenance_sub_reply": {
        const v = { number: doc(s("number")), contract: p.contract ? withProject(s("contract")) : "", name: s("name") };
        if (p.action === "accepted") return t(p.visit_on ? "sub_reply_accepted_on" : "sub_reply_accepted", { ...v, date: fmt.payDay(s("visit_on")) });
        if (p.action === "declined") return t(p.reason ? "sub_reply_declined_reason" : "sub_reply_declined", { ...v, reason: s("reason") });
        if (p.action === "done") return t("sub_reply_done", v);
        return t("sub_reply_waiting", v);
      }
      case "sub_backcharge":
        return t("sub_backcharge", { number: doc(s("number")), contract: p.contract ? withProject(s("contract")) : "", name: s("name"), amount: fmt.money(Number(p.amount ?? 0)) });
      case "sub_payment_not_received": {
        const v = { name: s("name"), number: doc(s("number")), voucher: doc(s("voucher")), amount: fmt.money(Number(p.amount ?? 0)) };
        return p.received ? t("sub_payment_received_after", v) : t("sub_payment_not_received", { ...v, note: p.note ? `: ${s("note")}` : "" });
      }
      case "sub_agreement_signed": {
        const v = { name: s("name"), number: doc(s("number")), agreement: doc(s("agreement")), contract: p.contract ? t("sub_agreement_in", { contract: withProject(s("contract")) }) : "" };
        return p.remark ? t("sub_agreement_remark", { ...v, remark: s("remark") }) : t("sub_agreement_signed", v);
      }
      case "sub_order_answer": {
        const v = { name: s("name"), contract: p.contract ? t("sub_agreement_in", { contract: withProject(s("contract")) }) : "" };
        return p.action === "accepted" ? t("sub_order_accepted", v) : t("sub_order_declined", { ...v, reason: s("reason") });
      }
      case "owner_advance": {
        // a day that can't be read never breaks the bell
        const dayOf = (k: string) => fmt.digits(ownerReminderDay(s(k)));
        const v = { amount: fmt.money(Number(p.amount ?? 0)), day: dayOf("moved_on") };
        if (p.due_on) return Number(p.days) <= 0 ? t("owner_advance_due_today", v) : t("owner_advance_late", { ...v, due: dayOf("due_on") });
        return t("owner_advance_open", { ...v, days: Number(p.days ?? 0) });
      }
      case "sub_link_expiring":
        // a day that can't be read never breaks the bell: the line without it
        return t("sub_link_expiring", { name: s("name"), date: /^\d{4}-\d{2}-\d{2}$/.test(s("day")) ? fmt.payDay(s("day")) : "" });
      case "subcontractor_payday":
        return Number(p.late) > 0.005
          ? t("sub_payday_late", { n: Number(p.count ?? 0), amount: fmt.money(Number(p.amount ?? 0)), late: fmt.money(Number(p.late)) })
          : t("sub_payday", { n: Number(p.count ?? 0), amount: fmt.money(Number(p.amount ?? 0)) });
      case "agreement_review":
        // a stage his payment was on left the order: it moved to the final stage (Munira, Dec 2026)
        if (p.stage_moved) return t("agreement_stage_moved", { number, name: s("name"), seq: fmt.number(Number(p.seq ?? 0)), from: iso(s("stage_moved")), stage: iso(s("stage")) });
        if (p.cancelled) return t("agreement_cancel_overpaid", { number, name: s("name"), amount: fmt.money(Number(p.overpaid ?? 0)) });
        if (p.adjusted != null) return t("agreement_adjusted", { number, addendum: doc(s("addendum")), count: fmt.number(Number(p.adjusted)) });
        if (p.overpaid != null) return t("agreement_overpaid", { number, addendum: doc(s("addendum")), name: s("name"), amount: fmt.money(Number(p.overpaid)) });
        return t(s("addendum").startsWith("MS-") ? "agreement_review_measure" : "agreement_review", { number, addendum: doc(s("addendum")), count: fmt.number(Number(p.count ?? 0)) });
      case "quote_accepted":
        return t("quote_accepted", { number, name: s("name") });
      case "quote_needs_vat":
        return t(p.opened ? "quote_needs_vat_opened" : "quote_needs_vat", { number, name: s("name") });
      case "quote_opened":
      case "contract_opened":
        return t(n.kind, { number, name: s("name") });
      case "quote_changes_requested":
        return t("quote_changes_requested", { number, note: s("note") });
      case "quote_rejected":
        return s("note") ? t("quote_rejected_reason", { number, note: s("note") }) : t("quote_rejected", { number });
      case "commission_due":
        return t("commission_due", { number, name: s("marketer"), amount: fmt.money(Number(p.amount ?? 0)) });
      case "measurement_approved":
        return t("measurement_approved", { number, measurement: doc(s("measurement")), amount: fmt.money(Number(p.amount ?? 0)) });
      case "measurement_objected":
        return t("measurement_objected", { number, measurement: doc(s("measurement")) });
      case "commission_overpaid":
        return t("commission_overpaid", { number, name: s("marketer"), amount: fmt.money(Number(p.amount ?? 0)) });
      case "price_rise":
        return t("price_rise", { supplier: s("supplier"), material: s("material"), size: packSize(p), from: fmt.money(Number(p.from ?? 0)), to: fmt.money(Number(p.to ?? 0)), percent: fmt.number(Number(p.percent ?? 0)) });
      case "price_drop":
        return t(p.basis === "preferred" ? "price_drop_preferred" : "price_drop_usual", { supplier: s("supplier"), material: s("material"), size: packSize(p), from: fmt.money(Number(p.from ?? 0)), to: fmt.money(Number(p.to ?? 0)), percent: fmt.number(Number(p.percent ?? 0)) });
      case "price_stale":
        return t("price_stale", { count: fmt.number(Number(p.count ?? 0)), days: fmt.number(Number(p.days ?? 0)) });
      case "quote_price_rise":
        return t("quote_price_rise", { number, material: s("material"), size: packSize(p), from: fmt.money(Number(p.from ?? 0)), to: fmt.money(Number(p.to ?? 0)), percent: fmt.number(Number(p.percent ?? 0)) });
      case "service_request":
        return t(p.moved ? "service_request_moved" : "service_request", { number, name: s("name"), city: s("city"), when: s("date") ? `${fmt.dayMonth(s("date"))} ${s("time")}`.trim() : "" });
      case "transfer_proof":
        return p.waiting
          ? t("transfer_proof_waiting", { client: s("client"), amount: fmt.money(Number(p.amount ?? 0)), label: s("label"), number, days: fmt.number(Number(p.waiting)) })
          : t(p.flagged ? "transfer_proof_flagged" : "transfer_proof", { client: s("client"), amount: fmt.money(Number(p.amount ?? 0)), label: s("label"), number });
      case "wa_message":
        return s("body") ? t("wa_message", { name: s("name"), body: s("body") }) : t("wa_message_kind", { name: s("name"), kind: t(`wa_kind_${kindLabel(s("kind"))}`) });
      case "measurement_waiting":
        return t("measurement_waiting", { number, measurement: doc(s("measurement")), days: fmt.number(Number(p.days ?? 0)) });
      case "measurement_credit":
        return t("measurement_credit", { number, measurement: doc(s("measurement")), amount: fmt.money(Number(p.amount ?? 0)) });
      case "doc_expiry":
        return Number(p.days) <= 0
          ? t("doc_expired", { doc: t(`doc_${s("doc")}`), name: s("name") })
          : t("doc_expiry", { doc: t(`doc_${s("doc")}`), name: s("name"), days: fmt.number(Number(p.days)) });
      default: {
        // every kind needs its text here: a new kind without one fails the type check
        const missing: never = n.kind;
        return missing && "";
      }
    }
  };
}
