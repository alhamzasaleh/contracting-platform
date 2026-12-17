"use client";
import { kindKey, viewSupply } from "@/lib/items";
import { measureStatusKey } from "@/lib/measurements";
import { ShareProjectLink } from "@/components/portal/share-link";
import { useAutoSentToast } from "@/lib/client/wa-auto";
import { useInvoiceLine } from "@/components/finance/invoice-document";
import { RewardLine } from "@/components/marketers/reward-line";
import { DocNo } from "@/components/doc-no";
import { Wallet, AlertTriangle, MoreHorizontal, Receipt, CalendarClock, CalendarDays, Check, ClipboardList, Grid3x3, Copy, FileSignature, HardHat, Link2, MessageCircle, Pencil, Plus, Printer, Ruler, Send, ShoppingCart, Trash2, Wrench, XCircle, IdCard } from "lucide-react";
import Link from "next/link";
import { Fold } from "@/components/ui/fold";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MEASURE_TONE, RefundDialog, type MeasurementActions } from "@/components/projects/measurements";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { NumberInput, useActionRunner } from "@/components/forms/form-kit";
import { QuoteDocument, type DocOrg } from "@/components/quotes/quote-document";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/actions";
import { addendumPaymentRows, capPercent, defaultStageSchedule, orderStageRows, portalHeadline, contractPaymentRows, firstPaymentWarning, hasWarranty, lastValidDay, percentSum, portalLinkState, scheduleAmounts, type DueEvent } from "@/lib/contracts";
import { RecordPaymentDialog } from "@/components/finance/record-payment-dialog";
import { TransferProofs, type TransferProofActions } from "@/components/finance/transfer-proofs";
import { proofsFor } from "@/lib/transfers";
import type { ContractDetail, ContractDraft, ContractListItem } from "@/lib/data/contracts";
import type { ContractStatus } from "@/lib/supabase/database.types";
import { toNumber } from "@/lib/validation/numbers";
import { anyTeamFree, spanOf, suggestStart, type Entry, type TeamInfo } from "@/lib/schedule";
import { deviceLabel } from "@/lib/device-label";
import { cn, iso, ltr } from "@/lib/utils";
import { portalWaKey } from "@/lib/portal-flow";
import { remainingAmount } from "@/lib/finance";
import { usePaymentName } from "@/components/portal/portal-bank";
import { ReceiptsList } from "@/components/finance/receipts-list";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { ClausesPanel } from "./clauses-panel";
import type { ContractTermsConfig } from "@/lib/contracts/terms";
import { AddendaSection, type AddendaActions } from "./addenda-section";
import { ContractTerms, usePaymentDue, type ContractOrg } from "./contract-terms";
import { waProjectName } from "@/lib/project-label";

const TONE: Record<ContractStatus, "neutral" | "primary" | "success" | "danger"> = { draft: "neutral", sent: "primary", accepted: "success", cancelled: "danger" };

