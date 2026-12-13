"use client";
import { AlertTriangle, Banknote, Send } from "lucide-react";
import { projectLabel, waProjectName } from "@/lib/project-label";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { useActionRunner } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import type { ActionResult } from "@/lib/actions";
import type { OwnerFinance, PaymentRow } from "@/lib/data/finance";
import { projectHref } from "@/lib/finance";
import { cn } from "@/lib/utils";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { usePaymentDue } from "@/components/contracts/contract-terms";
import { RecordPaymentDialog } from "@/components/finance/record-payment-dialog";
import { TransferProofs, type TransferProofActions } from "@/components/finance/transfer-proofs";
import { proofsFor, type TransferProofItem } from "@/lib/transfers";
import { InputVatView, type InputVatActions } from "@/components/finance/input-vat-view";
import type { InputVatData } from "@/lib/data/input-vat";

export type ReportActions = {
  record: (i: Record<string, unknown>) => Promise<ActionResult>;
  /** a transfer recorded with the bank's proof attached */
  recordProof?: (fd: FormData) => Promise<ActionResult>;
  expected: (i: Record<string, unknown>) => Promise<ActionResult>;
  /** ask the client for a payment no stage confirmation will request (material supply, custom, stage not on the project) */
  request?: (i: Record<string, unknown>) => Promise<ActionResult>;
  /** transfer receipts from the client pages: confirm (records the money) / reject */
  transfer?: TransferProofActions;
  /** purchase VAT: close a quarter as «حصّلتها» / reopen it */
  vat?: InputVatActions;
};

/** §3.7 collections (due, received, outstanding per client) and §3.16 profit detail. */
export function ReportsView({
  f,
  actions,
  proofs = [],
  hasBank = false,
  base = "",
  inputVat = null,
  initialTab = "collect",
}: {
  f: OwnerFinance;
  actions?: ReportActions;
  proofs?: TransferProofItem[];
  hasBank?: boolean;
  base?: string;
  /** «ضريبة المشتريات» (finance.view + purchases.view; null = no tab) */
  inputVat?: InputVatData | null;
  initialTab?: "collect" | "profit" | "vat";
}) {
  const t = useTranslations("finance");
  const [tab, setTab] = React.useState<"collect" | "profit" | "vat">(initialTab === "vat" && !inputVat ? "collect" : initialTab);
  // purchase VAT is a tab of «المالية» of its own (Sara, Dec 2026); collections and profit share this one
  const options = [{ value: "collect" as const, label: t("tabCollect") }, { value: "profit" as const, label: t("tabProfit") }];
  return (
    <div className="grid min-w-0 gap-5 [&>*]:min-w-0">
      {tab !== "vat" && <Segmented name={t("view")} value={tab} onChange={setTab} options={options} className="justify-self-start" />}
      {tab === "collect" ? <Collections f={f} actions={actions} proofs={proofs} hasBank={hasBank} base={base} /> : tab === "profit" ? <ProfitTable f={f} base={base} /> : inputVat ? <InputVatView data={inputVat} actions={actions?.vat} base={base} /> : null}
    </div>
  );
}

