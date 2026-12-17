"use client";
import { AlertTriangle, FileText } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { Badge } from "@/components/ui/badge";
import { Segmented } from "@/components/ui/segmented";
import { useInvoiceLine } from "@/components/finance/invoice-document";
import type { InvoicesPageData } from "@/lib/data/invoices";
import { invoiceRemaining, invoiceStatus, type InvoiceStatus } from "@/lib/invoices";

const TONE: Record<InvoiceStatus, "success" | "warning" | "danger" | "neutral"> = { paid: "success", partial: "warning", overdue: "danger", due: "neutral" };
type Filter = "all" | "open" | "overdue" | "paid" | "subs";
type RowStatus = InvoiceStatus | "offset" | "credited";
const SUB_TONE = { offset: "success", credited: "neutral" } as const;

/** All invoices: what's billed, received and outstanding; each opens the printable invoice. */
export function InvoicesView({ data, base = "", today }: { data: InvoicesPageData; base?: string; today: string }) {
  const t = useTranslations("invoice");
  const lineOf = useInvoiceLine();
  const { fmt } = useFormatter();
  const [filter, setFilter] = React.useState<Filter>("open");
  // ours to subcontractors (4هـ-3) are settled by offset: their own chip, never in the clients' figures
  const rows = data.invoices.map((i) => ({
    ...i,
    status: (i.party === "subcontractor" ? ((i.credited ?? 0) >= i.total - 0.005 ? "credited" : "offset") : invoiceStatus(i, today)) as RowStatus,
  }));
  const clients = rows.filter((i) => i.party !== "subcontractor");
  const subs = rows.filter((i) => i.party === "subcontractor");
  const shown =
    filter === "subs" ? subs
    : filter === "all" ? rows
    : clients.filter((i) => (filter === "paid" ? i.status === "paid" : filter === "overdue" ? i.status === "overdue" : i.status !== "paid"));
  const sum = (f: (i: (typeof rows)[number]) => number) => clients.reduce((s, i) => s + f(i), 0);
  const kpis = [
    // the figures are the clients' only: said so once ours to subcontractors are in the list (Sara)
    { label: t(subs.length ? "kBilledClients" : "kBilled"), value: sum((i) => i.total) },
    { label: t("kReceived"), value: sum((i) => Math.min(i.paid, i.total)) },
    { label: t("kOutstanding"), value: sum((i) => invoiceRemaining(i)), tone: "text-primary" },
    { label: t("kOverdue"), value: sum((i) => (i.status === "overdue" ? invoiceRemaining(i) : 0)), tone: "text-danger" },
  ];
  return (
    <div className="grid gap-6">
      {data.vatRegistered && !data.qoyodEnabled && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-3 text-[13px]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("vatNeedsQoyod")}
        </p>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3">
        {kpis.map((k) => (
          <div key={k.label} className="@container rounded-3xl border border-border bg-surface p-4">
            <p className="text-[13px] text-muted-foreground">{k.label}</p>
            <p className={`mt-1 text-[max(1rem,min(10cqi,1.375rem))] font-extrabold whitespace-nowrap tabular-nums ${k.tone ?? ""}`}>{fmt.money(k.value)}</p>
          </div>
        ))}
      </div>
      <Segmented<Filter>
        natural
        name={t("filter")}
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: t("fAll") },
          { value: "open", label: t("fOpen") },
          { value: "overdue", label: t("fOverdue") },
          { value: "paid", label: t("fPaid") },
          ...(subs.length ? [{ value: "subs" as const, label: t("fSubs") }] : []),
        ]}
      />
      {shown.length === 0 ? (
        <p className="rounded-3xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{data.invoices.length ? t("emptyFilter") : t("empty")}</p>
      ) : (
        <ul className="grid gap-2">
          {shown.map((i) => (
            <li key={i.id}>
              <Link href={`${base}/invoices/${i.number}`} className="grid gap-2 rounded-2xl border border-border bg-surface px-4 py-3 hover:border-primary/40 sm:grid-cols-[1fr_auto] sm:items-center">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2 font-bold">
                    <FileText className="size-4 text-primary" />
                    <bdi dir="ltr" className="font-latin">{i.number}</bdi>
                    <span className="font-normal text-muted-foreground">{i.client}</span>
                  </span>
                  <span className="block truncate text-[12px] text-muted-foreground">
                    <bdi dir="ltr" className="font-latin">{i.contract}</bdi>{i.project && <span data-testid="list-project"> · {i.project}</span>} · {i.party === "subcontractor" ? t("subListLine") : lineOf(i).line}{i.party !== "subcontractor" && <> · {t("dueOn", { date: fmt.date(i.due_date) })}</>}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2 sm:justify-end">
                  {i.qoyod === "done" && <Badge tone="info">{t("inQoyod")}</Badge>}
                  {i.party === "subcontractor" && <Badge tone="info" data-testid="invoice-sub-badge">{t("subBadge")}</Badge>}
                  <Badge tone={i.status === "offset" || i.status === "credited" ? SUB_TONE[i.status] : TONE[i.status]}>{t(`st_${i.status}`)}</Badge>
                  <span className="font-bold tabular-nums">{fmt.money(i.total)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Links under an invoice: its contract (only for quotes.view — else plain text) and the receipt vouchers it was paid with. */
export function InvoiceLinks({ contract, canViewContract, receipts, creditNotes = [], base = "", sub, request }: { contract: string; canViewContract: boolean; receipts: { number: string; amount: number }[]; creditNotes?: { number: string; amount: number }[]; base?: string;
  /** ours to a subcontractor (4هـ-3): who it bills and the maintenance request behind it; a link only with that page's permission */
  sub?: { name: string; href: string | null } | null; request?: { number: string; href: string | null } | null }) {
  const t = useTranslations("invoice");
  const { fmt } = useFormatter();
  const no = <bdi dir="ltr" className="font-latin">{contract}</bdi>;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
      {canViewContract ? (
        <Link href={`${base}/projects/${contract}`} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          {t("contractLink")} {no}
        </Link>
      ) : (
        <span className="text-muted-foreground" data-testid="invoice-contract-text">
          {t("contractLink")} {no}
        </span>
      )}
      {sub && (sub.href ? (
        <Link href={`${base}${sub.href}`} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="invoice-sub-link">{t("subLink")} <bdi>{sub.name}</bdi></Link>
      ) : (
        <span className="text-muted-foreground" data-testid="invoice-sub-link">{t("subLink")} <bdi>{sub.name}</bdi></span>
      ))}
      {request && (request.href ? (
        <Link href={`${base}${request.href}`} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="invoice-request-link">{t("requestLink")} <bdi dir="ltr" className="font-latin">{request.number}</bdi></Link>
      ) : (
        <span className="text-muted-foreground" data-testid="invoice-request-link">{t("requestLink")} <bdi dir="ltr" className="font-latin">{request.number}</bdi></span>
      ))}
      {receipts.map((r) => (
        <Link key={r.number} href={`${base}/print/receipts/${r.number}`} target="_blank" className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          {t("receiptLink")} <bdi dir="ltr" className="font-latin">{r.number}</bdi> · {fmt.money(r.amount)}
        </Link>
      ))}
      {creditNotes.map((c) => (
        <Link key={c.number} href={`${base}/print/credit-notes/${c.number}`} target="_blank" className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          {t("creditLink")} <bdi dir="ltr" className="font-latin">{c.number}</bdi> · {fmt.money(c.amount)}
        </Link>
      ))}
    </p>
  );
}