export function ContractsView({ contracts, base = "" }: { contracts: ContractListItem[]; base?: string }) {
  const t = useTranslations("contract");
  const tq = useTranslations("quotes");
  const { fmt } = useFormatter();
  if (!contracts.length) return <EmptyState icon={<FileSignature />} title={t("emptyTitle")} description={t("emptyBody")} />;
  return (
    <ul className="grid gap-2">
      {contracts.map((c) => (
        <li key={c.id}>
          <Link href={`${base}/projects/${c.number}`} className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 hover:border-primary/40">
            <span>
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-[15px] font-bold">{c.client}{c.title && <span className="font-normal text-muted-foreground" data-testid="list-project"> · {c.title}</span>}</span>
                <Badge>{tq(`service_${kindKey(c.service, c.supply)}` as "service_items")}</Badge>
                <Badge tone={TONE[c.status]}>{t(`status_${c.status}`)}</Badge>
              </span>
              <span className="text-[12px] text-muted-foreground">
                <DocNo>{c.number}</DocNo> · {t("startsOn", { date: fmt.date(c.start_date) })}
              </span>
            </span>
            <span className="font-latin text-[16px] font-bold tabular-nums">{fmt.money(c.total)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

type Row = { label: string; percent: number | null; due_event: DueEvent; text?: string };

/** Create a contract from an issued quote, or edit a draft/sent one. */
export function ContractEditor({
  draft,
  onSave,
  base = "",
  busy,
}: {
  draft: ContractDraft;
  onSave?: (i: Record<string, unknown>) => Promise<ActionResult<{ number: string }>>;
  base?: string;
  /** teams and bookings, for the earliest-start suggestion (§3.9); null without schedule access */
  busy?: { teams: TeamInfo[]; entries: Entry[] } | null;
}) {
  const t = useTranslations("contract");
  const tp = useTranslations("pricing");
  const tq = useTranslations("quotes");
  const tinv = useTranslations("invoice");
  const ts = useTranslations("schedule");
  const { fmt } = useFormatter();
  const router = useRouter();
  const { run, pending } = useActionRunner();
  // default start: three days from now (computed once, outside render purity rules)
  const [start, setStart] = React.useState(() => draft.contract?.start_date ?? new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10));
  const [days, setDays] = React.useState(draft.contract?.duration_days ?? draft.suggestedDays);
  const [warranty, setWarranty] = React.useState(draft.contract?.warranty_months ?? draft.defaultWarranty);
  const [notes, setNotes] = React.useState(draft.contract?.notes ?? "");
  // each payment falls due on signing or on one of the service's stages (owner, Dec 2026)
  // a saved schedule opens in the order the database keeps (signing first, stages in their order)
  const [rows, setRowsRaw] = React.useState<Row[]>(() =>
    draft.payments.length
      ? orderStageRows(draft.payments, draft.stages)
      : defaultStageSchedule(draft.stages).map((r) => ({ ...r, percent: null, label: r.due_event === "signing" ? t("event_signing") : r.label })),
  );
  // stage payments stay in the stages' order (the database refuses another)
  const setRows = (f: (r: Row[]) => Row[]) => setRowsRaw((r) => orderStageRows(f(r), draft.stages));
  const stageNames = draft.stages.map((s) => s.name);
  const whenOf = (r: Row) => (r.due_event === "stage" ? `stage:${r.label}` : r.due_event);
  const setWhen = (i: number, value: string) =>
    setRow(i, value.startsWith("stage:") ? { due_event: "stage", label: value.slice(6) } : { due_event: value as DueEvent, label: rows[i].due_event === "stage" ? t(`event_${value}` as "event_signing") : rows[i].label });
  // a new payment: the next stage no payment is on yet
  const nextStage = () => {
    const used = new Set(rows.filter((r) => r.due_event === "stage").map((r) => r.label));
    const last = Math.max(-1, ...rows.filter((r) => r.due_event === "stage").map((r) => stageNames.indexOf(r.label)));
    return stageNames.find((n, k) => k > last && !used.has(n)) ?? stageNames.find((n) => !used.has(n)) ?? null;
  };
  const percents = rows.map((r) => r.percent ?? 0);
  const sum = percentSum(percents);
  const amounts = scheduleAmounts(draft.quote.total, percents);
  const warn = draft.materialCost != null && rows.length ? firstPaymentWarning(amounts[0] ?? 0, draft.materialCost) : null;
  const [today] = React.useState(() => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10));
  const plan = React.useMemo(() => {
    if (!busy || !busy.teams.length || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
    const exclude = draft.contract ? { contract_id: draft.contract.id } : undefined;
    return {
      // the team priced on the quote, when known (G1)
      free: anyTeamFree(busy.teams, busy.entries, draft.quote.service, spanOf(start, days), exclude, draft.bookTeam),
      suggestion: suggestStart(busy.teams, busy.entries, draft.quote.service, today, days, exclude, draft.bookTeam),
    };
  }, [busy, start, days, today, draft.contract, draft.quote.service, draft.bookTeam]);
  const setRow = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const remaining = Math.max(0, Math.round((100 - sum) * 100) / 100);
  // typing a percentage can never push the total above 100 %
  const setPercent = (i: number, raw: string) => {
    const n = toNumber(raw);
    if (typeof n !== "number") return setRow(i, { percent: null, text: raw });
    const capped = capPercent(n, percents.filter((_, j) => j !== i));
    setRow(i, { percent: capped || null, text: capped === n ? raw : String(capped) });
  };
  // put the remainder on the first empty payment, else on the last one
  const fillRemaining = () => {
    const i = rows.findIndex((r) => !r.percent);
    const at = i >= 0 ? i : rows.length - 1;
    const v = Math.round(((rows[at].percent ?? 0) + remaining) * 100) / 100;
    setRow(at, { percent: v, text: String(v) });
  };

  return (
    // data-editor: the floating assistant steps aside on phones / iPad (Sara, Dec 2026)
    <div className="grid gap-6 min-[1150px]:grid-cols-[minmax(0,1fr)_340px]" data-editor>
      <div className="grid content-start gap-5">
        <section className="@container grid gap-4 rounded-3xl border border-border bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[15px] font-bold">
              {draft.client.name} · {tp(`kind_${draft.quote.service}`)}
            </p>
            <Badge>{tp(`pt_${draft.quote.projectType}`)}</Badge>
          </div>
          {!draft.contract && (
            <p className={cn("flex items-start gap-2 rounded-2xl px-3 py-2 text-[13px]", draft.quoteAccepted ? "bg-success-soft/50" : "bg-warning-soft")} data-testid="quote-accepted-note">
              {draft.quoteAccepted ? <Check className="mt-0.5 size-4 shrink-0 text-success" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
              <span>
                {draft.quoteAccepted
                  ? t("quoteAcceptedOnPage", { name: draft.quoteAccepted.name ?? draft.client.name, date: fmt.dateTime(draft.quoteAccepted.at) })
                  : t("quoteNotAcceptedOnPage")}
                {draft.quoteAccepted?.label && <> · {tq("decisionAcceptedOption", { label: draft.quoteAccepted.label })}</>}
              </span>
            </p>
          )}
          {/* sized by the card, not the screen: the card is narrow next to the side panel on an iPad */}
          <div className="field-row grid grid-cols-2 items-start gap-4 @lg:grid-cols-3">
            <Field id="ct-start" className="col-span-2 @lg:col-span-1" label={t("start")}>
              <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field id="ct-days" label={t("duration")} hint={t("durationHint", { n: draft.suggestedDays })}>
              <NumberInput defaultValue={days} onChange={(e) => setDays(Math.max(1, Math.round(Number(toNumber(e.target.value)) || 1)))} suffix={t("daysUnit")} />
            </Field>
            <Field id="ct-warranty" label={t("warranty")} hint={t("warrantyZeroHint")}>
              <NumberInput defaultValue={warranty} onChange={(e) => setWarranty(Math.max(0, Math.round(Number(toNumber(e.target.value)) || 0)))} suffix={t("monthsUnit")} />
            </Field>
          </div>
          {plan && !plan.free && (
            <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-3 text-[13px]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {ts("allBusy", { service: tp(`kind_${draft.quote.service}`) })}
            </p>
          )}
          {plan?.suggestion && plan.suggestion.date !== start && (
            <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
              <CalendarClock className="size-4 shrink-0 text-primary" />
              {ts("earliestHint", { date: fmt.date(plan.suggestion.date), team: plan.suggestion.team.name })}
              <Button type="button" size="sm" variant="soft" onClick={() => setStart(plan.suggestion!.date)}>
                {ts("applyDate")}
              </Button>
            </p>
          )}
        </section>

        <section className="@container grid gap-3 rounded-3xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between">
            <p className="text-[15px] font-bold">{t("payments")}</p>
            <span className={cn("font-latin text-[13px] font-bold", Math.abs(sum - 100) < 0.01 ? "text-success" : "text-danger")}>{t("sum", { n: fmt.number(sum, 2) })}</span>
          </div>
          <ul className="grid gap-2">
            {rows.map((r, i) => (
              // narrow card: the payment's name (delete at the end of its label), then "when" + %; wide card: all in one row
              <li key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,6.5rem)] items-end gap-2 rounded-2xl bg-surface-sunken/50 p-3 @2xl:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_6.5rem]">
                {/* a stage payment is named by its stage; signing (and an older contract's own events) keep a name */}
                <Field
                  id={`pl-${i}`}
                  label={t("payment")}
                  className="col-span-2 @2xl:col-span-1"
                  action={
                    <Button variant="ghost" size="icon-sm" aria-label={t("removePayment")} onClick={() => setRows((x) => x.filter((_, j) => j !== i))} disabled={rows.length === 1}>
                      <Trash2 />
                    </Button>
                  }
                >
                  {r.due_event === "stage" ? (
                    <p className="flex min-h-10 items-center text-[14px] font-medium" data-testid="pay-stage-name">{t("payStageName", { n: i + 1, stage: iso(r.label) })}</p>
                  ) : (
                    <Input value={r.label} onChange={(e) => setRow(i, { label: e.target.value })} />
                  )}
                </Field>
                <Field id={`pe-${i}`} label={t("when")} className="col-span-2 @2xl:col-span-1">
                  <NativeSelect value={whenOf(r)} onChange={(e) => setWhen(i, e.target.value)} data-testid="pay-when">
                    {/* one payment on signing (Sara, Dec 2026) */}
                    <option value="signing" disabled={rows.some((x, j) => j !== i && x.due_event === "signing")}>{t("due_signing")}</option>
                    {draft.stages.map((s) => (
                      <option key={s.name} value={`stage:${s.name}`} disabled={rows.some((x, j) => j !== i && x.due_event === "stage" && x.label === s.name)}>
                        {t("whenStage", { stage: iso(s.name) })}
                      </option>
                    ))}
                    {/* an older contract's own event, or a stage the service no longer has */}
                    {r.due_event !== "signing" && r.due_event !== "stage" && <option value={r.due_event}>{r.due_event === "custom" ? t("event_custom") : t(`due_${r.due_event}` as "due_signing")}</option>}
                    {r.due_event === "stage" && !stageNames.includes(r.label) && <option value={whenOf(r)}>{t("stageGone")}</option>}
                  </NativeSelect>
                </Field>
                <Field id={`pp-${i}`} label={t("percent")}>
                  <NumberInput value={r.text ?? (r.percent ?? "")} onChange={(e) => setPercent(i, e.target.value)} suffix="%" />
                </Field>
                <p className="self-center text-end font-latin text-[12px] text-muted-foreground tabular-nums @2xl:col-span-full @2xl:self-auto">{fmt.money(amounts[i] ?? 0)}</p>
                {r.due_event === "custom" && <p className="col-span-full text-[12px] text-muted-foreground">{t("customDueHint")}</p>}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" disabled={!nextStage()} onClick={() => { const s = nextStage(); if (s) setRows((x) => [...x, { label: s, percent: null, due_event: "stage" }]); }}>
              <Plus /> {t("addPayment")}
            </Button>
            {remaining > 0 && (
              <>
                <span className="font-latin text-[13px] text-muted-foreground">{t("remaining", { n: fmt.number(remaining, 2) })}</span>
                <Button variant="secondary" size="sm" onClick={fillRemaining}>
                  {t("fillRemaining")}
                </Button>
              </>
            )}
          </div>
          {draft.stages.length > 1 && <p className="text-[12px] text-muted-foreground">{t("payOrderNote")}</p>}
          {/* warn, don't block: the final handover with no payment on it */}
          {draft.stages.length > 0 && !rows.some((x) => x.due_event === "stage" && x.label === draft.stages[draft.stages.length - 1].name) && (
            <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-3 text-[13px]" data-testid="last-stage-no-payment">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {t("lastStageNoPayment", { stage: iso(draft.stages[draft.stages.length - 1].name) })}
            </p>
          )}
          {/* only once the first payment has a percentage (Sara, Dec 2026) */}
          {warn?.warn && rows[0]?.percent != null && (
            <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-3 text-[13px]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {t("warn75", { coverage: fmt.number(warn.coverage, 0), materials: fmt.money(draft.materialCost ?? 0) })}
            </p>
          )}
        </section>

        <Field id="ct-notes" label={t("notes")} hint={t("notesHint")}>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
        </Field>
      </div>

      <aside className="grid content-start gap-3 self-start rounded-3xl border-2 border-primary/30 bg-surface p-5 min-[1150px]:sticky min-[1150px]:top-24">
        <p className="text-[13px] text-muted-foreground">{t("total")}</p>
        <p className="font-latin text-[26px] font-extrabold tabular-nums">{fmt.money(draft.quote.total)}</p>
        <p className="text-[12px] text-muted-foreground">{t("fromQuote", { number: ltr(draft.quote.number), v: draft.quote.version })}</p>
        <Button
          loading={pending}
          disabled={Math.abs(sum - 100) >= 0.01 || rows.some((r) => !r.label.trim() || !r.percent)}
          onClick={() =>
            run(
              onSave &&
                (() =>
                  onSave({
                    ...(draft.contract ? { contract_id: draft.contract.id } : { quote_id: draft.quote.id }),
                    start_date: start,
                    duration_days: days,
                    warranty_months: warranty,
                    notes: notes.trim() || null,
                    payments: rows.map((r) => ({ label: r.label.trim(), percent: r.percent ?? 0, due_event: r.due_event })),
                  })),
              { onSuccess: (r) => r.ok && r.data && router.push(`${base}/projects/${r.data.number}`) },
            )
          }
        >
          {draft.contract ? t("saveChanges") : t("create")}
        </Button>
        {Math.abs(sum - 100) >= 0.01 ? (
          <p className="text-[12px] text-danger">{t("sumMust100")}</p>
        ) : (
          rows.some((r) => !r.label.trim() || !r.percent) && <p className="text-[12px] text-danger">{t("emptyPayment")}</p>
        )}
      </aside>
    </div>
  );
}

/** A contract: terms, payments, the client page link and the client's acceptance. */
export function ContractView({
  detail,
  org,
  actions,
  addendaActions,
  termsSave,
  requestPayment,
  recordPayment,
  recordProof,
  refundMeasurement,
  transferActions,
  hasTransferAccount,
  base = "",
  part = "all",
  rewardInCosts = false,
  onReviewOpen,
}: {
  /** the project file: a transfer receipt open for review (its bottom bar then steps aside — Sara, Dec 2026) */
  onReviewOpen?: (open: boolean) => void;
  /** inside the project file (owner, Dec 2026): one tab's sections, no header of its own */
  part?: "all" | "contract" | "payments";
  /** the file's costs tab shows the partner's reward: not again on the contract tab */
  rewardInCosts?: boolean;
  detail: ContractDetail;
  org: DocOrg & ContractOrg;
  actions?: {
    send: (i: Record<string, unknown>) => Promise<ActionResult<{ url: string | null }>>;
    revoke: (i: Record<string, unknown>) => Promise<ActionResult>;
    cancel: (i: Record<string, unknown>) => Promise<ActionResult>;
    /** a view-only link to this project for someone else */
    share?: (i: Record<string, unknown>) => Promise<ActionResult<{ url: string }>>;
    revokeShare?: (i: Record<string, unknown>) => Promise<ActionResult>;
    /** an order accepted with no subcontractor: link him (the project file's «يحتاج إجراء») */
    linkSub?: (i: Record<string, unknown>) => Promise<ActionResult>;
  };
  addendaActions?: AddendaActions;
  termsSave?: (i: { contract_id: string; terms: ContractTermsConfig }) => Promise<ActionResult>;
  /** ask the client for a payment no stage confirmation will request (quotes.manage or finance.manage) */
  requestPayment?: (i: { payment_id: string }) => Promise<ActionResult>;
  /** a payment received (finance.manage) — the same action as /reports */
  recordPayment?: (i: RecordInput) => Promise<ActionResult>;
  /** a transfer recorded with the bank's proof attached (finance.manage) */
  recordProof?: (fd: FormData) => Promise<ActionResult>;
  /** money owed back to the client after a measurement (finance.manage) */
  refundMeasurement?: MeasurementActions["refund"];
  /** transfer receipts the client sent from his page (finance.manage confirms / rejects) */
  transferActions?: TransferProofActions;
  /** the company has an account now (the client page's transfer card) — the document may show an older one */
  hasTransferAccount?: boolean;
  base?: string;
}) {
  const autoToast = useAutoSentToast();
  const ts = useTranslations("schedule");
  const tms = useTranslations("measure");
  const t = useTranslations("contract");
  const invoiceLineOf = useInvoiceLine(detail.contract.service);
  const paymentName = usePaymentName(detail.contract.service, viewSupply(detail.quote.view));
  const tpr = useTranslations("projects");
  const tq = useTranslations("quotes");
  const tpf = useTranslations("projectFile");
  const { fmt } = useFormatter();
  const tw = useTranslations("wa");
  const { run, pending } = useActionRunner();
  const [url, setUrl] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const { contract: c, client, link } = detail;
  const editable = detail.canManage && (c.status === "draft" || c.status === "sent");
  const first = detail.payments[0];
  const warn = detail.materialCost != null && first ? firstPaymentWarning(first.amount, detail.materialCost) : null;
  const phone = client.phone;
  const [today] = React.useState(() => detail.today ?? new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }));
  // before acceptance the link carries the quote/contract; after it the client follows the project
  const linkState = portalLinkState(c.status, detail.pageEnd ?? detail.warrantyEnd ?? null, today);
  // no warranty: the WhatsApp text never mentions it (owner, Dec 2026)
  const noW = !hasWarranty(c.warranty_months) && linkState.message === "projectLink" ? "NoWarranty" : "";
  const message = url ? tw(`${linkState.message}${noW}` as "projectLink", { name: client.name, org: org.name, url }) : "";
  // one link for every stage: without a fresh address, the text points to the link already in the chat
  const sameLinkText = tw(c.status === "accepted" && !hasWarranty(c.warranty_months) ? "projectSameLinkNoWarranty" : portalWaKey(c.status === "accepted" ? "project" : "contract", false), { name: client.name, org: org.name, project: waProjectName(detail.quote.title, c.number) });

  const show = (p: "contract" | "payments") => part === "all" || part === p;
  // internal: in the project file the contract tab opens on the client's link, the reward sits at its end (Sara, Dec 2026)
  const reward = detail.reward ? (
    <section className="grid rounded-3xl border border-dashed border-primary/40 bg-surface px-5 py-3 text-[13px]" data-testid="contract-reward">
      <RewardLine reward={detail.reward} base={base} />
    </section>
  ) : null;
  return (
    <div className="grid gap-6">
      {part === "all" && reward}
      {part === "all" && <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border bg-surface p-5">
        <div>
          <p className="flex flex-wrap items-center gap-2">
            <DocNo className="text-[18px] font-bold">{c.number}</DocNo>
            <Badge tone={TONE[c.status]}>{t(`status_${c.status}`)}</Badge>
            <Badge>{tq(`service_${kindKey(c.service, viewSupply(detail.quote.view))}` as "service_items")}</Badge>
          </p>
          {detail.quote.title && <p className="text-[15px] font-bold" data-testid="detail-project">{detail.quote.title}</p>}
          <p className="text-[13px] text-muted-foreground">
            <Link href={`${base}/clients/${client.number}`} className="hover:underline">
              {client.name}
            </Link>
            {" · "}
            <Link href={`${base}/quotations/${detail.quote.number}`} className="font-latin hover:underline">
              <DocNo>{detail.quote.number}</DocNo>
            </Link>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="secondary" size="sm">
            <Link href={`${base}/print/contracts/${c.number}`} target="_blank">
              <Printer /> {t("printPdf")}
            </Link>
          </Button>
          {c.status !== "cancelled" && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/schedule?contract=${c.number}${detail.bookTeam ? `&team=${detail.bookTeam}` : ""}`}>
                <CalendarDays /> {ts("bookTeam")}
              </Link>
            </Button>
          )}
          {c.status === "accepted" && detail.canViewProject && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/projects/${c.number}`}>
                <HardHat /> {t("openProject")}
              </Link>
            </Button>
          )}
          {c.status === "accepted" && detail.canViewProject && hasWarranty(c.warranty_months) && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/maintenance?contract=${c.number}`}>
                <Wrench /> {t("openMaintenance")}
                {(detail.openMaintenance ?? 0) > 0 && <Badge tone="warning">{detail.openMaintenance}</Badge>}
              </Link>
            </Button>
          )}
          {detail.surveyHref && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}${detail.surveyHref}`} data-testid="contract-survey">
                <Ruler /> {t("openSurvey")}
              </Link>
            </Button>
          )}
          {/* every status: the contract's version quantities; bought columns once accepted */}
          {c.service !== "items" && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/print/contracts/${c.number}/materials`} target="_blank">
                <ClipboardList /> {t("materialsTable")}
              </Link>
            </Button>
          )}
          {c.service === "gypsum" && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/print/contracts/${c.number}/framing`} target="_blank">
                <Grid3x3 /> {t("framingPlan")}
              </Link>
            </Button>
          )}
          {c.status === "accepted" && detail.canSeePurchases && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/purchases?project=${c.number}`}>
                <ShoppingCart /> {tpr("projectPurchases")}
              </Link>
            </Button>
          )}
          {c.status === "accepted" && detail.canPurchase && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/purchases/new?project=${c.number}`}>
                <ShoppingCart /> {t("recordPurchase")}
              </Link>
            </Button>
          )}
          {editable && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${base}/contracts/${c.number}/edit`}>
                <Pencil /> {t("edit")}
              </Link>
            </Button>
          )}
          {editable && (
            <Button variant="ghost" size="sm" loading={pending} onClick={() => run(actions && (() => actions.cancel({ id: c.id })))}>
              <XCircle /> {t("cancel")}
            </Button>
          )}
        </div>
      </section>}

      {show("contract") && detail.options && (
        <section className="grid gap-2 rounded-3xl border border-border bg-surface p-5 text-[14px]">
          <p className="font-bold">{c.status === "accepted" ? t("optionChosen", { label: detail.options.find((o) => o.version === detail.quote.version)?.label ?? "" }) : t("optionsWaiting")}</p>
          <ul className="flex flex-wrap gap-2">
            {detail.options.map((o) => (
              <li key={o.version} className={cn("rounded-full border px-3 py-1 text-[13px]", o.version === detail.quote.version && c.status === "accepted" ? "border-primary bg-primary/10 font-bold" : "border-border")}>
                {o.label} · <span className="font-latin tabular-nums">{fmt.money(o.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {show("contract") && c.status === "accepted" && (
        <section className="grid gap-1 rounded-3xl border border-success/40 bg-success-soft/40 p-5 text-[14px]">
          <p className="flex items-center gap-2 font-bold text-success">
            <Check className="size-5" /> {c.service === "items" ? t(viewSupply(detail.quote.view) ? "acceptedTitleSupply" : "acceptedTitleItems") : t("acceptedTitle")}
          </p>
          <p>{t("acceptedBy", { name: c.accepted_name ?? "", date: c.accepted_at ? fmt.dateTime(c.accepted_at) : "" })}</p>
          <p className="text-[12px] text-muted-foreground">
            {t("acceptedEvidence", { ip: c.accepted_ip ?? "—" })} {c.signed && `· ${t("signed")}`}
          </p>
          {/* the device in words; the browser's full signature stays as the tooltip (evidence) */}
          {c.accepted_user_agent && (
            <p className="text-[12px] text-muted-foreground" title={c.accepted_user_agent} data-testid="accepted-device">
              {t("acceptedDevice", { device: deviceLabel(c.accepted_user_agent) ?? t("deviceUnknown") })}
            </p>
          )}
        </section>
      )}

      {show("contract") && (c.status === "draft" || (c.status === "sent" && detail.quoteAccepted)) && (
        <p className={cn("flex items-start gap-2 rounded-2xl px-4 py-3 text-[13px]", detail.quoteAccepted ? "bg-success-soft/50" : "bg-warning-soft")} data-testid="quote-accepted-note">
          {detail.quoteAccepted ? <Check className="mt-0.5 size-4 shrink-0 text-success" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
          {detail.quoteAccepted
            ? t("quoteAcceptedOnPage", { name: detail.quoteAccepted.name ?? client.name, date: fmt.dateTime(detail.quoteAccepted.at) })
            : t("quoteNotAcceptedOnPage")}
        </p>
      )}
      {show("contract") && (c.status === "draft" || c.status === "sent") && !client.id_number && (
        <p className="flex items-start gap-2 rounded-2xl bg-surface-2 px-4 py-3 text-[13px]" data-testid="id-missing-note">
          <IdCard className="mt-0.5 size-4 shrink-0" /> {t("idAskedOnPage")}
        </p>
      )}
      {show("contract") && c.status !== "draft" && c.status !== "sent" && detail.quoteAccepted && (
        <p className="text-[13px] text-muted-foreground">{t("quoteAcceptedOnPage", { name: detail.quoteAccepted.name ?? client.name, date: fmt.dateTime(detail.quoteAccepted.at) })}</p>
      )}

      {show("contract") && detail.canManage && c.status !== "cancelled" && (
        <section className={cn("grid gap-3 rounded-3xl bg-surface p-5", part === "all" ? "border-2 border-primary/30" : "border border-border")} id="client-page">
          <p className="flex items-center gap-2 text-[15px] font-bold">
            <Link2 className="size-5" /> {t("clientPage")}
          </p>
          <p className="text-[13px] text-muted-foreground">
            {link.active
              ? t("linkActive", { date: fmt.date(lastValidDay(link.expires_at!)), n: link.open_count })
              : t("linkNone")}
          </p>
          {link.active && link.first_seen_at && <p className="text-[13px] text-success" data-testid="first-seen">{t("firstSeen", { date: fmt.dateTime(link.first_seen_at) })}</p>}
          {url && (
            <div className="grid gap-2 rounded-2xl bg-surface-sunken p-3">
              <p className="text-[12px] text-warning">{t("linkOnce")}</p>
              <p className="break-all font-latin text-[12px]" dir="ltr">
                {url}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="icon" aria-label={copied ? t("copied") : t("copy")} title={copied ? t("copied") : t("copy")}
                  variant="secondary"
                  onClick={async () => {
                    await navigator.clipboard.writeText(url);
                    setCopied(true);
                  }}
                >
                  {copied ? <Check /> : <Copy />}
                </Button>
                <WhatsAppButton phone={phone} text={message} label={t("sendWhatsapp")} variant={part === "all" ? "primary" : "secondary"} />
              </div>
            </div>
          )}
          {link.active && c.status === "draft" && <p className="text-[13px] text-muted-foreground">{t("sendContractHint")}</p>}
          <div className="flex flex-wrap gap-2">
            {/* the client already has the link (from the quote): the contract simply goes to that page */}
            {link.active && c.status === "draft" && linkState.canIssue && !detail.beforeVat && (
              <Button size="sm" variant={part === "all" ? "primary" : "secondary"} loading={pending} onClick={() => run(actions && (() => actions.send({ id: c.id })))}>
                <Send /> {t("sendContract")}
              </Button>
            )}
            {link.active && !url && c.status !== "draft" && !detail.beforeVat && <WhatsAppButton phone={phone} text={sameLinkText} label={t("sendWhatsapp")} />}
            {/* reissue any time (also after acceptance, e.g. a lost or expired link) · the database keeps it valid until the warranty ends; not once it has ended */}
            {linkState.warrantyEnded && (detail.pageEnd ?? detail.warrantyEnd) && (
              <p className="text-[13px] text-muted-foreground" data-testid="link-warranty-ended">
                {t(hasWarranty(c.warranty_months) ? "linkWarrantyEnded" : "linkPageEnded", { date: fmt.date((detail.pageEnd ?? detail.warrantyEnd)!) })}
              </p>
            )}
            {linkState.canIssue && !(detail.beforeVat && c.status !== "accepted") && (
              <Button
                size="sm"
                // in the project file its next step is the clay button: the card's own stay outline (Sara, Dec 2026)
                variant={link.active || part !== "all" ? "secondary" : "primary"}
                loading={pending}
                onClick={() =>
                  run(actions && (() => actions.send({ id: c.id, renew: link.active })), {
                    silent: true,
                    onSuccess: (r) => {
                      if (r.ok && r.data?.url) {
                        setUrl(r.data.url);
                        setCopied(false);
                      }
                      autoToast(r);
                    },
                  })
                }
              >
                <Link2 /> {link.active ? t("renewLink") : t("createLink")}
              </Button>
            )}
            {link.active && (
              <Button size="sm" variant="ghost" loading={pending} onClick={() => run(actions && (() => actions.revoke({ id: c.id })), { onSuccess: () => setUrl(null) })}>
                <XCircle /> {t("revokeLink")}
              </Button>
            )}
          </div>
          {(c.status === "sent" || c.status === "accepted") && !linkState.warrantyEnded && <ShareProjectLink input={{ contract: c.id }} share={actions?.share} current={detail.shareLink ?? null} revoke={actions?.revokeShare} />}
        </section>
      )}

      {show("payments") && warn?.warn && c.status !== "accepted" && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-3 text-[13px]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {t("warn75", { coverage: fmt.number(warn.coverage, 0), materials: fmt.money(detail.materialCost ?? 0) })}
        </p>
      )}

      {show("payments") && (
        <>
          <ContractPayments summary={part === "all"} onReviewOpen={onReviewOpen} detail={detail} request={requestPayment} record={recordPayment} recordProof={recordProof} transfer={transferActions} orgName={org.name} />
          {/* a work order takes no additional works: more items are a new quote */}
          {detail.contract.service !== "items" && <AddendaSection detail={detail} actions={addendaActions} recordProof={recordProof} base={base} payInList={part === "payments"} />}
          {c.status === "accepted" && <MeasurementSummary detail={detail} base={base} refund={refundMeasurement} inFile={part === "payments" && !!detail.canSeeMoney} />}
          {/* in the project file the ready messages and the money documents sit folded under the payments */}
          <Fold folded={part === "payments"} title={tpf("messages_title")} testId="fold-messages" id="client-messages">
            {(c.status === "accepted" || c.status === "sent") && <ClientMessages detail={detail} orgName={org.name} hasBank={hasTransferAccount ?? !!org.bank_iban} />}
          </Fold>
          <Fold
            folded={part === "payments"}
            title={tpf("docs_money")}
            count={(detail.creditNotes?.length ?? 0) + (detail.invoices?.length ?? 0) + (detail.receipts?.length ?? 0)}
            testId="fold-documents"
          >
            <ReceiptsList items={detail.creditNotes ?? []} hrefFor={(n) => `/print/credit-notes/${encodeURIComponent(n)}`} newTab title={tms("creditNotesTitle")} hint={tms("creditNotesHint")} id="credit-notes-title" />
            <ReceiptsList items={(detail.invoices ?? []).map((i) => ({ ...i, label: invoiceLineOf({ description: i.label, payment: i.payment }).line }))} hrefFor={(n) => `${base}/invoices/${encodeURIComponent(n)}`} title={t("invoicesTitle")} hint={t("invoicesHint")} id="invoices-title" />
            <ReceiptsList items={detail.receipts ?? []} hrefFor={(n) => `/print/receipts/${encodeURIComponent(n)}`} newTab labelOf={(r) => (r.kind ? paymentName(r) : r.label).replaceAll(" — ", " · ")} />
          </Fold>
        </>
      )}
      {show("contract") && termsSave && detail.canManage && (c.status === "draft" || c.status === "sent") && (
        <ClausesPanel mode="contract" warranty={c.warranty_months} dialog={part === "contract"} initial={detail.terms ?? {}} template={detail.templateTerms} save={(terms) => termsSave({ contract_id: c.id, terms })} />
      )}
      {show("contract") && <Fold folded={part === "contract"} title={tpf("contractText")} testId="fold-terms"><ContractTerms
        project={detail.quote.title}
        terms={detail.terms}
        org={org}
        client={client}
        data={{
          number: c.number, date: c.created_at, quoteNumber: detail.quote.number, view: detail.quote.view ?? null, service: c.service, project_type: c.project_type, start_date: c.start_date, duration_days: c.duration_days,
          warranty_months: c.warranty_months, total: c.total, notes: c.notes, method: detail.quote.view?.method ?? "unit",
          payments: detail.payments, accepted: c.accepted_at ? { at: c.accepted_at, name: c.accepted_name ?? "" } : null,
        }}
      /></Fold>}
      {/* with its links (partner, voucher) for whoever the contract side loads it for — costs.view, finance.view
          or marketers.manage — whatever the contract's state (bug review, Dec 2026) */}
      {/* an accepted project with the costs tab shows the reward there: one place, one figure (Sara, Dec 2026) */}
      {part === "contract" && !rewardInCosts && reward}
      {/* the quote annex: in the project file it opens from «المستندات»; a work order has none */}
      {part === "all" && detail.quote.view && c.service !== "items" && (
        <QuoteDocument
          org={org}
          number={detail.quote.number}
          version={detail.quote.version}
          date={detail.quote.date}
          validUntil={detail.quote.valid_until}
          client={client}
          view={detail.quote.view}
          notes={detail.quote.notes}
          warrantyMonths={c.warranty_months}
            agreedAt={c.accepted_at}
          project={detail.quote.title}
        />
      )}
    </div>
  );
}

/** Quantity settlement (measurement sheets): the contract value after what the client signed, the payments as they
 * stand now (the contract text keeps the agreed schedule), and what is owed back to him. */
function MeasurementSummary({ detail, base, refund, inFile = false }: {
  detail: ContractDetail; base: string; refund?: MeasurementActions["refund"];
  /** the project file: «المال باختصار» and the payments list already say the value and the payments — not repeated */
  inFile?: boolean;
}) {
  const t = useTranslations("measure");
  const tp = useTranslations("projects");
  const { fmt } = useFormatter();
  const dueOfM = usePaymentDue(detail.contract.service, viewSupply(detail.quote.view));
  const [refunding, setRefunding] = React.useState<{ id: string; number: string; credit_amount: number } | null>(null);
  const m = detail.measurements;
  if (!m || !m.sheets.length) return null;
  const changed = detail.payments.filter((p) => p.kind === "measurement" || !!p.adjust);
  return (
    <section className="grid gap-2 rounded-3xl border border-border bg-surface p-5 text-[13px]">
      <p className="flex items-center gap-2 text-[15px] font-bold">
        <Ruler className="size-4" /> {t("title")}
      </p>
      <ul className="grid gap-1">
        {m.sheets.map((x) => (
          <li key={x.number} className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <DocNo>{x.number}</DocNo>
              <Badge tone={MEASURE_TONE[x.status]}>{t(measureStatusKey(x))}</Badge>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-latin tabular-nums">{fmt.signedMoney(x.diff_total)}</span>
              {x.status === "approved" && x.credit_amount > 0 && !x.refunded_at && detail.canFinance && x.id && (
                <Button size="sm" variant="secondary" onClick={() => setRefunding({ id: x.id!, number: x.number, credit_amount: x.credit_amount })}>
                  <Wallet /> {t("recordRefund")}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {!inFile && <p className="flex flex-wrap justify-between gap-2 font-bold">
        <span>{t("valueAfter")}</span>
        <span className="font-latin tabular-nums">{fmt.money(detail.contract.total + m.total)}</span>
      </p>}
      {!inFile && changed.length > 0 && (
        <div className="grid gap-1 rounded-2xl bg-surface-sunken/60 p-3">
          <p className="font-bold">{t("paymentsNow")}</p>
          {changed.map((p) => (
            <p key={p.seq} className="flex flex-wrap justify-between gap-2">
              <span>
                {p.seq}. {p.kind === "measurement" ? t("settlementLabel") : dueOfM({ ...p, seq: null }).line}
                {!!p.adjust && <span className="ms-1 text-muted-foreground">({t("adjusted", { amount: fmt.money(p.adjust) })})</span>}
              </span>
              <span className="flex items-center gap-2">
                <span className="font-latin tabular-nums">{fmt.money(p.amount)}</span>
                <Badge tone={p.status === "paid" ? "success" : p.status === "requested" ? "warning" : "neutral"}>{tp(`pay_${p.status}` as "pay_pending")}</Badge>
              </span>
            </p>
          ))}
        </div>
      )}
      {m.owed > 0 && <p className="rounded-xl bg-warning-soft px-3 py-2 font-bold">{t("owedToClient", { amount: fmt.money(m.owed) })}</p>}
      {detail.canViewProject && (
        <Link href={`${base}/projects/${detail.contract.number}?tab=execution#measurements`} className="justify-self-start text-primary underline">
          {t("openOnProject")}
        </Link>
      )}
      {refunding && <RefundDialog m={refunding} onClose={() => setRefunding(null)} submit={refund} />}
    </section>
  );
}