function Collections({ f, actions, proofs, hasBank, base }: { f: OwnerFinance; actions?: ReportActions; proofs: TransferProofItem[]; hasBank: boolean; base: string }) {
  const tt = useTranslations("transfers");
  const t = useTranslations("finance");
  const tw = useTranslations("wa");
  const dueOf = usePaymentDue();
  // the payment with when it falls due, as in the contract (settlement / additional-work rows keep their name)
  // every schedule payment carries «الدفعة n», so «تُسجَّل بعد الدفعة n» finds its number on the screen (Sara, Dec 2026)
  const tc = useTranslations("contract");
  const lineOf = (p: PaymentRow) =>
    p.kind === "measurement" ? p.label : p.due_event === "stage" || !p.seq || p.id.startsWith("ad:") || !p.due_event ? dueOf(p).line : `${tc("paymentN", { n: p.seq })} · ${dueOf({ ...p, seq: null }).line}`;
  const { fmt } = useFormatter();
  const [paying, setPaying] = React.useState<PaymentRow | null>(null);
  const { run, pending } = useActionRunner();
  const [show, setShow] = React.useState<"open" | "all">("open");
  // a payment with a receipt waiting stays in view (it may have been recorded meanwhile: close it there)
  const waiting = proofs.filter((x) => x.status === "pending");
  const rows = f.payments.filter((p) => (show === "open" ? p.outstanding > 0 || proofsFor(waiting, p.id).length > 0 : true));
  const groups = [...new Set(rows.map((r) => r.contract))].map((contract) => ({ contract, rows: rows.filter((r) => r.contract === contract) }));
  if (!f.payments.length) return <EmptyState icon={<Banknote />} title={t("noPaymentsTitle")} description={t("noPaymentsBody")} />;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[14px]">
          {t("outstanding")}: <span className="font-latin font-bold tabular-nums">{fmt.money(f.kpis.outstanding)}</span>
        </p>
        <Segmented name={t("show")} value={show} onChange={setShow} options={[{ value: "all", label: t("showAll") }, { value: "open", label: t("showOpen") }]} />
      </div>
      {waiting.length > 0 && (
        <p className="rounded-2xl bg-warning-soft/60 px-4 py-2.5 text-[13px] font-semibold" data-testid="transfer-waiting">
          {tt("waiting", { count: waiting.length })}
        </p>
      )}
      {groups.map((g) => (
        <section key={g.contract} className="grid gap-2 rounded-3xl border border-border bg-surface p-5">
          <ProjectName href={projectHref(g.contract, f.links)} base={base} className="font-bold">
            {g.rows[0].client}{g.rows[0].project && <span data-testid="list-project"> · {g.rows[0].project}</span>} · <DocNo>{g.contract}</DocNo>
          </ProjectName>
          <ul className="grid gap-2">
            {g.rows.map((p) => (
              <li key={p.id} className={cn("grid gap-2 rounded-2xl p-3 sm:grid-cols-[1fr_auto]", p.late ? "bg-danger-soft/60" : "bg-surface-sunken/50")}>
                <div className="grid gap-0.5 text-[13px]">
                  <p className="flex flex-wrap items-center gap-2 font-bold">
                    {lineOf(p)}
                    <Badge tone={p.status === "paid" ? "success" : p.status === "requested" ? "warning" : "neutral"}>{t(`pay_${p.status}`)}</Badge>
                    {p.late && (
                      <Badge tone="danger">
                        <AlertTriangle className="size-3" /> {t("late")}
                      </Badge>
                    )}
                  </p>
                  <p className="text-muted-foreground">
                    {fmt.money(p.amount)}
                    {p.paid > 0 && ` · ${t("received")} ${fmt.money(p.paid)}`}
                    {p.outstanding > 0 && ` · ${t("left")} ${fmt.money(p.outstanding)}`}
                    {p.paid_at && ` · ${fmt.date(p.paid_at)}`}
                  </p>
                  {p.outstanding > 0 && (
                    <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
                      {t("expectedOn")}
                      {f.canManage && actions && !p.id.startsWith("ad:") ? (
                        <ExpectedDate id={p.id} value={p.expected} save={actions.expected} />
                      ) : (
                        <span className="font-latin">{fmt.date(p.expected)}</span>
                      )}
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 self-center">
                  {/* never ask the client for a payment held back by an earlier one (it is asked for once that is paid) */}
                  {p.status === "requested" && p.outstanding > 0 && !p.waitsFor && (
                    <WhatsAppButton
                      phone={p.client_phone}
                      label={tw("btnRemind")}
                      text={
                        p.late && p.requested_at
                          ? tw("payLate", { name: p.client, label: lineOf(p), project: waProjectName(p.project, p.contract), amount: fmt.money(p.outstanding), days: Math.max(1, Math.round((Date.parse(f.today) - Date.parse(p.requested_at.slice(0, 10))) / 86_400_000)), org: f.orgName ?? "", upload: hasBank ? tw("payUpload") : "" })
                          : tw("payRequest", { name: p.client, label: lineOf(p), project: waProjectName(p.project, p.contract), amount: fmt.money(p.outstanding), org: f.orgName ?? "", upload: hasBank ? tw("payUpload") : "" })
                      }
                    />
                  )}
                  {f.canManage && actions?.request && p.status === "pending" && p.requestable && (
                    <Button size="sm" variant="secondary" loading={pending} onClick={() => run(() => actions.request!({ payment_id: p.id }))}>
                      <Send /> {t("requestPayment")}
                    </Button>
                  )}
                  {/* recorded in order: one held back by an earlier payment has no button; «تُسجَّل بعد …» once asked for (as on the project file) */}
                  {f.canManage && p.outstanding > 0 && (p.waitsFor ? (
                    p.status === "requested" ? <span className="text-[12px] text-muted-foreground" data-testid="pay-waits">{t("waitsForPayment", { n: p.waitsFor })}</span> : null
                  ) : (
                    // clay only for money asked for; an early payment stays quiet (Sara, Dec 2026)
                    <Button size="sm" variant={p.status === "requested" ? "primary" : "secondary"} onClick={() => setPaying(p)}>
                      <Banknote /> {t("recordPayment")}
                    </Button>
                  ))}
                </div>
                <div className="sm:col-span-2">
                  <TransferProofs
                    proofs={proofsFor(proofs, p.id)}
                    left={p.outstanding}
                    description={`${projectLabel(p.client, p.project)} · ${lineOf(p)}`}
                    today={f.today}
                    canDecide={f.canManage}
                    actions={actions?.transfer}
                    client={{ name: p.client, phone: p.client_phone, project: waProjectName(p.project, p.contract), org: f.orgName ?? "" }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {paying && <PayDialog p={paying} line={lineOf(paying)} today={f.today} onClose={() => setPaying(null)} record={actions?.record} recordProof={actions?.recordProof} />}
    </div>
  );
}

function ExpectedDate({ id, value, save }: { id: string; value: string; save: ReportActions["expected"] }) {
  const { run } = useActionRunner();
  const [v, setV] = React.useState(value);
  return (
    <Input
      type="date"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && /^\d{4}-\d{2}-\d{2}$/.test(v) && run(() => save({ payment_id: id, date: v }), { silent: true })}
      className="h-9 w-40 max-w-full px-1.5 text-[12px]"
    />
  );
}

function PayDialog({ p, line, today, onClose, record, recordProof }: { p: PaymentRow; line: string; today: string; onClose: () => void; record?: ReportActions["record"]; recordProof?: ReportActions["recordProof"] }) {
  return (
    <RecordPaymentDialog
      description={`${projectLabel(p.client, p.project)} · ${line}`}
      outstanding={p.outstanding}
      today={today}
      onClose={onClose}
      submit={record && ((v) => record({ payment_id: p.id, ...v }))}
      proof={{ target: p.id, submit: recordProof }}
    />
  );
}

function ProfitTable({ f, base }: { f: OwnerFinance; base: string }) {
  const t = useTranslations("finance");
  const tp = useTranslations("pricing");
  const { fmt } = useFormatter();
  const months = [...new Set(f.profits.map((p) => p.month))].sort().reverse();
  if (!f.profits.length) return <EmptyState icon={<Banknote />} title={t("noProjects")} />;
  return (
    <div className="grid gap-4">
      <section className="rounded-3xl border border-border bg-surface p-5">
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-[640px] border-collapse text-[13px]">
            <thead>
              <tr className="text-[12px] text-muted-foreground">
                <th className="px-2 py-2 text-start font-normal">{t("project")}</th>
                <th className="px-2 py-2 text-end font-normal">{t("revenue")}</th>
                <th className="px-2 py-2 text-end font-normal">{t("estCost")}</th>
                <th className="px-2 py-2 text-end font-normal">{t("actCost")}</th>
                <th className="px-2 py-2 text-end font-normal">{t("expectedProfit")}</th>
                <th className="px-2 py-2 text-end font-normal">{t("actualProfit")}</th>
              </tr>
            </thead>
            <tbody className="font-latin tabular-nums">
              {f.profits.map((p) => (
                <tr key={p.id} className={cn("border-t border-border", p.losing && "bg-danger-soft/40")}>
                  <td className="px-2 py-2 font-sans">
                    <ProjectName href={projectHref(p.number, f.links)} base={base} className="font-bold">
                      {p.client}
                    </ProjectName>
                    <p className="text-[11px] text-muted-foreground">
                      {tp(`kind_${p.service}`)} · <DocNo>{p.number}</DocNo> · {p.progress}%
                    </p>
                  </td>
                  <td className="px-2 py-2 text-end">{fmt.money(p.revenue)}</td>
                  <td className="px-2 py-2 text-end">{p.estimatedCost == null ? "—" : fmt.money(p.estimatedCost)}</td>
                  <td className="px-2 py-2 text-end">{fmt.money(p.actualCost)}</td>
                  <td className="px-2 py-2 text-end">
                    {p.expected == null ? "—" : fmt.money(p.expected)}
                    {p.expectedMargin != null && <span className="block text-[11px] text-muted-foreground">{fmt.number(p.expectedMargin, 1)}%</span>}
                  </td>
                  <td className={cn("px-2 py-2 text-end font-bold", p.actual < 0 && "text-danger")}>
                    {fmt.money(p.actual)}
                    {p.actualMargin != null && <span className="block text-[11px] font-normal text-muted-foreground">{fmt.number(p.actualMargin, 1)}%</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] text-subtle-foreground">{t(f.labourHidden ? "profitNoteHidden" : "profitNote")}</p>
      </section>
      <section className="grid gap-2 rounded-3xl border border-border bg-surface p-5">
        <p className="font-bold">{t("byMonth")}</p>
        {months.map((m) => {
          const rs = f.profits.filter((p) => p.month === m);
          return (
            <p key={m} className="flex flex-wrap justify-between gap-2 border-t border-border/60 pt-1 text-[13px]">
              <span>{fmt.monthYear(`${m}-01T12:00:00Z`)}</span>
              <span className="font-latin tabular-nums">
                {t("revenue")} {fmt.money(rs.reduce((a, r) => a + r.revenue, 0))} · {t("expectedProfit")} {fmt.money(rs.reduce((a, r) => a + (r.expected ?? 0), 0))} · {t("actualProfit")}{" "}
                {fmt.money(rs.reduce((a, r) => a + r.actual, 0))}
              </span>
            </p>
          );
        })}
      </section>
    </div>
  );
}

/** A project's name: a link to the contract (quotes.view) or the project (projects.view), else plain text. */
function ProjectName({ href, base, className, children }: { href: string | null; base: string; className?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={`${base}${href}`} className={cn(className, "hover:text-primary")}>
      {children}
    </Link>
  ) : (
    <span className={className}>{children}</span>
  );
}