type RecordInput = { payment_id: string; paid_on: string; amount: number; method: "transfer" | "cash" | "cheque" | "card"; reference: string | null };

/**
 * The contract's payments (owner, Nov 2026): each one's state, what was received and what's
 * left (finance.view), «طلب الدفعة» for one no stage will request (quotes.manage / finance.manage)
 * and «تسجيل استلام» (finance.manage) — the same rules as /reports.
 */
function ContractPayments({ summary = true, onReviewOpen, detail, request, record, recordProof, transfer, orgName }: { summary?: boolean; onReviewOpen?: (open: boolean) => void; detail: ContractDetail; request?: (i: { payment_id: string }) => Promise<ActionResult>; record?: (i: RecordInput) => Promise<ActionResult>; recordProof?: (fd: FormData) => Promise<ActionResult>; transfer?: TransferProofActions; orgName: string }) {
  const t = useTranslations("contract");
  const tf = useTranslations("finance");
  const tp = useTranslations("projects");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [paying, setPaying] = React.useState<{ id: string; label: string; left: number } | null>(null);
  const dueOf = usePaymentDue(detail.contract.service, viewSupply(detail.quote.view));
  // each payment says when it falls due, as in the contract (settlement / additional-work rows keep their own name)
  const lineOf = (p: { label: string; kind?: string; due_event?: string | null; seq?: number | null }) => (p.kind === "measurement" ? p.label : dueOf(p).line);
  const c = detail.contract;
  // the contract's own payments, then each accepted additional work's (the same totals as the receipt vouchers)
  const { rows, totals } = contractPaymentRows([...detail.payments, ...addendumPaymentRows(detail.addenda)], { accepted: c.status === "accepted" });
  if (!rows.length || c.status === "draft") return null;
  const money = detail.canSeeMoney;
  // the full card (contract page): one clay button, the oldest payment that can be recorded
  const firstRecord = detail.canFinance ? rows.find((p) => p.canRecord)?.seq : undefined;
  // the value the client sees on his page (after accepted additions and signed measurement sheets)
  const head = portalHeadline(c, detail.addenda.map((a) => ({ status: a.status, total: a.total, extra_days: a.extra_days })), (detail.measurements?.sheets ?? []).map((m) => ({ status: m.status, diff_total: m.diff_total })));
  return (
    <section id="payments" className="grid scroll-mt-24 gap-3 rounded-3xl border border-border bg-surface p-5" data-testid="contract-payments">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[15px] font-bold">{t("paymentsTitle")}</p>
        {money && summary && (
          <p className="text-[13px] text-muted-foreground">
            {t("paymentsTotals", { paid: fmt.money(totals.paid), left: fmt.money(totals.left) })}
          </p>
        )}
      </div>
      {summary && head.changed && <p className="text-[13px]" data-testid="value-now">{t("valueNow", { v: fmt.money(head.value), agreed: fmt.money(head.original) })}</p>}
      {summary && rows.some((p) => p.canRequest) && <p className="text-[12px] text-muted-foreground">{t("requestHint")}</p>}
      {!summary ? (
        <CompactPayments rows={rows} detail={detail} lineOf={lineOf} pending={pending} onRequest={(id) => run(request && (() => request({ payment_id: id })))} onRecord={(p) => setPaying(p)} transfer={transfer} orgName={orgName} onReviewOpen={onReviewOpen} />
      ) : (
      <ul className="grid gap-2">
        {rows.map((p) => (
          <li key={p.seq} className="grid gap-1.5 rounded-2xl bg-surface-2 px-3 py-2.5 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 font-medium">
                {lineOf(p)} · <span className="font-latin tabular-nums">{fmt.money(p.amount)}</span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                {p.late_days ? <Badge tone="danger">{t("paymentLate", { days: p.late_days })}</Badge> : null}
                <Badge tone={p.status === "paid" ? "success" : p.status === "requested" ? "warning" : "neutral"}>{tp(`pay_${p.status}` as "pay_pending")}</Badge>
              </span>
            </div>
            {(money && p.paid > 0 && p.left > 0) || p.canRequest || (p.canRecord && detail.canFinance) ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] text-muted-foreground">
                  {money && p.paid > 0 && p.left > 0 && t("paymentPartial", { paid: fmt.money(p.paid), left: fmt.money(p.left) })}
                </span>
                <span className="flex flex-wrap gap-1.5">
                  {p.canRequest && (detail.canManage || detail.canFinance) && (
                    <Button size="sm" variant="secondary" loading={pending} onClick={() => run(request && (() => request({ payment_id: p.id! })))}>
                      <Send /> {tf("requestPayment")}
                    </Button>
                  )}
                  {p.canRecord && detail.canFinance && (
                    <Button size="sm" variant={p.seq === firstRecord ? "primary" : "secondary"} onClick={() => setPaying({ id: p.id!, label: p.label, left: p.left })}>
                      <Check /> {tf("recordPayment")}
                    </Button>
                  )}
                </span>
              </div>
            ) : null}
            {money && (
              <TransferProofs
                proofs={proofsFor(detail.transferProofs ?? [], p.id)}
                left={p.left}
                description={`${ltr(c.number)} · ${lineOf(p)}`}
                today={detail.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date())}
                canDecide={!!detail.canFinance}
                actions={transfer}
                client={{ name: detail.client.name, phone: detail.client.phone, project: waProjectName(detail.quote.title, c.number), org: orgName }}
              />
            )}
          </li>
        ))}
      </ul>
      )}
      {paying && (
        <RecordPaymentDialog
          description={`${ltr(c.number)} · ${lineOf(paying)}`}
          outstanding={paying.left}
          today={new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date())}
          onClose={() => setPaying(null)}
          submit={record && ((v) => record({ payment_id: paying.id, ...v }))}
          proof={{ target: paying.id, submit: recordProof }}
        />
      )}
    </section>
  );
}

/**
 * The project file's payments (Sara, Dec 2026): one row per payment with ONE button by its state — a client's
 * transfer receipt waiting → «مراجعة الإيصال» (opens the receipt under the row), asked for → «تسجيل استلام»,
 * not asked yet but due → «طلب الدفعة». Recording one not asked for yet stays in the row's «⋯». One clay button
 * on the whole list: the first row that needs something.
 */
function CompactPayments({ rows, detail, lineOf, pending, onRequest, onRecord, transfer, orgName, onReviewOpen }: {
  onReviewOpen?: (open: boolean) => void;
  rows: ReturnType<typeof contractPaymentRows>["rows"];
  detail: ContractDetail;
  lineOf: (p: { label: string; kind?: string; due_event?: string | null }) => string;
  pending: boolean;
  onRequest: (id: string) => void;
  onRecord: (p: { id: string; label: string; left: number }) => void;
  transfer?: TransferProofActions;
  orgName: string;
}) {
  const t = useTranslations("contract");
  const tf = useTranslations("finance");
  const tp = useTranslations("projects");
  const tpf = useTranslations("projectFile");
  const tms = useTranslations("measure");
  const tinv = useTranslations("invoice");
  const dueOf = usePaymentDue(detail.contract.service, viewSupply(detail.quote.view));
  // one way of naming every payment of the schedule: «الدفعة 2 · تستحق عند …» (Sara, Dec 2026); a settlement
  // and an additional work keep their own names
  const nameOf = (p: (typeof rows)[number]) =>
    p.kind === "measurement" || p.seq >= 1000 ? lineOf(p) : `${tinv("itemPaymentNo", { n: p.seq })} · ${dueOf(p).dueText ?? p.label}`;
  const { fmt } = useFormatter();
  const [open, setOpen] = React.useState<number | null>(null);
  // a receipt open under its payment: the file's bottom bar («مراجعة الإيصال») needn't repeat it
  React.useEffect(() => {
    onReviewOpen?.(open !== null);
  }, [open, onReviewOpen]);
  React.useEffect(() => () => onReviewOpen?.(false), [onReviewOpen]);
  const c = detail.contract;
  const money = !!detail.canSeeMoney;
  const finance = !!detail.canFinance;
  const today = detail.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  const actionOf = (p: (typeof rows)[number]) => {
    const proofs = money ? proofsFor(detail.transferProofs ?? [], p.id) : [];
    if (finance && proofs.some((x) => x.status === "pending")) return "review" as const;
    if (finance && p.canRecord && p.status === "requested") return "record" as const;
    if (p.canRequest && (detail.canManage || finance)) return "request" as const;
    return null;
  };
  return (
    <ul className="grid divide-y divide-border rounded-2xl bg-surface-2" data-testid="payments-compact">
      {rows.map((p) => {
        const act = actionOf(p);
        const proofs = money ? proofsFor(detail.transferProofs ?? [], p.id) : [];
        // the file's header holds the screen's one clay button (its next step leads here when money waits):
        // the list's own buttons stay outline (Sara, Dec 2026, on iPad)
        const variant = "secondary" as const;
        const extraRecord = finance && p.canRecord && act !== "record";
        return (
          <li key={p.seq} className="grid gap-2 px-3 py-2.5 text-[13px]" data-testid={`pay-row-${p.seq}`}>
            {/* «⋯» keeps one place at the row's end, whatever the row holds (Sara, Dec 2026) */}
            <div className={cn("grid items-center gap-2", finance && "grid-cols-[minmax(0,1fr)_auto]")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium">{nameOf(p)}</span>
                <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
                  <span className="font-latin font-bold text-foreground tabular-nums">{fmt.money(p.amount)}</span>
                  <Badge tone={p.status === "paid" ? "success" : p.status === "requested" ? "warning" : "neutral"}>{tp(`pay_${p.status}` as "pay_pending")}</Badge>
                  {p.late_days ? <Badge tone="danger">{t("paymentLate", { days: p.late_days })}</Badge> : null}
                  {/* a signed measurement sheet changed this payment: said on its line (bug review, Dec 2026) */}
                  {!!p.adjust && <span data-testid="pay-adjusted">({tms("adjusted", { amount: fmt.money(p.adjust) })})</span>}
                  {money && p.paid > 0 && p.left > 0 && <span>{t("paymentPartial", { paid: fmt.money(p.paid), left: fmt.money(p.left) })}</span>}
                  {/* asked for, but an earlier payment is still unpaid: recorded after it (owner, Dec 2026) */}
                  {finance && p.waitsFor && p.status === "requested" ? <span data-testid="pay-waits">{tf("waitsForPayment", { n: p.waitsFor })}</span> : null}
                  {p.stage_missing && (detail.canManage || finance) ? <span className="text-warning" data-testid="pay-stage-missing">{t("payStageMissing")}</span> : null}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                {act === "review" && (
                  <Button size="sm" variant={variant} onClick={() => setOpen(open === p.seq ? null : p.seq)} aria-expanded={open === p.seq} data-testid="review-proof">
                    <Receipt /> {tpf("reviewProof")}
                  </Button>
                )}
                {act === "record" && (
                  <Button size="sm" variant={variant} onClick={() => onRecord({ id: p.id!, label: nameOf(p), left: p.left })}>
                    <Check /> {tf("recordPayment")}
                  </Button>
                )}
                {act === "request" && (
                  <Button size="sm" variant={variant} loading={pending} onClick={() => onRequest(p.id!)}>
                    <Send /> {tf("requestPayment")}
                  </Button>
                )}
                {act !== "review" && proofs.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => setOpen(open === p.seq ? null : p.seq)} aria-expanded={open === p.seq} data-testid="show-proofs">
                    {open === p.seq ? tpf("hideProofs") : tpf("proofsCount", { n: proofs.length })}
                  </Button>
                )}
              </span>
            </div>
                {extraRecord ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon" variant="ghost" className="rounded-full" aria-label={tpf("moreForPayment")} title={tpf("moreForPayment")}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => onRecord({ id: p.id!, label: nameOf(p), left: p.left })}>
                        <Check /> {tf("recordPayment")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : finance ? (
                  <span className="size-10 pointer-coarse:size-11" aria-hidden />
                ) : null}
            </div>
            {open === p.seq && (
              <TransferProofs
                proofs={proofs}
                left={p.left}
                description={`${ltr(c.number)} · ${nameOf(p)}`}
                today={today}
                canDecide={finance}
                actions={transfer}
                client={{ name: detail.client.name, phone: detail.client.phone, project: waProjectName(detail.quote.title, c.number), org: orgName }}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Ready messages from the owner's own WhatsApp: payment requests, receipts, addenda awaiting acceptance. */
function ClientMessages({ detail, orgName, hasBank }: { detail: ContractDetail; orgName: string; hasBank: boolean }) {
  const t = useTranslations("wa");
  const dueOf = usePaymentDue(detail.contract.service, viewSupply(detail.quote.view));
  const paymentName = usePaymentName(detail.contract.service, viewSupply(detail.quote.view));
  const { fmt } = useFormatter();
  const { contract: c, client } = detail;
  if (!client.phone) return null;
  // «upload the receipt on your page» only when the page has the account card to upload it under
  const base = { name: client.name, project: waProjectName(detail.quote.title, c.number), org: orgName, upload: hasBank ? t("payUpload") : "" };
  const items: { key: string; title: string; text: string; label: string }[] = [
    { key: "general", title: t("generalTitle"), text: t("general", { name: client.name, project: waProjectName(detail.quote.title, c.number), org: orgName }), label: t("btnOpen") },
    // only what was asked for, and only what is left of it
    ...detail.payments
      .map((p) => ({ p, left: remainingAmount(p.amount, p.paid_amount) }))
      // a payment held back by an earlier one isn't asked of the client yet (batch 10 review)
      .filter(({ p, left }) => p.status === "requested" && left > 0 && !p.waits_for)
      .map(({ p, left }) => {
        // the payment with when it falls due, as the contract says it
        const label = p.kind === "measurement" ? p.label : dueOf(p).line;
        return {
          key: `p${p.seq}`, title: `${label} · ${fmt.money(left)}`, label: t("btnRemind"),
          // late (7+ days since the request): the same reminder as /reports
          text: p.late_days ? t("payLate", { ...base, label, amount: fmt.money(left), days: p.late_days }) : t("payRequest", { ...base, label, amount: fmt.money(left) }),
        };
      }),
    ...detail.addenda
      .filter((a) => a.status === "sent" && !a.before_vat)
      .map((a) => ({ key: a.id, title: `${ltr(a.number)} · ${a.title}`, text: t("addendum", { ...base, title: a.title, amount: fmt.money(a.total) }), label: t("btnSend") })),
    ...detail.addenda
      .map((a) => ({ a, left: remainingAmount(a.total, a.paid_amount) }))
      .filter(({ a, left }) => a.status === "accepted" && a.payment_status === "requested" && left > 0)
      .map(({ a, left }) => {
        const label = `${ltr(a.number)} · ${a.title}`;
        return {
          key: `pay-${a.id}`, title: `${ltr(a.number)} · ${fmt.money(left)}`, label: t("btnRemind"),
          text: a.late_days ? t("payLate", { ...base, label, amount: fmt.money(left), days: a.late_days }) : t("payRequest", { ...base, label, amount: fmt.money(left) }),
        };
      }),
    ...(detail.receipts ?? [])
      .slice(-3)
      .reverse()
      .map((r) => ({ key: r.number, title: `${ltr(r.number)} · ${fmt.money(r.amount)}`, text: t("receipt", { ...base, amount: fmt.money(r.amount), label: (r.kind ? paymentName(r) : r.label).replaceAll(" — ", " · "), number: ltr(r.number) }), label: t("btnSend") })),
  ];
  return (
    <section className="grid gap-3 rounded-3xl border border-border bg-surface p-5">
      <div>
        <p className="flex items-center gap-2 text-[15px] font-bold">
          <MessageCircle className="size-5" /> {t("sectionTitle")}
        </p>
        <p className="text-[12px] text-muted-foreground">{t("sectionHint")}</p>
      </div>
      <ul className="grid gap-2">
        {items.map((i) => (
          <li key={i.key} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-surface-2 px-3 py-2 text-[13px]">
            <span className="min-w-0 truncate">{i.title}</span>
            <WhatsAppButton phone={client.phone} text={i.text} label={i.label} />
          </li>
        ))}
      </ul>
    </section>
  );
}

