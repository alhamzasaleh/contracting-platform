"use client";
import { m2Digits } from "@/lib/subcontractors/portal";
import { useAutoSentToast } from "@/lib/client/wa-auto";
import { phoneForInput } from "@/lib/validation/client-phone";
import { formatIban } from "@/lib/validation/iban";
import { displayPhone, telHref } from "@/lib/phone-display";
import { waPhone } from "@/lib/whatsapp-link";
import { SubPhoneNotes, useSubPhone, type FindSubPhone } from "@/components/subcontractors/sub-phone-field";
import { subListRows } from "@/lib/subcontractors/list";
import { subLinkAtMax, subLinkExpiry, subLinkState } from "@/lib/subcontractors/link";
import { keepTime, receiptState, type ReceiptAck } from "@/lib/subcontractors/receipt";
import { deviceLabel } from "@/lib/device-label";
import { AlertTriangle, Banknote, CalendarClock, Camera, Check, Copy, FileText, HardHat, Images, Link2, MoreHorizontal, Paperclip, Phone, Plus, Receipt, Send, Sparkles, Trash2, Wallet, XCircle } from "lucide-react";
import Link from "next/link";
import { cancelCustodyEffect } from "@/lib/finance/custody-voucher";
import { DocNo } from "@/components/doc-no";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { ProofPicker, proofBody } from "@/components/finance/proof-picker";
import { payableAfterPending, payDue, pendingTakenOf, subTotals, takenOf, paidOf, receivedOf } from "@/lib/subcontractors/statement";
import { projectHref } from "@/lib/finance";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog, NumberInput, useActionRunner, useListSep } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import type { ActionResult } from "@/lib/actions";
import { shrinkImage } from "@/lib/client/image";
import type { PettyCashData, SubAgreementView, SubcontractorsData } from "@/lib/data/subcontractors";
import type { ServiceKind } from "@/lib/pricing";
import type { InvoiceDraft, InvoiceFlag } from "@/lib/purchases";
import { afterWorkDeleted, agreementTotal, pettyBalance, splitLine, splitUnder, subSummary, valueUnder, voucherVat, invoiceText, invoiceTwin, invoiceVatMax, workAmount, workRemaining } from "@/lib/subcontractors";
import { toNumber } from "@/lib/validation/numbers";
import { cn, iso, ltr } from "@/lib/utils";
import { AgreementSignLine, type AgreementSignActions } from "@/components/subcontractors/agreement-sign";
import { payWarning, signState } from "@/lib/subcontractors/agreement";
import { glueAmounts } from "@/lib/format";
import { SubWarrantyLine } from "@/components/subcontractors/sub-warranty";
import { SubDues, useSubDueWhen, type SubDue } from "@/components/subcontractors/sub-dues";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-action";
import { dueOfWork } from "@/lib/items/subcontractor";
import { settle } from "@/lib/client/action";
import { ReceiptMoveLine, ReceiveDialog } from "@/components/subcontractors/sub-receipts";
import { CreditDueLine, CreditNoteLine } from "@/components/subcontractors/sub-credit-notes";
import { receiptTarget } from "@/lib/subcontractors/receipts";

type Act<T = undefined> = (i: Record<string, unknown>) => Promise<ActionResult<T>>;
const num = (v: string) => (typeof toNumber(v) === "number" ? (toNumber(v) as number) : 0);
const today = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
const todayDay = today;
/** his VAT % when he is registered (agreement dialog): none → his work carries no VAT */
const subVatRate = (data: SubcontractorsData, subId: string) => (data.subs.find((x) => x.id === subId)?.vat_number ? (data.vatRate ?? 15) : null);

// --- Subcontractors -----------------------------------------------------------------

/** All his projects in one line: agreed, earned, received, due now. */
function SubAccount({ own, all }: { own: SubAgreementView[]; all: boolean }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const x = subTotals(own);
  return (
    <div className="grid gap-2 rounded-2xl border border-border p-3">
      <p className="text-[13px] font-bold">{all ? t("accountTitle", { n: x.projects }) : t("accountTitleSeen", { n: x.projects })}</p>
      <div className={cn("grid grid-cols-2 gap-3 text-[13px]", ["sm:grid-cols-4", "sm:grid-cols-5", "sm:grid-cols-6"][(x.taken > 0 ? 1 : 0) + (x.received > 0 ? 1 : 0)])}>
        <Stat label={t("agreed")} value={fmt.money(x.agreed)} />
        <Stat label={t("earned")} value={fmt.money(x.earned)} />
        {/* his vouchers; what he gave back apart (Sara, 5ج-1) */}
        <Stat label={t("paid")} value={fmt.money(x.vouchers)} />
        {x.received > 0 && <Stat label={t("backTotal")} value={fmt.money(x.received)} />}
        {x.taken > 0 && <Stat label={t("bcTaken")} value={fmt.money(x.taken)} />}
        <Stat label={x.due < 0 ? t("paidAhead") : t("due")} value={fmt.money(Math.abs(x.due))} strong />
      </div>
    </div>
  );
}

/** the document an agreement's review points at, only with its page's permission: a sheet projects.view, an addendum quotes.view (Munira) */
function reviewDocHref(review: string | null | undefined, data: SubcontractorsData, base: string) {
  if (!review) return null;
  const sheet = review.startsWith("MS-");
  return (sheet ? data.projectLinks?.projects : data.projectLinks?.contracts) ? `${base}/print/${sheet ? "measurements" : "addenda"}/${review}` : null;
}

/**
 * His page's head (Sara, Dec 2026): what he is owed (or was paid ahead) first, as on the list; his phone and
 * IBAN to pay him; ONE clay button = the next step (review an agreement, else pay what he is owed).
 */
function SubHead({ s, own, all, base, today, payday, canManage, canPay, noProjects, decider = false, onEdit, onEditPhone, onAgreement, onPay, onReview, onReceive }: {
  s: SubcontractorsData["subs"][number]; own: SubAgreementView[]; all: boolean; base: string; today?: string; /** the subcontractors' weekday (piece 4d) */ payday?: number; canManage: boolean; canPay: boolean; noProjects: boolean; /** the viewer decides repair deductions */ decider?: boolean;
  onEdit: () => void; /** open his dialog on the phone field */ onEditPhone?: () => void; onAgreement: () => void; onPay: (g: SubAgreementView) => void; onReview: (g: SubAgreementView) => void;
  /** «سند قبض» (piece 5ج-1): only while we hold money of his over everything the viewer sees */ onReceive?: (g: SubAgreementView) => void;
}) {
  const t = useTranslations("subs");
  const tp = useTranslations("pricing");
  const sep = useListSep();
  const { fmt } = useFormatter();
  const [copied, setCopied] = React.useState(false);
  const x = subTotals(own);
  const running = own.filter((g) => g.status === "active");
  // the list's own rule: a stage payment due / work waiting unpaid (Sara: the list said «late», his page didn't)
  const row = subListRows({ subs: [s], agreements: own, allProjects: all }, today, payday)[0];
  const review = canManage ? running.find((g) => g.review && g.schedule !== "stages") : undefined;
  // pay the agreement he is owed most on (a closed one still owing him too) — only while he is owed overall (Munira)
  const owed = (x.due > 0.005 ? own : [])
    .map((g) => ({ g, left: g.work.reduce((a, w) => a + w.amount, 0) - paidOf([g]) - takenOf([g]) }))
    .filter((r) => r.left > 0.005)
    .sort((a, b) => b.left - a.left)[0];
  return (
    <div className="grid gap-3" data-testid="sub-head">
      <section className="@container grid gap-1 rounded-3xl bg-basalt p-5 text-gypsum">
        <p className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="opacity-80">{x.due < -0.005 ? t(x.paid <= x.earned + 0.005 ? "headOwesUs" : "headAhead") : t("due")}</span>
          {!s.is_active && <span className="rounded-full bg-gypsum px-2 py-0.5 text-[12px] font-bold text-basalt" data-testid="sub-head-stopped">{t("headStopped")}</span>}
        </p>
        {/* paid ahead = ours with him: sand, never the white of what we owe him (Sara) */}
        <p className={cn("font-latin text-[max(22px,min(8cqi,32px))] font-extrabold whitespace-nowrap tabular-nums", x.due < -0.005 && "text-sand")} data-testid="sub-head-amount">
          {fmt.money(Math.abs(x.due))}
        </p>
        {/* his paydays (piece 4d): what of it is late, and the next payday */}
        {/* one amount to pay, as the payday notice (Sara, 4d): what is late is paid on the next payday with the rest */}
        {row?.pay.next ? (
          <p className="text-[13px] font-bold" data-testid="sub-head-pay">
            {row.payToday
              ? t("headPayToday", { amount: fmt.money(row.pay.next.amount + (row.pay.late?.amount ?? 0)) })
              : t("headPay", { date: fmt.payDay(row.pay.next.payday), amount: fmt.money(row.pay.next.amount + (row.pay.late?.amount ?? 0)) })}
            {row.pay.late && <span data-testid="sub-head-late">{t("headPayLate", { late: fmt.money(row.pay.late.amount), since: fmt.payDay(row.pay.late.since) })}</span>}
          </p>
        ) : row?.pay.late ? (
          <p className="text-[13px] font-bold" data-testid="sub-head-pay">
            <span data-testid="sub-head-late">{t("headAllLate", { since: fmt.payDay(row.pay.late.since), n: row.pay.late.days })}</span>
          </p>
        ) : null}
        <p className="flex flex-wrap gap-x-3 text-[12px] opacity-80">
          <span>{t("subsEarnedShort", { v: fmt.money(x.earned) })}</span>
          {/* «المدفوع» = his vouchers, as on the agreement and the statement; what he gave back apart (Sara, 5ج-1 round 2) */}
          <span>{t("subsPaidShort", { v: fmt.money(x.vouchers) })}</span>
          {x.received > 0.005 && <span data-testid="sub-head-back">{t("subsBackShort", { v: fmt.money(x.received) })}</span>}
          {/* the line adds up to the balance (Sara, 4هـ-2): what was taken off him for repairs */}
          {x.taken > 0.005 && <span data-testid="sub-head-taken">{t("subsTakenShort", { v: fmt.money(x.taken) })}</span>}
        </p>
        {/* his credit note expected (Sara, 5ج-2): the head said 0.00 while the card asked for it further down */}
        {own.some((g) => g.credit_due) && (
          <p className="text-[13px] font-bold text-sand" data-testid="sub-head-credit">
            {t("headCreditDue", { vat: fmt.money(own.reduce((a, g) => a + (g.credit_due?.vat ?? 0), 0)) })}
          </p>
        )}
        {/* a voucher he says never reached him: a money dispute, seen before anything else is paid (Sara, 5أ) */}
        {row?.reported && (
          <p className="text-[13px] font-bold text-sand" data-testid="sub-head-reported">
            {t("headReported", { number: ltr(row.reported) })}
          </p>
        )}
        {/* a deduction waiting for approval moves nothing yet, but must be seen before paying him (Sara, 4هـ-2) */}
        {pendingTakenOf(own) > 0.005 && (
          <p className="text-[13px] font-bold text-sand" data-testid="sub-head-pending-bc">
            {t(decider ? "headPendingBcYou" : "headPendingBc", { amount: fmt.money(pendingTakenOf(own)) })}
          </p>
        )}
        <p className="text-[12px] opacity-80">
          {t("listProjects", { n: running.length })}
          {!all && <> · {t("accountTitleSeenShort")}</>}
        </p>
      </section>
      <div className="grid gap-1 text-[13px]">
        <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
          <DocNo>{s.number}</DocNo>
          {s.vat_number && s.vat_since && (
            <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-[12px] font-semibold text-foreground" data-testid="sub-vat-badge">
              {t(s.vat_since_estimated ? "vatRegisteredEstimated" : "vatRegisteredSince", { date: fmt.date(s.vat_since) })}
            </span>
          )}
          {s.services.length > 0 && <span>· {s.services.map((k) => tp(`kind_${k}`)).join(sep)}</span>}
          {s.phone && (
            <a href={telHref(s.phone)!} className="inline-flex min-h-11 items-center gap-1 text-foreground underline-offset-2 hover:underline" dir="ltr" data-testid="sub-phone">
              <Phone className="size-3.5" aria-hidden /> {displayPhone(s.phone)}
            </a>
          )}
          {!s.is_active && <Badge tone="neutral">{t("flag_stopped")}</Badge>}
        </p>
        {/* no number vs a number WhatsApp can't reach, fixed in one tap (Sara) */}
        {row?.noPhone && (
          // one line with its icon, the number not repeated (it's right above), same weight as the IBAN line (Sara)
          <p className="text-[13px] text-warning" data-testid="sub-no-phone">
            <AlertTriangle className="me-1.5 inline size-4 align-[-3px]" aria-hidden />
            {s.phone ? t("phoneLandline") : t("noPhone")}
            {canManage && (
              <>
                {" · "}
                <button type="button" onClick={onEditPhone ?? onEdit} className="inline-flex min-h-11 min-w-11 items-center justify-center underline" data-testid="sub-no-phone-fix">
                  {s.phone ? t("phoneLandlineFix") : t("noPhoneFix")}
                </button>
              </>
            )}
          </p>
        )}
        {s.iban ? (
          <p className="flex flex-wrap items-center gap-2" data-testid="sub-iban">
            <span className="text-muted-foreground">{t("iban")}</span>
            <bdi dir="ltr" className="font-latin tabular-nums">{formatIban(s.iban)}</bdi>
            <Button size="icon-sm" variant="ghost" aria-label={copied ? t("copied") : t("copy")} title={copied ? t("copied") : t("copy")}
              onClick={async () => {
                await navigator.clipboard.writeText(s.iban!);
                setCopied(true);
              }}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </p>
        ) : canManage ? (
          <button type="button" onClick={onEdit} className="inline-flex min-h-11 items-center gap-1 justify-self-start text-warning underline" data-testid="sub-iban-missing">
            <AlertTriangle className="size-3.5" aria-hidden /> {t("ibanNone")}
          </button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {review && !(row?.pay.late && canPay && owed) ? (
          <Button onClick={() => onReview(review)} data-testid="sub-next">{t("reviewAgreement")}</Button>
        ) : canPay && owed ? (
          <Button onClick={() => onPay(owed.g)} data-testid="sub-next"><Banknote /> {t("addPayment")}</Button>
        ) : null}
        {/* he holds money of ours: a receipt when he gives it back — outline while he still works for us (the rule is his
            next payment, Saleh 2b); the one clay step when nothing of his is running (Sara, piece 5c-1) */}
        {canPay && onReceive && receiptTarget(own) && (
          <Button variant={running.length === 0 && !review && !owed ? "primary" : "secondary"} onClick={() => onReceive(receiptTarget(own)!)} data-testid="sub-receive"><Receipt /> {t("receiveButton")}</Button>
        )}
        <Button asChild variant="secondary">
          <Link href={`${base}/print/subcontractors/${s.number}/statement`} target="_blank">
            <FileText /> {t("statement")}
          </Link>
        </Button>
        {canManage && (
          <>
            <Button variant="secondary" onClick={onEdit} data-testid="sub-edit">{t("edit")}</Button>
            {s.is_active && <Button variant="secondary" disabled={noProjects} onClick={onAgreement}><Plus /> {t("newAgreement")}</Button>}
          </>
        )}
      </div>
    </div>
  );
}

/** An agreement's movements: the latest three, the rest folded (Sara, Dec 2026: months of them filled screens). */
function Movements({ children }: { children: React.ReactNode }) {
  const t = useTranslations("subs");
  const all = React.Children.toArray(children);
  // a voucher he says never reached him stays in view whatever its age (piece 5أ, Sara): never folded away
  const pinned = (c: React.ReactNode) => React.isValidElement<{ "data-pin"?: boolean }>(c) && !!c.props["data-pin"];
  const top = all.filter((c, i) => i < 3 || pinned(c));
  const rest = all.filter((c, i) => i >= 3 && !pinned(c));
  return (
    <div className="grid gap-1 text-[12px]">
      <ul className="grid gap-1">{top}</ul>
      {rest.length > 0 && (
        <details className="group" data-testid="sub-moves-more">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-[13px] font-semibold text-primary [&::-webkit-details-marker]:hidden">
            {t("movesAll", { n: all.length })}
          </summary>
          <ul className="grid gap-1">{rest}</ul>
        </details>
      )}
    </div>
  );
}

/** His own page: the address is shown once (only its hash is stored); WhatsApp from the owner's number. */
function AgreementStatus({ id, closed, name, dues, set }: { id: string; closed: boolean; name: string; dues: SubDue[]; set: NonNullable<SubActions["setAgreementStatus"]> }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [ask, setAsk] = React.useState(false);
  // closing stops his payments falling due: said with the figures first (Sara, Dec 2026)
  const left = dues.filter((d) => !d.due_at);
  const amount = left.reduce((s, d) => s + d.amount, 0);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t("moreActions")} data-testid="agreement-more"><MoreHorizontal /></IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => (closed ? run(() => set({ id, status: "active" })) : setAsk(true))}
            data-testid="agreement-status"
          >
            {t(closed ? "reopenAgreement" : "closeAgreement")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FormDialog
        open={ask}
        onOpenChange={setAsk}
        title={t("closeConfirmTitle", { name })}
        pending={pending}
        submitLabel={t("closeAgreement")}
        onSubmit={() => run(() => set({ id, status: "closed" }), { onSuccess: () => setAsk(false) })}
      >
        <p className="text-[14px]" data-testid="agreement-close-confirm">
          {left.length ? t("closeConfirm", { count: left.length, amount: fmt.money(amount) }) : t("closeConfirmNone")}
        </p>
      </FormDialog>
    </>
  );
}

function SubLink({ s, link, orgName, actions, working, owed = false }: { s: SubcontractorsData["subs"][number]; link: { expires_at: string } | null; orgName: string; actions?: SubActions; /** he works on a project now */ working: boolean; /** we owe him money: an ended link is worth chasing */ owed?: boolean }) {
  const autoToast = useAutoSentToast();
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [url, setUrl] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  // 90 days, extended by every movement on his account (piece 4b); an expired one is said, never live
  // the moment the card opened (read once: a render never reads the clock)
  const [now] = React.useState(() => Date.now());
  const [extended, setExtended] = React.useState<string | null>(null);
  // the extension's own message went out from the company's number: said once, WhatsApp from mine as a small link (Sara)
  const [extendedSent, setExtendedSent] = React.useState(false);
  const shown = extended ? { expires_at: subLinkExpiry(extended) } : link;
  const state = subLinkState(shown, new Date(now), working);
  const live = state.kind === "active" || state.kind === "soon";
  // already at its longest: the end of the 90th day from today
  const atMax = subLinkAtMax(state.until, new Date(now));
  // a new link runs to the end of the 90th day from today
  const newUntil = new Date(now + 3 * 3600_000 + 90 * 86_400_000).toISOString().slice(0, 10);
  const text = url ? t("waLink", { name: s.name, org: orgName, url, date: fmt.date(newUntil) }) : t("waReminder", { name: s.name, org: orgName, date: fmt.date(state.until ?? newUntil) });
  return (
    <div id="sub-link" className="grid scroll-mt-24 gap-2 rounded-2xl border border-border p-3" data-testid="sub-link">
      <p className="flex items-center gap-2 text-[13px] font-bold">
        <Link2 className="size-4" /> {t("pageTitle")}
      </p>
      {/* an ended link is a warning only when he still has something to follow — work running or money owed (Sara) */}
      <p className={cn("text-[12px]", state.kind === "soon" || (state.kind === "expired" && (working || owed)) ? "font-semibold text-warning" : "text-muted-foreground")} data-testid="sub-link-state">
        {state.kind === "none"
          ? t(waPhone(s.phone) ? "linkNone" : "linkNoneNoWa")
          : state.kind === "expired"
            ? t("linkExpired", { date: fmt.date(state.until!) })
            : state.kind === "soon"
              ? t("linkSoon", { n: state.days, date: fmt.date(state.until!) })
              : t("linkActive", { date: fmt.date(state.until!) })}
      </p>
      {/* he can't get WhatsApp: said once, by his phone's state — never «send it by WhatsApp» beside it (Sara) */}
      {!waPhone(s.phone) && state.kind !== "none" && (
        <p className="text-[12px] text-muted-foreground" data-testid="sub-link-no-wa">
          {t(s.phone ? "linkNoWa" : "linkNoPhone")}
        </p>
      )}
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
            <WhatsAppButton phone={s.phone} text={text} label={t("sendWhatsapp")} variant="primary" />
          </div>
        </div>
      )}
      {/* one line after extending: the date already reads in the state line above (Sara) */}
      {extended && (
        <div className="flex flex-wrap items-center gap-2" data-testid="sub-link-extended">
          <p className="text-[12px] font-semibold text-success">{t(extendedSent ? "extendedSent" : "extendedDone")}</p>
          <WhatsAppButton phone={s.phone} text={t("waExtended", { name: s.name, org: orgName, date: fmt.date(extended) })} label={t(extendedSent ? "sendFromMine" : "sendWhatsapp")} variant={extendedSent ? "ghost" : undefined} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {/* piece 4ح: the SAME link, live or expired, to 90 days from today — never longer; not the card's main step (outline) */}
        {/* already at its longest: no disabled button repeating the date (Sara) */}
        {state.kind !== "none" && actions?.extendLink && !url && !atMax && !extended && (
          <Button
            size="sm"
            variant="secondary"
            loading={pending}
            data-testid="sub-link-extend"
            onClick={() =>
              run(() => actions.extendLink!({ id: s.id }), {
                silent: true,
                onSuccess: (r) => {
                  if (r.ok && r.data) {
                    setExtended(r.data.until);
                    setExtendedSent(r.data.autoSent === true);
                  }
                  autoToast(r);
                },
              })
            }
          >
            <CalendarClock /> {t("extendLink")}
          </Button>
        )}
        <Button
          size="sm"
          loading={pending}
          variant="secondary"
          onClick={() =>
            run(actions?.issueLink && (() => actions.issueLink!({ id: s.id })), {
              silent: true,
              onSuccess: (r) => {
                if (r.ok && r.data) {
                  setUrl(r.data.url);
                  setCopied(false);
                }
                autoToast(r);
              },
            })
          }
        >
          <Send /> {state.kind === "none" ? t("issueLink") : t("renewLink")}
        </Button>
        {/* ending soon: a new link, not a reminder of the one about to end (Sara) */}
        {state.kind === "active" && !url && !extended && <WhatsAppButton phone={s.phone} text={text} label={t("remindWhatsapp")} />}
        {live && (
          <Button size="sm" variant="ghost" loading={pending} onClick={() => run(actions?.revokeLinks && (() => actions.revokeLinks!({ id: s.id })), { onSuccess: () => setUrl(null) })}>
            <XCircle /> {t("revokeLink")}
          </Button>
        )}
      </div>
    </div>
  );
}

export type SubActions = {
  saveSub: Act<{ id: string }>; /** another subcontractor holding the typed number (warn, don't block) */ findPhone?: (i: { phone: string; except?: string }) => Promise<ActionResult<{ number: string; name: string } | null>>; saveAgreement: Act; /** answer the database's question: does this agreement's price include his VAT? */ answerVat?: (i: { id: string; price_includes_vat: boolean }) => Promise<ActionResult>; /** close / reopen an agreement paid by its schedule (it has no edit dialog) */ setAgreementStatus?: (i: { id: string; status: "active" | "closed" }) => Promise<ActionResult>; addWork: Act; deleteWork: (i: { id: string }) => Promise<ActionResult>; addPayment: Act; /** pay by transfer with the bank's proof attached */ addPaymentProof?: (fd: FormData) => Promise<ActionResult>;
  /** the owner cancels a voucher with a reason (it stays, marked cancelled) */
  cancelPayment?: (i: { id: string; reason: string }) => Promise<ActionResult>;
  /** his tax invoice number after the voucher, once (finance.manage) */
  setInvoice?: (i: { id: string; number: string | null; vat?: number | null; date?: string | null }) => Promise<ActionResult>;
  /** the file of his tax invoice on a voucher (Saleh, Dec 2026): `id` or the pay dialog's `key`, a `file` — none = remove */
  setInvoiceFile?: (fd: FormData) => Promise<ActionResult>;
  /** his own page (purchases.manage): a new link (shown once) / revoke */
  issueLink?: Act<{ url: string }>; revokeLinks?: Act;
  /** piece 4ح: the same link 90 days from today (purchases.manage + costs.view) */
  extendLink?: (i: { id: string }) => Promise<ActionResult<{ until: string; changed: boolean; autoSent?: boolean }>>;
  /** piece 5ب: send his agreement for his signature / take it back */
  sendAgreement?: AgreementSignActions["send"]; withdrawAgreement?: AgreementSignActions["withdraw"];
  /** piece 5ج-1: money he gives back (finance.manage), with the bank's proof, and the owner's cancellation */
  addReceipt?: Act; addReceiptProof?: (fd: FormData) => Promise<ActionResult>; cancelReceipt?: (i: { id: string; reason: string }) => Promise<ActionResult>;
  /** piece 5ج-2: his credit note (finance.manage) */
  recordCredit?: Act; recordCreditFile?: (fd: FormData) => Promise<ActionResult>; removeCredit?: (i: { id: string; reason: string }) => Promise<ActionResult>;
};

export function SubcontractorsView({ data, actions, base = "", orgName = "", single = false }: {
  data: SubcontractorsData; actions?: SubActions; base?: string; orgName?: string;
  /** SC- number from a link: that card is marked */
  /** his own page (/projects/subcontractors/<SC> — piece 3, Dec 2026): an account header, then his agreements */
  single?: boolean;
}) {
  const sep = useListSep();
  const t = useTranslations("subs");
  const tp = useTranslations("pricing");
  const quarterName = useVatQuarterName();
  const { fmt } = useFormatter();
  // piece 4ح: his page named in a text only while his link opens (the last day it does)
  const [nowMs] = React.useState(() => Date.now());
  const liveUntil = (subId: string) => {
    const l = (data.links ?? []).find((x) => x.subcontractor_id === subId);
    const st = subLinkState(l ?? null, new Date(nowMs), false);
    return st.kind === "active" || st.kind === "soon" ? st.until : null;
  };
  const dueWhen = useSubDueWhen();
  const [subDialog, setSubDialog] = React.useState<Partial<SubcontractorsData["subs"][number]> | null>(null);
  // «أضفه / عدّله» under his head opens the dialog on his phone (Sara)
  const [focusPhone, setFocusPhone] = React.useState(false);
  const [agreementFor, setAgreementFor] = React.useState<string | null>(null);
  const [editAgreement, setEditAgreement] = React.useState<SubAgreementView | null>(null);
  const [workFor, setWorkFor] = React.useState<SubAgreementView | null>(null);
  const [payFor, setPayFor] = React.useState<SubAgreementView | null>(null);
  const [receiveFor, setReceiveFor] = React.useState<SubAgreementView | null>(null);
  const project = new Map(data.projects.map((p) => [p.id, p]));
  const [today0] = React.useState(today);

  return (
    // his page: the floating assistant steps aside — up to 1440 px, it covered his deductions' amounts (Sara, 4هـ-2)
    <div className="grid gap-4 [&>*]:min-w-0" data-editor={single ? "" : undefined} data-sub-page={single ? "" : undefined}>
      {data.canManage && !single && (
        <Button className="justify-self-start" onClick={() => setSubDialog({ services: [], is_active: true })}>
          <Plus /> {t("newSub")}
        </Button>
      )}
      {data.subs.length === 0 ? (
        <EmptyState icon={<HardHat />} title={t("emptyTitle")} description={t("emptyBody")} />
      ) : (
        data.subs.map((s) => {
          // running agreements first, closed ones after (Abdulaziz's sheet, piece 3)
          const own = data.agreements.filter((g) => g.subcontractor_id === s.id).sort((a, b) => Number(a.status === "closed") - Number(b.status === "closed"));
          // his vouchers on every agreement: the same invoice number twice is said (Sara)
          // his vouchers and his offsets: his one tax invoice may sit on both (4هـ-3 stage B, Munira)
          const hisPayments = own.flatMap((g) => [...g.payments, ...(g.offsets ?? [])]);
          // one rule everywhere (card, statement, his page, forecast): what he earned less what he received, all projects together
          const due = Math.max(0, subTotals(own).due);
          return (
            <section key={s.id} id={s.number} className={single ? "grid gap-4" : cn("grid scroll-mt-4 gap-3 rounded-3xl border bg-surface p-5", "border-border", !s.is_active && "opacity-60")}>
              {single && (
                <SubHead
                  s={s}
                  payday={data.payday}
                  own={own}
                  all={data.allProjects !== false}
                  base={base}
                  canManage={data.canManage}
                  canPay={data.canPay}
                  noProjects={!data.projects.length}
                  decider={data.decideBackcharges}
                  onEdit={() => setSubDialog(s)}
                  onEditPhone={() => { setFocusPhone(true); setSubDialog(s); }}
                  onAgreement={() => setAgreementFor(s.id)}
                  today={data.today}
                  onPay={(g) => setPayFor(g)}
                  onReview={(g) => setEditAgreement(g)}
                  onReceive={actions?.addReceipt ? (g) => setReceiveFor(g) : undefined}
                />
              )}
              {!single && (
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="flex flex-wrap items-center gap-2 text-[16px] font-bold">
                    {s.name} <span className="text-[12px] font-normal text-muted-foreground"><DocNo>{s.number}</DocNo></span>
                  </p>
                  <p className="text-[13px] text-muted-foreground">
                    {[s.services.map((x) => tp(`kind_${x}`)).join(sep), s.phone && phoneForInput(s.phone)].filter(Boolean).join(" · ")}
                  </p>
                  {(data.rates ?? []).some((r) => r.subcontractor_id === s.id) && (
                    <p className="text-[12px] text-muted-foreground">
                      {t("pricingRates")}:{" "}
                      {(data.rates ?? [])
                        .filter((r) => r.subcontractor_id === s.id)
                        .map((r) => (r.basis === "external_per_unit" ? t("ratePerM2", { rate: fmt.money(r.rate) }) : t("rateLump", { rate: fmt.money(r.rate) })))
                        .join(" · ")}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {due > 0 && <Badge tone="warning">{t("dueNow", { amount: fmt.money(due) })}</Badge>}
                  {data.canManage && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => setSubDialog(s)}>
                        {t("edit")}
                      </Button>
                      <Button size="sm" variant="secondary" disabled={!data.projects.length || !s.is_active} onClick={() => setAgreementFor(s.id)}>
                        <Plus /> {t("newAgreement")}
                      </Button>
                    </>
                  )}
                </div>
              </div>
              )}
              {!single && own.length > 1 && <SubAccount own={own} all={data.allProjects !== false} />}
              {!single && (
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="secondary">
                    <Link href={`${base}/print/subcontractors/${s.number}/statement`} target="_blank">
                      <FileText /> {t("statement")}
                    </Link>
                  </Button>
                </div>
              )}
              {!single && data.canManage && s.is_active && data.allProjects !== false && <SubLink s={s} link={(data.links ?? []).find((l) => l.subcontractor_id === s.id) ?? null} orgName={orgName} actions={actions} working={own.some((g) => g.status === "active") || Math.abs(due) > 0.005} owed={due > 0.005} />}
              {own.length === 0 && <p className="text-[13px] text-muted-foreground">{t("noAgreements")}</p>}
              {own.map((g, gi) => {
                const earned = g.work.reduce((a, w) => a + w.amount, 0);
                const paid = paidOf([g]);
                // an approved repair deduction lowers what is due on it, like a payment (piece 4هـ-2)
                const sum = subSummary(g, earned, paid, takenOf([g]));
                // paid by stages: each line names the payment that fell due, never «إنجاز 50%» (Sara, Dec 2026)
                const dueSeq = g.dues?.length ? dueOfWork(g.dues, g.work) : [];
                const fromDue = dueSeq.map((q) => (q == null ? null : g.dues!.find((d) => d.seq === q) ?? null));
                const p = project.get(g.contract_id);
                return (
                  <div key={g.id} id={g.number ? `agreement-${g.number}` : undefined} className="grid scroll-mt-24 gap-3 rounded-2xl bg-surface-sunken/50 p-4" data-testid="sub-agreement">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {/* the warranty sits under the title on every width (Sara) */}
                      <div className="grid min-w-0 gap-1">
                      <p className="font-bold">
                        {p ? (
                          (() => {
                            const href = data.projectLinks ? projectHref(p.number, data.projectLinks) : null;
                            const label = <>{p.client} · <DocNo>{p.number}</DocNo></>;
                            return href ? <Link href={`${base}${href}`} className="inline-flex items-center hover:text-primary hover:underline pointer-coarse:min-h-11">{label}</Link> : label;
                          })()
                        ) : "—"}{" "}
                        · {g.scope}
                      </p>
                      <SubWarrantyLine w={g.warranty} today={data.today ?? ""} />
                      {/* piece 5ب: his signature on it, the document, «إرسال للتوقيع» */}
                      <AgreementSignLine
                        g={g}
                        canManage={data.canManage}
                        hasLink={!!liveUntil(s.id)}
                        base={base}
                        sub={{ name: s.name, phone: s.phone }}
                        project={p?.client ?? null}
                        actions={actions?.sendAgreement && actions.withdrawAgreement ? { send: actions.sendAgreement, withdraw: actions.withdrawAgreement } : undefined}
                      />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge>{g.basis === "per_m2" ? (g.vat?.since && g.schedule !== "stages" ? t(g.vat.inclusive ? "perM2In" : "perM2Ex", { rate: fmt.money(g.rate) }) : t("perM2", { rate: fmt.money(g.rate) })) : t("lump")}</Badge>
                        <Badge tone="info">{t(`sched_${g.schedule}`)}</Badge>
                        {g.schedule === "progress" && g.auto_progress && g.status === "active" && <Badge>{t("autoFollows")}</Badge>}
                        {g.status === "closed" && <Badge tone="neutral">{t("closed")}</Badge>}
                        {data.canManage && g.schedule !== "stages" && (
                          <Button size="sm" variant="ghost" onClick={() => setEditAgreement(g)} data-testid="agreement-edit">
                            {t("edit")}
                          </Button>
                        )}
                        {/* a cancelled order (not among the accepted projects) stays closed: no «reopen» (Munira, Dec 2026) */}
                        {data.canManage && g.schedule === "stages" && actions?.setAgreementStatus && (g.status === "active" || !!p) && (
                          <AgreementStatus id={g.id} closed={g.status === "closed"} name={s.name} dues={g.dues ?? []} set={actions.setAgreementStatus} />
                        )}
                      </div>
                    </div>
                    {g.review && g.status === "active" && (
                      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="agreement-review">
                        <AlertTriangle className="size-4 shrink-0" aria-hidden />
                        <span className="min-w-0 flex-1 basis-[calc(100%-2rem)]">{glueAmounts(t(g.review.startsWith("MS-") ? "reviewMeasurement" : "reviewAddendum", { number: ltr(g.review) }))}</span>
                        {reviewDocHref(g.review, data, base) && (
                          <Link
                            href={reviewDocHref(g.review, data, base)!}
                            target="_blank"
                            className="inline-flex min-h-11 items-center text-[13px] font-semibold underline"
                            data-testid="agreement-review-doc"
                          >
                            {t(g.review.startsWith("MS-") ? "reviewOpenSheet" : "reviewOpenAddendum")}
                          </Link>
                        )}
                        {data.canManage && g.schedule !== "stages" && (
                          <Button size="sm" variant="secondary" onClick={() => setEditAgreement(g)} data-testid="agreement-review-open">
                            {t("reviewAgreement")}
                          </Button>
                        )}
                      </div>
                    )}
                    {/* his agreement priced before the VAT question existed: answered here, with the figures (Sara) */}
                    {g.vat_review && g.status === "active" && <VatQuestion g={g} canAnswer={data.canManage && !!actions?.answerVat} answer={actions?.answerVat} />}
                    <div className={cn("grid grid-cols-2 gap-3 text-[13px]", sum.taken > 0 ? (sum.ahead > 0.005 && sum.owesUs > 0.005 ? "sm:grid-cols-6" : "sm:grid-cols-5") : "sm:grid-cols-4")}>
                      <Stat label={t("agreed")} value={fmt.money(sum.total)} note={g.vat?.since && g.vat.since <= today0 && !g.vat_review ? t("vatIncludedDue") : undefined} />
                      <Stat label={t(g.schedule === "stages" ? "earnedDue" : "earned")} value={fmt.money(sum.earned)} />
                      {/* his vouchers; what he gave back apart (Sara, 5ج-1) */}
                      <Stat label={t("paid")} value={fmt.money(sum.paid + receivedOf([g]))} />
                      {receivedOf([g]) > 0 && <Stat label={t("backTotal")} value={fmt.money(receivedOf([g]))} />}
                      {sum.taken > 0 && <Stat label={t("bcTaken")} value={fmt.money(sum.taken)} />}
                      {/* paid beyond the work: said as an advance, never «owed 0» (Abdulaziz's match, Dec 2026) */}
                      {sum.ahead > 0.005 || sum.owesUs > 0.005 ? (
                        <>
                          {sum.ahead > 0.005 && <Stat label={t("paidAhead")} value={fmt.money(sum.ahead)} strong />}
                          {sum.owesUs > 0.005 && <Stat label={t("headOwesUs")} value={fmt.money(sum.owesUs)} strong />}
                        </>
                      ) : (
                        <Stat label={t("due")} value={fmt.money(sum.due)} strong />
                      )}
                    </div>
                    {/* paid by stages: his payments say how far it is, never a bar of «work done» (Sara, Dec 2026) */}
                    {g.schedule !== "stages" && (
                      <div className="h-2 overflow-hidden rounded-full bg-surface" role="progressbar" aria-label={t("progressLabel", { n: Math.round(sum.progress) })} aria-valuenow={sum.progress} aria-valuemin={0} aria-valuemax={100}>
                        <div className="h-full rounded-full bg-primary" style={{ width: `${sum.progress}%` }} />
                      </div>
                    )}
                    {sum.overpaid && (
                      <p className="flex gap-2 text-[12px] text-danger">
                        <AlertTriangle className="size-3.5" /> {t("overpaid")}
                      </p>
                    )}
                    {sum.overEarned && (
                      <p className="flex gap-2 text-[12px] text-warning">
                        <AlertTriangle className="size-3.5" /> {t("overEarned")}
                      </p>
                    )}
                    {/* his credit note expected (piece 5ج-2): asked, recorded here */}
                    <CreditDueLine
                      g={g}
                      // the page's one clay step when nothing weighs more: nothing owed to him, nothing of ours to
                      // collect, no agreement to review (Sara, 5ج-2: he is listed under «يحتاج إجراء» for it)
                      primary={own.findIndex((x) => x.credit_due) === gi && due <= 0.005 && !receiptTarget(own) && !own.some((x) => x.status === "active" && x.review)}
                      sub={{ name: s.name, phone: s.phone }}
                      project={p?.client ?? ""}
                      orgName={orgName}
                      buyer={data.buyer}
                      rate={data.vatRate ?? 15}
                      actions={data.canPay && actions?.recordCredit ? { record: actions.recordCredit, recordFile: actions.recordCreditFile } : undefined}
                    />
                    {g.dues && g.dues.length > 0 && <SubDues dues={g.dues} paid={sum.paid} taken={sum.taken} payday={data.payday} today={data.today} />}
                    <div className="flex flex-wrap gap-2">
                      {data.canManage && s.is_active && g.status === "active" && g.schedule !== "stages" && (
                        <Button size="sm" variant="secondary" onClick={() => setWorkFor(g)}>
                          <Plus /> {t("addWork")}
                        </Button>
                      )}
                      {/* a closed agreement takes a payment only while something is owed to him on it (Sara, 5ج-1 round 2) */}
                      {data.canPay && (g.status === "active" || sum.due > 0.005) && (
                        <Button size="sm" variant="secondary" onClick={() => setPayFor(g)}>
                          <Banknote /> {t("addPayment")}
                        </Button>
                      )}
                    </div>
                    {(g.work.length > 0 || g.payments.length > 0 || (g.voids?.length ?? 0) > 0 || (g.backcharges?.length ?? 0) > 0 || (g.offsets?.length ?? 0) > 0 || (g.receipts?.length ?? 0) > 0 || (g.credit_notes?.length ?? 0) > 0) && (
                      <Movements>
                        {/* repair costs taken off him sit among his movements by date, as on his own page (Sara, 4هـ-2); a waiting one on top */}
                        {[...(g.backcharges ?? []).map((b) => ({ date: b.on ?? "9999-12-31", el: (
                            <BackchargeLine key={b.id} b={b} base={base} decider={data.decideBackcharges} docs={data.canSeeVouchers}>
                              {/* the offsets of this deduction on this project sit under it, never as money of their own (Sara) */}
                              {(g.offsets ?? []).filter((o) => o.backcharge_id === b.id).map((o) => (
                                <OffsetLine key={o.id} o={o} g={g} others={hisPayments} setInvoice={data.canPay && !o.closedQuarter ? actions?.setInvoice : undefined} nested />
                              ))}
                            </BackchargeLine>
                          ) })),
                          // money he gave back (piece 5ج-1): with his vouchers by date
                          ...(g.receipts ?? []).map((r) => ({ date: r.received_on, el: <ReceiptMoveLine key={r.id} r={r} base={base} canSeeVouchers={!!data.canSeeVouchers} sub={{ name: s.name, phone: s.phone }} project={p?.client ?? ""} orgName={orgName} onPage={(data.links ?? []).some((l) => l.subcontractor_id === s.id && l.expires_at > new Date().toISOString())} cancel={data.canCancel ? actions?.cancelReceipt : undefined} /> })),
                          // a repair deduction settling his work here (4هـ-3 rule 6): no money, his VAT and his invoice like a voucher
                          ...(g.offsets ?? []).filter((o) => !(g.backcharges ?? []).some((b) => b.id === o.backcharge_id)).map((o) => {
                            // a deduction on another of his projects settled this work: named, with our invoice (Sara)
                            const from = own.find((x) => (x.backcharges ?? []).some((b) => b.id === o.backcharge_id));
                            const bc = from?.backcharges?.find((b) => b.id === o.backcharge_id);
                            return { date: o.paid_on, el: <OffsetLine key={o.id} o={o} g={g} others={hisPayments}
                              from={from ? { project: project.get(from.contract_id)?.client ?? "", invoice: bc?.invoice ?? null } : undefined}
                              setInvoice={data.canPay && !o.closedQuarter ? actions?.setInvoice : undefined} /> };
                          }),
                          // his credit notes (piece 5ج-2): by their date, moving no money
                          ...(g.credit_notes ?? []).map((c) => ({ date: c.date, el: <CreditNoteLine key={c.id} c={c} canSeeFile={!!data.canSeeVouchers} remove={data.canPay ? actions?.removeCredit : undefined} /> })),
                          ...[...g.work.map((w, i) => ({ ...w, type: "work" as const, date: w.work_date, due: fromDue[i] })), ...g.payments.map((x) => ({ ...x, type: "pay" as const, date: x.paid_on })), ...(g.voids ?? []).map((x) => ({ ...x, type: "void" as const, date: x.paid_on }))]
                          .map((e) => ({ date: e.date, el: (
                            <li key={e.id} data-pin={e.type === "pay" && e.ack?.status === "reported" ? true : undefined} className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-1">
                              <span>
                                {fmt.date(e.date)} ·{" "}
                                {e.type === "work"
                                  ? e.due
                                    ? t("dueWork", { seq: e.due.seq, when: dueWhen(e.due) })
                                    : e.quantity_m2 != null
                                    ? t("workM2", { n: fmt.number(e.quantity_m2, m2Digits(e.quantity_m2)) })
                                    : t("workPct", { n: fmt.number(e.percent ?? 0, 0) })
                                  : t(`method_${e.method}` as "method_cash")}
                                {e.type !== "work" && (data.canSeeVouchers ? (
                                  <Link href={`${base}/print/sub-payments/${e.number}`} target="_blank" className="ms-1.5 text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center">
                                    <DocNo>{e.number}</DocNo>
                                  </Link>
                                ) : (
                                  <span className="ms-1.5"><DocNo>{e.number}</DocNo></span>
                                ))}
                                {e.type !== "work" && e.proof && data.canSeeVouchers && (
                                  <a href={`/api/sub-payments/${e.id}`} target="_blank" rel="noreferrer" className="ms-1.5 inline-flex items-center gap-0.5 font-semibold text-foreground underline pointer-coarse:min-h-11" data-testid="sub-proof">
                                    <FileText className="size-3" aria-hidden /> {t("proofOpen")}
                                  </a>
                                )}
                                {e.type === "void" && (
                                  <>
                                    <span className="ms-1.5 rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger" data-testid="voucher-cancelled">{t("cancelled")}</span>
                                    <span className="block text-muted-foreground"><bdi>{t("cancelledBy", { date: fmt.date(e.cancelled_at), reason: glueAmounts(e.reason) })}</bdi></span>
                                  </>
                                )}
                                {e.type === "pay" && <ReceiptLine ack={e.ack} createdAt={e.created_at} />}
                                {e.type === "work" && e.auto && !e.due && (
                                  <span className="ms-1.5 rounded-full bg-surface-sunken px-2 py-0.5 text-[11px] font-semibold text-foreground">{t("autoEntry")}</span>
                                )}
                                {e.type === "work" && (e.vat ?? 0) > 0 && (
                                  <span className="block text-muted-foreground" data-testid="work-vat">{t("workVat", { vat: fmt.money(e.vat!) })}</span>
                                )}
                                {e.type === "pay" && ((e.vat ?? 0) > 0 || e.invoice_number) && (
                                  <span className="block text-muted-foreground" data-testid="pay-vat">
                                    {[(e.vat ?? 0) > 0 ? t("payVat", { vat: fmt.money(e.vat!) }) : null, e.invoice_number ? t("payInvoice", { number: ltr(e.invoice_number) }) : null].filter(Boolean).join(" · ")}
                                  </span>
                                )}
                                {(e.type === "pay" || e.type === "void") && e.invoice_file && data.canSeeVouchers && (
                                  <a href={`/api/sub-payments/${e.id}/invoice`} target="_blank" rel="noreferrer" className="me-2 inline-flex items-center gap-0.5 text-[13px] font-semibold text-foreground underline pointer-coarse:min-h-11" data-testid="sub-invoice-file">
                                    <FileText className="size-3" aria-hidden /> {t("invoiceFileOpen")}
                                  </a>
                                )}
                                {e.type === "pay" && e.invoice_number && !e.invoice_file && data.canPay && actions?.setInvoiceFile && <InvoiceFile pay={e} save={actions.setInvoiceFile} />}
                                {e.type === "pay" && e.invoice_review && (
                                  <span className="flex flex-wrap items-center gap-x-2 text-[13px]" data-testid="pay-invoice-review">
                                    <span className="font-semibold text-warning">{t("invoiceReview")}</span>
                                    {data.canPay && actions?.setInvoice && !e.inQoyod && !e.closedQuarter && <AddInvoice pay={e} others={hisPayments} save={actions.setInvoice} cap={invoiceVatMax(g.vat, e.paid_on, e.amount, e.invoice_vat_now ?? e.vat ?? 0)} review />}
                                  </span>
                                )}
                                {e.type === "pay" && (e.vat ?? 0) > 0 && !e.invoice_number && (
                                  <span className="flex flex-wrap items-center gap-x-2 text-[13px]" data-testid="pay-no-invoice">
                                    <span className="font-semibold text-warning">{t("payNoInvoice")}</span>
                                    {data.canPay && actions?.setInvoice && <AddInvoice pay={e} others={hisPayments} save={actions.setInvoice} saveFile={actions.setInvoiceFile} cap={invoiceVatMax(g.vat, e.paid_on, e.amount, e.invoice_vat_now ?? e.vat ?? 0)} />}
                                  </span>
                                )}

                                {e.type === "void" && e.received_at && (
                                  <span className="block text-muted-foreground" data-testid="void-was-received">{t("receiptWasDone", { date: keepTime(fmt.dateTime(e.received_at)) })}</span>
                                )}
                                {e.type === "pay" && e.closedQuarter && (data.canPay || data.canCancel) && (
                                  <span className="block text-[13px] text-muted-foreground" data-testid="pay-closed-quarter">
                                    {t("payClosedQuarter", { quarter: quarterName(e.closedQuarter) })}
                                    {data.canSeeVouchers && (
                                      <>
                                        {" "}
                                        <Link href={`${base}/reports?tab=vat`} className="font-semibold text-foreground underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="pay-closed-quarter-link">
                                          {t("openPurchaseVat")}
                                        </Link>
                                      </>
                                    )}
                                  </span>
                                )}
                                {e.type === "work" && !e.due && g.vat?.since && e.date < g.vat.since && (
                                  <span className="block text-muted-foreground" data-testid="work-no-vat">{t("workBeforeReg")}</span>
                                )}
                                {e.type === "work" && e.note && (!e.auto || /MS-\d/.test(e.note)) && (
                                  <span className="block text-muted-foreground" data-testid="work-note"><bdi>{e.note}</bdi></span>
                                )}
                              </span>
                              <span className="flex flex-wrap items-center gap-1">
                                <span className={cn("font-latin whitespace-nowrap tabular-nums", e.type === "void" && "text-muted-foreground line-through")}>
                                  {e.type === "work" ? "+\u00a0" : e.type === "pay" ? "−\u00a0" : ""}
                                  {fmt.money(e.amount)}
                                </span>
                                {e.type === "pay" && (
                                  <PayLineMenu
                                    entry={e}
                                    g={g}
                                    others={hisPayments}
                                    cancel={data.canCancel ? actions?.cancelPayment : undefined}
                                    setInvoice={data.canPay && e.invoice_number && !e.inQoyod && !e.closedQuarter ? actions?.setInvoice : undefined}
                                    setInvoiceFile={data.canPay && e.invoice_file ? actions?.setInvoiceFile : undefined}
                                  />
                                )}
                                {e.type === "void" && (
                                  <WhatsAppButton
                                    phone={s.phone}
                                    label={t("waCancelledButton")}
                                    text={t("waCancelled", { name: s.name, amount: fmt.money(e.amount), voucher: ltr(e.number), project: p ? p.client : "", org: orgName })}
                                  />
                                )}
                                {e.type === "work" && data.canManage && actions && g.schedule !== "stages" && (
                                  <DeleteWork entry={e} g={g} del={actions.deleteWork} />
                                )}
                                {/* he said it never reached him: answer his report, never «انصرف لك» again (Sara, 5أ) */}
                                {e.type === "pay" && e.ack?.status === "reported" && (
                                  <WhatsAppButton
                                    phone={s.phone}
                                    label={t("waReportedButton")}
                                    text={t("waReported", { name: s.name, amount: fmt.money(e.amount), voucher: ltr(e.number), date: fmt.date(e.paid_on), org: orgName })}
                                  />
                                )}
                                {e.type === "pay" && e.ack?.status !== "reported" && (
                                  <WhatsAppButton
                                    phone={s.phone}
                                    label={t("waPaidButton")}
                                    text={liveUntil(s.id) ? t("waPaid", { name: s.name, amount: fmt.money(e.amount), voucher: ltr(e.number), project: p ? p.client : "", org: orgName, date: fmt.date(liveUntil(s.id)!) }) : t("waPaidNoLink", { name: s.name, amount: fmt.money(e.amount), voucher: ltr(e.number), project: p ? p.client : "", org: orgName })}
                                  />
                                )}
                              </span>
                            </li>
                          ) }))]
                          .sort((a, b) => (a.date < b.date ? 1 : -1))
                          .map((x) => x.el)}
                      </Movements>
                    )}
                  </div>
                );
              })}
              {/* his page's link: a rare tool, after his agreements (Sara) */}
              {single && data.canManage && s.is_active && data.allProjects !== false && <SubLink s={s} link={(data.links ?? []).find((l) => l.subcontractor_id === s.id) ?? null} orgName={orgName} actions={actions} working={own.some((g) => g.status === "active") || Math.abs(due) > 0.005} owed={due > 0.005} />}
            </section>
          );
        })
      )}
      {subDialog && <SubDialog initial={subDialog} onClose={() => { setSubDialog(null); setFocusPhone(false); }} save={actions?.saveSub} findPhone={actions?.findPhone} focusPhone={focusPhone} base={base} />}
      {agreementFor && (
        <AgreementDialog
          subId={agreementFor}
          projects={data.projects}
          rate={(data.rates ?? []).find((r) => r.subcontractor_id === agreementFor)}
          vatRate={subVatRate(data, agreementFor)}
          onClose={() => setAgreementFor(null)}
          save={actions?.saveAgreement}
        />
      )}
      {editAgreement && (
        <AgreementDialog subId={editAgreement.subcontractor_id} projects={data.projects} initial={editAgreement} vatRate={subVatRate(data, editAgreement.subcontractor_id)} reviewDoc={reviewDocHref(editAgreement.review, data, base)} onClose={() => setEditAgreement(null)} save={actions?.saveAgreement} />
      )}
      {workFor && <WorkDialog agreement={workFor} today={today0} onClose={() => setWorkFor(null)} save={actions?.addWork} />}
      {receiveFor && actions?.addReceipt && (
        <ReceiveDialog
          agreements={data.agreements.filter((g) => g.subcontractor_id === receiveFor.subcontractor_id)}
          start={receiveFor}
          who={t("payFor", { name: data.subs.find((x) => x.id === receiveFor.subcontractor_id)?.name ?? "", project: project.get(receiveFor.contract_id)?.client ?? "" })}
          project={(g) => project.get(g.contract_id)?.client ?? ""}
          balanceDays={data.balanceDays}
          onClose={() => setReceiveFor(null)}
          actions={{ add: actions.addReceipt, addProof: actions.addReceiptProof }}
        />
      )}
      {payFor && <PayDialog agreement={payFor} who={t("payFor", { name: data.subs.find((x) => x.id === payFor.subcontractor_id)?.name ?? "", project: project.get(payFor.contract_id)?.client ?? "" })} balanceDays={data.balanceDays} allPayments={data.agreements.filter((g) => g.subcontractor_id === payFor.subcontractor_id).flatMap((g) => [...g.payments, ...(g.offsets ?? [])])} overallDue={subTotals(data.agreements.filter((g) => g.subcontractor_id === payFor.subcontractor_id)).due} pendingTaken={pendingTakenOf(data.agreements.filter((g) => g.subcontractor_id === payFor.subcontractor_id))} decider={data.decideBackcharges} onClose={() => setPayFor(null)} save={actions?.addPayment} saveProof={actions?.addPaymentProof} saveInvoiceFile={data.canPay ? actions?.setInvoiceFile : undefined} />}
    </div>
  );
}

/** A voucher's «⋯»: correct his invoice number (finance, until Qoyod) and cancel it (the owner). */
function PayLineMenu({ entry, g, others, cancel, setInvoice, setInvoiceFile }: { entry: SubAgreementView["payments"][number]; g: SubAgreementView; others: SubAgreementView["payments"]; cancel?: (i: { id: string; reason: string }) => Promise<ActionResult>; setInvoice?: (i: { id: string; number: string | null; vat?: number | null; date?: string | null }) => Promise<ActionResult>; /** change / remove the attached file of his invoice */ setInvoiceFile?: (fd: FormData) => Promise<ActionResult> }) {
  const [edit, setEdit] = React.useState(false);
  const [editFile, setEditFile] = React.useState(false);
  if (!cancel && !setInvoice && !setInvoiceFile) return null;
  // his live credit note lowers this voucher's invoice: neither the invoice nor the voucher moves under it (Munira, 5ج-2 round 2)
  const noteOn = g.credit_notes?.find((c) => c.payment_id === entry.id && !c.removed)?.number ?? null;
  return (
    <>
      <CancelVoucher entry={entry} g={g} cancel={cancel} noteOn={noteOn} onEditInvoice={setInvoice ? () => setEdit(true) : undefined} onEditInvoiceFile={setInvoiceFile ? () => setEditFile(true) : undefined} />
      {setInvoiceFile && <InvoiceFile pay={entry} save={setInvoiceFile} open={editFile} onClose={() => setEditFile(false)} />}
      {setInvoice && <AddInvoice pay={entry} others={others} save={setInvoice} cap={invoiceVatMax(g.vat, entry.paid_on, entry.amount, entry.invoice_vat_now ?? entry.vat ?? 0)} open={edit} onClose={() => setEdit(false)} />}
    </>
  );
}

/** «الربع 4، 2026» from the quarter's first day */
function useVatQuarterName() {
  const tf = useTranslations("finance");
  return (period: string) => tf("vatQuarter", { q: Math.floor((Number(period.slice(5, 7)) - 1) / 3) + 1, y: period.slice(0, 4) });
}

function CancelVoucher({ entry, g, cancel, onEditInvoice, onEditInvoiceFile, noteOn = null }: { /** change / remove the file of his invoice (Saleh, Dec 2026) */ onEditInvoiceFile?: () => void; /** his live credit note on this voucher's invoice */ noteOn?: string | null; entry: { id: string; number: string; paid_on: string; amount: number; inQoyod?: boolean; closedQuarter?: string | null; ack?: ReceiptAck | null }; g: SubAgreementView; /** the owner only */ cancel?: (i: { id: string; reason: string }) => Promise<ActionResult>; /** «تعديل رقم فاتورته»: a rare correction, in the voucher's menu (Sara, round 3) */ onEditInvoice?: () => void }) {
  const t = useTranslations("subs");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const quarterName = useVatQuarterName();
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [ask, setAsk] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  // what his account becomes without this voucher, said before (as deleting work does)
  const earned = g.work.reduce((a, w) => a + w.amount, 0);
  const paid = Math.round((paidOf([g]) - entry.amount) * 100) / 100;
  const left = Math.round((earned - paid - takenOf([g])) * 100) / 100;
  return (
    <>
      {/* a rare money action of the owner's: in the line's menu with its words, never a bare icon (Sara) */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t("voucherMore")} data-testid="voucher-more"><MoreHorizontal /></IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {onEditInvoice && (
            <DropdownMenuItem disabled={!!noteOn} onSelect={onEditInvoice} data-testid="edit-invoice">
              <FileText /> {t("editInvoice")}
            </DropdownMenuItem>
          )}
          {onEditInvoiceFile && (
            <DropdownMenuItem onSelect={onEditInvoiceFile} data-testid="edit-invoice-file">
              <Paperclip /> {t("invoiceFileChange")}
            </DropdownMenuItem>
          )}
          {cancel && (
            <DropdownMenuItem destructive disabled={entry.inQoyod || !!entry.closedQuarter || !!noteOn} onSelect={() => setAsk(true)} data-testid="cancel-voucher">
              <XCircle /> {t("cancelVoucher")}
            </DropdownMenuItem>
          )}
          {noteOn && <p className="max-w-60 px-3 pb-2 text-[12px] text-muted-foreground" data-testid="voucher-note-on">{t("voucherNoteOn", { number: ltr(noteOn) })}</p>}
          {cancel && entry.inQoyod && <p className="max-w-60 px-3 pb-2 text-[12px] text-muted-foreground">{t("cancelInQoyod")}</p>}
          {cancel && !entry.inQoyod && entry.closedQuarter && <p className="max-w-60 px-3 pb-2 text-[12px] text-muted-foreground" data-testid="cancel-closed-quarter">{t("cancelClosedQuarter", { quarter: quarterName(entry.closedQuarter) })}</p>}
        </DropdownMenuContent>
      </DropdownMenu>
      <FormDialog
        open={ask}
        onOpenChange={(o) => { setAsk(o); if (!o) { setReason(""); setErr(null); } }}
        title={t("cancelVoucherTitle", { number: ltr(entry.number) })}
        pending={pending}
        danger
        cancelLabel={tc("back")}
        submitLabel={t("cancelVoucher")}
        submitDisabled={reason.trim().length < 3}
        onSubmit={() => run(() => cancel!({ id: entry.id, reason: reason.trim() }), { onSuccess: () => setAsk(false), onFieldErrors: (e) => setErr(e.reason ? te("reasonShort") : null) })}
      >
        <div className="grid gap-3 text-[14px]" data-testid="cancel-voucher-confirm">
          <p>{t("cancelVoucherWhat", { date: fmt.date(entry.paid_on), amount: fmt.money(entry.amount) })}</p>
          {/* he confirmed it from his page: warn, never block (piece 5أ — a confirmation by mistake mustn't lock the owner) */}
          {entry.ack?.status === "received" && entry.ack.received_at && (
            <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px] font-semibold" data-testid="cancel-voucher-received">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("cancelReceived", { date: keepTime(fmt.dateTime(entry.ack.received_at)) })}
            </p>
          )}
          <p>{t("cancelVoucherAfter", { paid: fmt.money(paid), left: fmt.money(Math.max(0, left)) })}</p>
          {left < -0.005 && (
            <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("cancelVoucherAhead", { amount: fmt.money(-left) })}
            </p>
          )}
          <p className="text-[13px] text-muted-foreground">{t("cancelVoucherKeeps")}</p>
          <Field id="cancel-reason" label={t("cancelReason")} error={err ?? undefined}>
            <Textarea id="cancel-reason" value={reason} onChange={(ev) => setReason(ev.target.value)} maxLength={300} rows={2} />
          </Field>
        </div>
      </FormDialog>
    </>
  );
}

function DeleteWork({ entry, g, del }: { entry: { id: string; work_date: string; quantity_m2: number | null; percent: number | null; amount: number; auto: boolean }; g: SubAgreementView; del: (i: { id: string }) => Promise<ActionResult> }) {
  const t = useTranslations("subs");
  const tc = useTranslations("common");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [ask, setAsk] = React.useState(false);
  // never at one tap (Sara / Abdulaziz, Dec 2026): what goes and what his account becomes, first
  const after = afterWorkDeleted(g.work, paidOf([g]) + takenOf([g]), entry.id);
  const what = entry.quantity_m2 != null ? t("workM2", { n: fmt.number(entry.quantity_m2, m2Digits(entry.quantity_m2)) }) : t("workPct", { n: fmt.number(entry.percent ?? 0, 0) });
  return (
    <>
      <IconButton label={t("deleteWork")} onClick={() => setAsk(true)} data-testid="delete-work">
        <Trash2 />
      </IconButton>
      <FormDialog
        open={ask}
        onOpenChange={setAsk}
        title={t("deleteWorkTitle")}
        pending={pending}
        danger
        cancelLabel={tc("back")}
        submitLabel={t("deleteWork")}
        onSubmit={() => run(() => del({ id: entry.id }), { onSuccess: () => setAsk(false) })}
      >
        <div className="grid gap-2 text-[14px]" data-testid="delete-work-confirm">
          <p>
            {fmt.date(entry.work_date)} · {what} · <span className="font-latin whitespace-nowrap tabular-nums">{fmt.money(entry.amount)}</span>
          </p>
          <p>{t("deleteWorkAfter", { earned: fmt.money(after.earned), paid: fmt.money(after.paid), left: fmt.money(Math.max(0, after.left)) })}</p>
          {after.left < -0.005 && (
            <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("deleteWorkAhead", { amount: fmt.money(-after.left) })}
            </p>
          )}
          <p className="text-[13px] text-muted-foreground">{t("deleteWorkGone")}</p>
          {entry.auto && <p className="text-[13px] text-muted-foreground">{t("deleteWorkAuto")}</p>}
        </div>
      </FormDialog>
    </>
  );
}

function Stat({ label, value, strong, note }: { label: string; value: string; strong?: boolean; note?: string }) {
  return (
    <div>
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className={cn("font-latin tabular-nums", strong ? "text-[15px] font-extrabold" : "font-bold")}>{value}</p>
      {note && <p className="text-[11px] text-muted-foreground" data-testid="stat-note">{note}</p>}
    </div>
  );
}

/** The database's question on an older lump sum: two answers with their figures, nothing chosen for him (Sara, Dec 2026). */
function VatQuestion({ g, canAnswer, answer }: { g: SubAgreementView; canAnswer: boolean; answer?: (i: { id: string; price_includes_vat: boolean }) => Promise<ActionResult> }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const price = g.basis === "lump" ? g.rate : g.rate * (g.quantity_m2 ?? 0);
  // what each answer makes of it: work before his registration stays without VAT (Sara, round 2)
  const inc = valueUnder(g, true);
  const ex = valueUnder(g, false);
  const pick = (inc: boolean) => run(answer && (() => answer({ id: g.id, price_includes_vat: inc })));
  return (
    <div className="grid gap-2 rounded-2xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="agreement-vat-review">
      <p className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{t("vatQuestion", { price: fmt.money(price) })}</span>
      </p>
      {canAnswer && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => pick(true)} data-testid="vat-answer-in">
            {t("vatAnswerIn", { total: fmt.money(inc) })}
          </Button>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => pick(false)} data-testid="vat-answer-ex">
            {t("vatAnswerEx", { total: fmt.money(ex), vat: fmt.number(Math.max(0, ex - inc), 2) })}
          </Button>
        </div>
      )}
    </div>
  );
}

export function SubDialog({ initial, onClose, save, findPhone, focusPhone = false, base = "" }: { initial: Partial<SubcontractorsData["subs"][number]>; onClose: () => void; save?: Act<{ id: string }>; findPhone?: FindSubPhone; /** opened from «أضفه / عدّله»: the phone field takes the focus */ focusPhone?: boolean; base?: string }) {
  const t = useTranslations("subs");
  const tp = useTranslations("pricing");
  const { run, pending, fieldText } = useActionRunner();
  const [name, setName] = React.useState(initial.name ?? "");
  // his WhatsApp phone: the same check as his team in the schedule (piece 4a, Sara round 2)
  const ph = useSubPhone({ initial: initial.phone, findPhone, except: initial.id });
  const phone = ph.phone;
  const [services, setServices] = React.useState<ServiceKind[]>(initial.services ?? []);
  const [vat, setVat] = React.useState(initial.vat_number ?? "");
  const [vatSince, setVatSince] = React.useState(initial.vat_since ?? "");
  // «مطلوب» once he left the field empty, never before: the hint says which date (Sara, round 3)
  const [sinceTouched, setSinceTouched] = React.useState(false);
  const [iban, setIban] = React.useState(initial.iban ?? "");
  const [address, setAddress] = React.useState(initial.address ?? "");
  const [cr, setCr] = React.useState(initial.cr_number ?? "");
  const [city, setCity] = React.useState(initial.city ?? "");
  const [notes, setNotes] = React.useState(initial.notes ?? "");
  const [active, setActive] = React.useState(initial.is_active ?? true);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={initial.id ? t("editNamed", { name: initial.name ?? "" }) : t("newSub")}
      pending={pending}
      submitDisabled={!!vat.trim() && (!vatSince || vatSince > todayDay())}
      onSubmit={() =>
        run(save && (() => save({ ...(initial.id ? { id: initial.id } : {}), name, phone, services, vat_number: vat, ...(vat.trim() ? { vat_since: vatSince } : {}), iban, address, city, cr_number: cr, notes, is_active: active })), { onFieldErrors: setErrors, onSuccess: onClose })
      }
    >
      <Field id="sb-name" label={t("name")} error={fieldText(errors.name)}>
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus={!focusPhone} />
      </Field>
      {/* his contact for WhatsApp: required for a new one; an older one without it may stay so (piece 4a).
          Said while typing and when the dialog opens: no number, or one WhatsApp can't reach (Sara) */}
      <Field
        id="sb-phone"
        label={t("phone")}
        hint={ph.quiet ? undefined : t("phoneHint")}
        error={errors.phone === "required" ? t("required") : errors.phone ? t("phoneInvalid") : undefined}
      >
        <Input value={phone} onChange={(e) => ph.setPhone(e.target.value)} inputMode="tel" dir="ltr" className="font-latin rtl:text-right" placeholder="05xxxxxxxx" autoFocus={focusPhone} data-testid="sub-phone-input" />
      </Field>
      <SubPhoneNotes check={ph} base={base} shown={!errors.phone} />
      <div className="flex flex-wrap gap-2">
        {(["gypsum", "interior", "exterior"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={services.includes(s)}
            onClick={() => setServices(services.includes(s) ? services.filter((x) => x !== s) : [...services, s])}
            className={cn("h-11 rounded-full px-4 text-[14px] ring-1", services.includes(s) ? "bg-primary text-primary-foreground ring-primary" : "bg-surface ring-border")}
          >
            {tp(`kind_${s}`)}
          </button>
        ))}
      </div>
      {/* his VAT number and, right after it, his registration's effective day (required with it — Sara) */}
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id="sb-vat" label={t("vat")} optional={t("optional")} error={errors.vat_number ? t("vatInvalid") : undefined}>
          <Input value={vat} onChange={(e) => setVat(e.target.value)} inputMode="numeric" dir="ltr" className="font-latin rtl:text-right" />
        </Field>
        {vat.trim() && (
          <Field
            id="sb-vat-since"
            label={t("vatSince")}
            hint={initial.vat_since_estimated && vatSince === (initial.vat_since ?? "") ? t("vatSinceEstimated") : t("vatSinceHint")}
            error={!vatSince && sinceTouched ? t("required") : vatSince > todayDay() ? t("vatSinceFuture") : fieldText(errors.vat_since)}
          >
            <Input type="date" value={vatSince} max={todayDay()} onChange={(e) => setVatSince(e.target.value)} onBlur={() => setSinceTouched(true)} data-testid="sub-vat-since" />
          </Field>
        )}
      </div>
      {/* his address: the buyer on our tax invoice when a repair cost is taken off him (piece 4هـ-3) */}
      <div className="field-row grid gap-4 sm:grid-cols-[2fr_1fr]">
        <Field id="sb-address" label={t("address")} optional={vat.trim() ? undefined : t("optional")} hint={vat.trim() ? t("addressHint") : undefined} error={errors.address ? t("addressShort") : undefined}>
          <Input value={address} maxLength={300} onChange={(e) => setAddress(e.target.value)} data-testid="sub-address" />
        </Field>
        <Field id="sb-city" label={t("city")} optional={t("optional")}>
          <Input value={city} maxLength={80} onChange={(e) => setCity(e.target.value)} data-testid="sub-city" />
        </Field>
      </div>
      <Field id="sb-cr" label={t("crNumber")} optional={t("optional")} error={errors.cr_number ? t("crInvalid") : undefined}>
        <Input value={cr} inputMode="numeric" dir="ltr" maxLength={14} onChange={(e) => setCr(e.target.value)} data-testid="sub-cr" />
      </Field>
      <Field id="sb-iban" label={t("iban")} optional={t("optional")} error={errors.iban ? t("ibanInvalid") : undefined}>
        <Input value={iban} onChange={(e) => setIban(e.target.value)} dir="ltr" className="font-latin rtl:text-right" placeholder="SA…" />
      </Field>
      <Field id="sb-notes" label={t("notes")} optional={t("optional")}>
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </Field>
      <label className="flex items-center justify-between gap-3 text-[14px]">
        <span>{t("active")}</span>
        <Switch checked={active} onCheckedChange={setActive} aria-label={t("active")} />
      </label>
    </FormDialog>
  );
}

function AgreementDialog({
  subId,
  projects,
  initial,
  rate: known,
  onClose,
  save,
  reviewDoc,
  vatRate,
}: {
  subId: string;
  /** his VAT % today: set only when he is registered (null: no VAT on his work) */
  vatRate?: number | null;
  projects: SubcontractorsData["projects"];
  /** the review's document (null: no permission to open it) */
  reviewDoc?: string | null;
  /** editing an existing agreement */
  initial?: SubAgreementView;
  /** his saved price (pricing «العمالة والمصاريف») pre-fills a new agreement */
  rate?: { basis: "external_per_unit" | "external_lump"; rate: number };
  onClose: () => void;
  save?: Act;
}) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const { run, pending, fieldText } = useActionRunner();
  const firstProject = initial ? projects.find((p) => p.id === initial.contract_id) : projects[0];
  const [contract, setContract] = React.useState(initial?.contract_id ?? projects[0]?.id ?? "");
  const [scope, setScope] = React.useState(initial?.scope ?? (firstProject ? t("scopeDefault", { number: ltr(firstProject.number) }) : ""));
  const [basis, setBasis] = React.useState<"per_m2" | "lump">(initial?.basis ?? (known?.basis === "external_lump" ? "lump" : "per_m2"));
  const [rate, setRate] = React.useState(initial ? String(initial.rate) : known ? String(known.rate) : "");
  const [qty, setQty] = React.useState(initial?.quantity_m2 != null ? String(initial.quantity_m2) : firstProject?.area != null ? String(firstProject.area) : "");
  const [schedule, setSchedule] = React.useState<"weekly" | "progress">(initial?.schedule === "weekly" ? "weekly" : "progress");
  const [active, setActive] = React.useState(initial ? initial.status === "active" : true);
  const [auto, setAuto] = React.useState(initial ? initial.auto_progress : true);
  // nothing chosen for him while the database's question is open, nor for a new lump sum (Sara):
  // per m² is before VAT (Saleh), a lump sum is as his quote says
  const [inclusive, setInclusive] = React.useState<boolean | null>(
    initial ? (initial.vat_review ? null : (initial.vat?.inclusive ?? false)) : (known?.basis === "external_lump" ? null : false),
  );
  // fixed once he was paid on it (the database refuses: «vat basis locked») unless the question is still open;
  // a stages agreement is priced with VAT
  const vatLocked = !!initial && (initial.schedule === "stages" || (initial.payments.length > 0 && !initial.vat_review));
  const showVat = vatRate != null && vatRate > 0;
  // a new agreement needs the answer; an existing one may be saved and keep its question open (Sara ج6)
  const needsVat = showVat && !vatLocked && inclusive === null && !initial;
  const [supplies, setSupplies] = React.useState<"us" | "sub">(initial?.supplies ?? "us");
  const [starts, setStarts] = React.useState(initial?.starts_on ?? "");
  const [ends, setEnds] = React.useState(initial?.ends_on ?? "");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const pickProject = (id: string) => {
    setContract(id);
    const p = projects.find((x) => x.id === id);
    if (!initial && p) {
      setScope(t("scopeDefault", { number: ltr(p.number) }));
      if (p.area != null) setQty(String(p.area));
    }
  };
  const price = basis === "lump" ? num(rate) : num(rate) * num(qty);
  // the agreement's VAT now: his own registration day, the basis chosen (open = as recorded until answered)
  // a new agreement not answered yet carries no VAT figure: the dialog is still asking (Sara, round 3)
  const vatNow = initial?.vat ? { ...initial.vat, inclusive: inclusive ?? initial.vat.inclusive } : showVat && inclusive !== null ? { rate: vatRate!, inclusive, since: "0000-01-01" } : undefined;
  // one value with his card's and the card's answers (Sara ح3 / ج1): each recorded line on its own day
  const draft = { basis, rate: num(rate), quantity_m2: basis === "per_m2" ? num(qty) : null, vat: initial?.vat ?? vatNow, work: initial?.work ?? [] };
  const under = vatNow ? splitUnder(draft, vatNow.inclusive) : null;
  const total = under ? under.total : agreementTotal(draft, draft.work);
  // the split shown = the agreement's own: work before his registration keeps zero VAT (Abdulaziz's match)
  const split = showVat && inclusive !== null && under ? { net: Math.round((under.total - under.vat) * 100) / 100, vat: under.vat, whole: splitLine(price, { rate: vatRate!, inclusive, since: "0000-01-01" }, "9999-12-31").vat } : null;
  const submit = () =>
        run(
          save &&
            (() =>
              save({
                ...(initial ? { id: initial.id } : {}),
                subcontractor_id: subId,
                contract_id: contract,
                scope,
                basis,
                rate: num(rate),
                quantity_m2: basis === "per_m2" ? num(qty) : null,
                schedule,
                status: active ? "active" : "closed",
                auto_progress: schedule === "progress" ? auto : false,
                ...(showVat && !vatLocked && inclusive !== null ? { price_includes_vat: inclusive, ...(initial?.vat_review ? { vat_review: false as const } : {}) } : {}),
                // piece 5ب (Sara م7): the terms he signs, editable here too
                ...(initial && initial.schedule !== "stages" ? { supplies, ...(starts ? { starts_on: starts } : {}), ...(ends ? { ends_on: ends } : {}) } : {}),
              })),
          {
          onFieldErrors: setErrors,
          onSuccess: onClose,
        });
  const review = initial?.status === "active" ? initial.review : null;
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={initial ? t("editAgreement") : t("newAgreement")}
      pending={pending}
      submitDisabled={needsVat}
      onSubmit={submit}
    >
      {/* what is reviewed, and how to close the review when nothing changes (Sara, Dec 2026) */}
      {review && (
        <div className="grid gap-2 rounded-2xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="agreement-review-dialog">
          <p>{t(review.startsWith("MS-") ? "reviewDialogSheet" : "reviewDialogAddendum", { number: ltr(review) })}</p>
          <div className="flex flex-wrap items-center gap-2">
            {reviewDoc && (
              <Link href={reviewDoc} target="_blank" className="inline-flex min-h-11 items-center font-semibold underline">
                {t(review.startsWith("MS-") ? "reviewOpenSheet" : "reviewOpenAddendum")}
              </Link>
            )}
            <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={submit} data-testid="agreement-review-keep">
              {t("reviewKeep")}
            </Button>
          </div>
        </div>
      )}
      {initial && signState(initial.versions ?? []).pending && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="agreement-edit-withdraws">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("signEditWithdraws")}
        </p>
      )}
      {initial && signState(initial.versions ?? []).signed && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="agreement-edit-signed">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("signEditWarn")}
        </p>
      )}
      <Field id="ag-p" label={t("project")}>
        <NativeSelect value={contract} onChange={(e) => pickProject(e.target.value)} disabled={!!initial}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {ltr(p.number)} · {p.client}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="ag-s" label={t("scope")} error={fieldText(errors.scope)}>
        <Input value={scope} onChange={(e) => setScope(e.target.value)} placeholder={t("scopeHint")} />
      </Field>
      <Segmented
        name={t("basis")}
        value={basis}
        onChange={(v) => {
          setBasis(v);
          // a new lump sum is as his quote says: asked again, never kept from per m² (Sara ج3)
          if (!initial) setInclusive(v === "lump" ? null : false);
        }}
        options={[{ value: "per_m2", label: t("basis_per_m2") }, { value: "lump", label: t("basis_lump") }]} />
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id="ag-r" label={basis === "lump" ? t("lumpAmount") : t("rate")}>
          <NumberInput value={rate} onChange={(e) => setRate(e.target.value)} />
        </Field>
        {basis === "per_m2" && (
          <Field id="ag-q" label={t("area")} error={errors.quantity_m2 ? t("required") : undefined}>
            <NumberInput value={qty} onChange={(e) => setQty(e.target.value)} suffix="m²" />
          </Field>
        )}
      </div>
      {showVat && (
        <div className="grid gap-1.5" data-testid="agreement-vat">
          <p className="text-[14px] font-semibold">{t("vatBasis")}</p>
          {vatLocked ? (
            // fixed: said as a fact, never two buttons that don't answer (Sara ت4)
            <p className="text-[13px]" data-testid="agreement-vat-locked">
              {t(initial?.vat?.inclusive ? "vatLockedIn" : "vatLockedEx")} · <span className="text-muted-foreground">{t(initial?.schedule === "stages" ? "vatLockedStages" : "vatBasisLocked")}</span>
            </p>
          ) : (
            <>
              <Segmented
                name={t("vatBasis")}
                value={(inclusive === null ? "" : inclusive ? "in" : "ex") as "ex"}
                onChange={(v) => setInclusive(v === "in")}
                options={[{ value: "ex", label: t("vatExclusive") }, { value: "in", label: t("vatInclusive") }]}
              />
              {split && price > 0 ? (
                <p className="text-[12px]" data-testid="agreement-vat-split">
                  {t(
                    inclusive ? (Math.abs(split.vat - split.whole) > 0.005 ? "vatSplitInPart" : "vatSplitIn") : Math.abs(split.vat - split.whole) > 0.005 ? "vatSplitExPart" : "vatSplitEx",
                    inclusive ? { price: fmt.money(total), net: fmt.money(split.net), vat: fmt.money(split.vat) } : { price: fmt.money(price), vat: fmt.money(split.vat), total: fmt.money(total) },
                  )}
                </p>
              ) : inclusive === null ? (
                <p className="text-[12px] text-warning" data-testid="agreement-vat-pick">{t("vatPick")}</p>
              ) : null}
            </>
          )}
        </div>
      )}
      <Segmented name={t("schedule")} value={schedule} onChange={setSchedule} options={[{ value: "weekly", label: t("sched_weekly") }, { value: "progress", label: t("sched_progress") }]} />
      {schedule === "progress" && (
        <label className="flex items-center justify-between gap-3 text-[14px]">
          <span>
            {t("autoProgress")}
            <span className="block text-[12px] text-muted-foreground">{t("autoProgressHint")}</span>
          </span>
          <Switch checked={auto} onCheckedChange={setAuto} aria-label={t("autoProgress")} />
        </label>
      )}
      {initial && initial.schedule !== "stages" && (
        <>
          <div className="grid gap-1.5">
            <p className="text-[13px] font-semibold">{t("signSupplies")}</p>
            <Segmented name={t("signSupplies")} value={supplies} onChange={setSupplies} options={[{ value: "us", label: t("signSupplies_us") }, { value: "sub", label: t("signSupplies_sub") }]} />
          </div>
          <div className="field-row grid gap-3 sm:grid-cols-2">
            <Field id="ag-starts" label={t("signStarts")}>
              <Input type="date" value={starts} onChange={(e) => setStarts(e.target.value)} data-testid="agreement-edit-starts" />
            </Field>
            <Field id="ag-ends" label={t("signEnds")} error={errors.ends_on ? fieldText(errors.ends_on) : undefined}>
              <Input type="date" value={ends} min={starts || undefined} onChange={(e) => setEnds(e.target.value)} data-testid="agreement-edit-ends" />
            </Field>
          </div>
        </>
      )}
      {initial && (
        <label className="flex items-center justify-between gap-3 text-[14px]">
          <span>{t("agreementActive")}</span>
          <Switch checked={active} onCheckedChange={setActive} aria-label={t("agreementActive")} />
        </label>
      )}
      <p className="text-[13px]">
        {t("agreed")}: <span className="font-latin font-bold tabular-nums">{fmt.money(total)}</span> · {t("noRetention")}
      </p>

    </FormDialog>
  );
}

function WorkDialog({ agreement: g, today, onClose, save }: { agreement: SubAgreementView; today: string; onClose: () => void; save?: Act }) {
  const t = useTranslations("subs");
  const te = useTranslations("errors");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [date, setDate] = React.useState(today);
  const [val, setVal] = React.useState("");
  const [note, setNote] = React.useState("");
  const amount = workAmount(g, g.basis === "per_m2" ? { quantity_m2: num(val) } : { percent: num(val) }, date || today);
  const workDay = date || today;
  const parts = splitLine(g.basis === "per_m2" ? num(val) * g.rate : (g.rate * num(val)) / 100, g.vat, workDay);
  const beforeReg = !!g.vat?.since && g.vat.since > workDay;
  // the database refuses more than what is left on the agreement (0.01 tolerance)
  const left = workRemaining(g, g.work);
  const over = num(val) > left + 0.01;
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("addWork")}
      pending={pending}
      onSubmit={() =>
        run(save && (() => save({ agreement_id: g.id, work_date: date, quantity_m2: g.basis === "per_m2" ? num(val) : null, percent: g.basis === "lump" ? num(val) : null, note: note || null })), { onSuccess: onClose })
      }
    >
      <Field id="wk-d" label={t("date")} error={date > today ? te("futureDate") : undefined}>
        <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field
        id="wk-v"
        label={g.basis === "per_m2" ? t("areaDone") : t("percentDone")}
        hint={g.basis === "per_m2" ? t("leftArea", { n: fmt.number(left, 2) }) : t("leftPct", { n: fmt.number(left, 2) })}
        error={over ? t("overLeft") : undefined}
      >
        <NumberInput value={val} onChange={(e) => setVal(e.target.value)} suffix={g.basis === "per_m2" ? "m²" : "%"} />
      </Field>
      <p className="text-[13px]">
        {t("earnsNow")}: <span className="font-latin font-bold tabular-nums">{fmt.money(amount)}</span>
        {parts.vat > 0 && <span className="text-muted-foreground" data-testid="work-vat-split"> {t("workSplit", { net: fmt.money(parts.net), vat: fmt.money(parts.vat) })}</span>}
        {beforeReg && <span className="block text-[12px] text-muted-foreground" data-testid="work-before-reg">{t("workBeforeReg")}</span>}
      </p>
      <Field id="wk-n" label={t("notes")} optional={t("optional")}>
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/**
 * «إرفاق فاتورته» (Saleh, Dec 2026): the photo / PDF of his tax invoice beside its number on the voucher —
 * attached any time (no figure changes, so Qoyod doesn't hold it), changed or removed from the voucher's «⋯».
 */
function InvoiceFile({ pay, save, open: openAt, onClose }: { pay: SubAgreementView["payments"][number]; save: (fd: FormData) => Promise<ActionResult>; /** opened from the voucher's menu (no button of its own) */ open?: boolean; onClose?: () => void }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const [own, setOwn] = React.useState(false);
  const controlled = openAt !== undefined;
  const open = controlled ? openAt : own;
  const close = () => (controlled ? onClose?.() : setOwn(false));
  const [file, setFile] = React.useState<File | null>(null);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const { run, pending } = useActionRunner();
  const send = async (f: File | null) => {
    const fd = new FormData();
    fd.set("id", pay.id);
    if (f) {
      const body = await proofBody(f);
      if (!(body instanceof Blob)) return body;
      fd.set("file", body);
    }
    return save(fd);
  };
  return (
    <>
      {!controlled && (
        <button type="button" className="inline-flex items-center gap-0.5 text-[13px] font-semibold text-foreground underline underline-offset-2 pointer-coarse:min-h-11" onClick={() => setOwn(true)} data-testid="attach-invoice-file">
          <Paperclip className="size-3" aria-hidden /> {t("invoiceFilePick")}
        </button>
      )}
      {open && (
        <FormDialog
          open
          onOpenChange={(v) => { if (!v) { close(); setFile(null); setConfirmRemove(false); } }}
          title={t("invoiceFileTitle")}
          description={<>{ltr(pay.number)} · {fmt.money(pay.amount)}{pay.invoice_number ? <> · <span className="whitespace-nowrap">{t("payInvoice", { number: ltr(pay.invoice_number) })}</span></> : null}</>}
          pending={pending}
          submitDisabled={!file}
          onSubmit={() => run(() => send(file), { onSuccess: () => { close(); setFile(null); } })}
        >
          {/* what is attached now, before it is replaced or removed (Sara) */}
          {pay.invoice_file && (
            <p className="text-[13px]" data-testid="invoice-file-current">
              {t("invoiceFileCurrent")}{" "}
              <a href={`/api/sub-payments/${pay.id}/invoice`} target="_blank" rel="noreferrer" className="font-semibold text-foreground underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{t("invoiceFileView")}</a>
            </p>
          )}
          <ProofPicker id={`inv-file-${pay.id}`} required file={file} onChange={setFile} label={t("invoiceFileLabel")} button={pay.invoice_file ? t("invoiceFileReplace") : t("invoiceFileChoose")} hint={t("invoiceFileHint")} />
          {pay.invoice_file && (
            <button type="button" className="justify-self-start text-[13px] font-semibold text-danger underline underline-offset-2 disabled:opacity-50 pointer-coarse:min-h-11" disabled={pending}
              onClick={() => (confirmRemove ? run(() => send(null), { onSuccess: close }) : setConfirmRemove(true))} data-testid="remove-invoice-file">
              {confirmRemove ? t("invoiceFileRemoveSure") : t("invoiceFileRemove")}
            </button>
          )}
        </FormDialog>
      )}
    </>
  );
}

/** «إضافة رقم فاتورته»: his invoice usually comes after the transfer — corrected until the voucher reaches Qoyod (Sara). */
function AddInvoice({ pay, others, save, saveFile, open: openAt, onClose, cap, review, label }: { /** his invoice's file, attached with its number (Sara: the paper is in hand when the number is typed) */ saveFile?: (fd: FormData) => Promise<ActionResult>; /** an offset (4هـ-3) has no voucher number: named by `label` */ label?: string; pay: SubAgreementView["payments"][number]; others: SubAgreementView["payments"]; save: (i: { id: string; number: string | null; vat?: number | null; date?: string | null }) => Promise<ActionResult>; /** opened from the voucher's menu (no button of its own) */ open?: boolean; onClose?: () => void; /** the most VAT his invoice may carry on it (`invoiceVatMax`) */ cap: number; /** opened from «راجع فاتورته»: his invoice against its work's VAT now (Sara) */ review?: boolean }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const [own, setOwn] = React.useState(false);
  const controlled = openAt !== undefined;
  const open = controlled ? openAt : own;
  const setOpen = (v: boolean) => (controlled ? !v && onClose?.() : setOwn(v));
  const [value, setValue] = React.useState(pay.invoice_number ?? "");
  // his invoice's own date (Saleh, Dec 2026): the Qoyod bill is dated by it — the payment day until typed
  const [invDate, setInvDate] = React.useState(pay.invoice_date ?? pay.paid_on);
  const dateChanged = invDate !== (pay.invoice_date ?? pay.paid_on);
  const dateFuture = !!invDate && invDate > today();
  // the VAT printed on his invoice (Saleh, «أ»): filled with what the voucher carries, corrected here
  // what our recount gives (the estimate to match against his invoice)
  const estimate = pay.invoice_vat_now ?? pay.vat ?? 0;
  const [vat, setVat] = React.useState((pay.invoice_vat ?? Math.min(estimate, cap)).toFixed(2));
  const vatChanged = Math.abs(num(vat) - (pay.invoice_vat ?? pay.vat ?? 0)) >= 0.005;
  const vatEmpty = vat.trim() === "";
  const vatOver = !vatEmpty && num(vat) > cap + 0.005;
  const te = useTranslations("errors");
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const [file, setFile] = React.useState<File | null>(null);
  const { run, pending } = useActionRunner();
  const shown = invoiceText(value);
  const numberChanged = !(shown === (pay.invoice_number ?? "") && !vatChanged && !dateChanged && !pay.invoice_review);
  // the number first, then its file (a file alone on an unchanged number goes by itself)
  const saveAll = async () => {
    if (numberChanged) {
      const r = await settle(() => save({ id: pay.id, number: shown, vat: num(vat), date: invDate }));
      if (!r.ok || !file || !saveFile) return r;
    }
    if (!file || !saveFile) return { ok: true } as ActionResult;
    const body = await proofBody(file);
    if (!(body instanceof Blob)) return body;
    const fd = new FormData();
    fd.set("id", pay.id);
    fd.set("file", body);
    const a = await settle(() => saveFile(fd));
    return a.ok || !numberChanged ? a : ({ ok: false, error: "subInvoiceFileNotAttached" } as ActionResult);
  };
  const twin = invoiceTwin(others, value, pay.id);
  return (
    <>
      {!controlled && (
        <button type="button" className="inline-flex items-center text-[13px] font-semibold text-foreground underline underline-offset-2 pointer-coarse:min-h-11" onClick={() => setOpen(true)} data-testid="add-invoice">
          {review ? t("invoiceReviewOpen") : t("addInvoice")}
        </button>
      )}
      {open && (
        <FormDialog
          open
          onOpenChange={(v) => !v && setOpen(false)}
          title={review ? t("invoiceReviewTitle") : pay.invoice_number ? t("editInvoice") : t("invoiceDialog")}
          description={review
            ? <>
                {label ?? ltr(pay.number)} · {fmt.money(pay.amount)}
                <span className="mt-2 grid gap-0.5 text-[15px] font-semibold text-foreground" data-testid="invoice-compare">
                  <span>{t("invoiceCompareInvoice", { vat: fmt.money(pay.invoice_vat ?? 0) })}</span>
                  <span>{t("invoiceCompareNow", { vat: fmt.money(estimate) })}</span>
                </span>
                <span className="mt-1 block" data-testid="invoice-diff">
                  {Math.abs((pay.invoice_vat ?? 0) - estimate) < 0.005
                    ? t("invoiceSame")
                    : t((pay.invoice_vat ?? 0) > estimate ? "invoiceDiffCredit" : "invoiceDiffDebit", { diff: fmt.money(Math.abs((pay.invoice_vat ?? 0) - estimate)) })}
                </span>
              </>
            : <>{label ?? ltr(pay.number)} · {fmt.money(pay.amount)}{pay.invoice_number ? <><br />{t(pay.method === "offset" ? "addInvoiceNoteOffset" : "addInvoiceNote")}</> : null}</>}
          submitLabel={review && !vatChanged && !dateChanged && shown === (pay.invoice_number ?? "") ? t("invoiceKeep") : undefined}
          noAutoFocus={review}
          pending={pending}
          // saving it again as it is clears «راجع فاتورته» (the accountant looked at it)
          submitDisabled={!shown || vatEmpty || vatOver || !invDate || dateFuture || !(num(vat) >= 0) || (!numberChanged && !file)}
          onSubmit={() => run(saveAll, { onSuccess: () => setOpen(false) })}
        >
          <Field id={`inv-${pay.id}`} label={t(pay.method === "offset" ? "invoiceNumberOffset" : "invoiceNumber")} hint={shown && shown !== value.trim() ? t("invoiceSaved", { number: ltr(shown) }) : undefined}>
            <Input value={value} maxLength={40} dir="ltr" onChange={(e) => setValue(e.target.value)} data-testid="add-invoice-input" />
          </Field>
          <Field id={`inv-vat-${pay.id}`} label={t("invoiceVat")} hint={t("invoiceVatHint", { vat: fmt.money(Math.min(estimate, cap)) })}
            error={vatEmpty ? t("invoiceVatEmpty", { vat: fmt.money(Math.min(estimate, cap)) }) : vatOver ? (cap > 0 ? te("subInvoiceVatMax", { max: fmt.money(cap) }) : te("subInvoiceVatNone")) : undefined}>
            <NumberInput value={vat} onChange={(e) => setVat(e.target.value)} data-testid="add-invoice-vat" />
          </Field>
          <Field id={`inv-date-${pay.id}`} label={t("invoiceDate")} error={dateFuture ? te("subInvoiceDate") : undefined}>
            <Input type="date" value={invDate} max={today()} onChange={(e) => setInvDate(e.target.value)} data-testid="add-invoice-date" />
          </Field>
          {saveFile && !review && pay.method !== "offset" && shown && !pay.invoice_file && (
            <ProofPicker id={`inv-f-${pay.id}`} file={file} onChange={setFile} label={t("invoiceFileLabel")} button={t("invoiceFileChoose")} hint={t("invoiceFileHint")} />
          )}
          {/* written on the wrong voucher: removed the same way it is corrected (Sara, round 3) */}
          {pay.invoice_number && (
            // asked once more before it goes (Sara, round 4: a slip on a phone)
            <Button type="button" variant={confirmRemove ? "danger" : "secondary"} size="sm" className="justify-self-start" disabled={pending}
              onClick={() => (confirmRemove ? run(() => save({ id: pay.id, number: null }), { onSuccess: () => setOpen(false) }) : setConfirmRemove(true))} data-testid="remove-invoice">
              {confirmRemove ? t("removeInvoiceSure", { number: ltr(pay.invoice_number) }) : t("removeInvoice")}
            </Button>
          )}
          {/* the same invoice on a voucher and an offset is expected (his invoice covers the work both settle): said, never warned (4هـ-3) */}
          {twin && (twin.method === "offset" || pay.method === "offset") ? (
            <p className="rounded-2xl bg-muted px-4 py-2 text-[13px] text-muted-foreground" data-testid="invoice-twin-offset">
              {twin.method === "offset" ? t("invoiceAlsoOffset") : t("invoiceAlsoVoucher", { voucher: ltr(twin.number) })}
            </p>
          ) : twin && (
            <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="invoice-twin">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("invoiceTwice", { voucher: ltr(twin.number) })}
            </p>
          )}
        </FormDialog>
      )}
    </>
  );
}

function PayDialog({ agreement: g, who, balanceDays, allPayments, overallDue, pendingTaken = 0, decider = false, onClose, save, saveProof, saveInvoiceFile }: { /** the file of his invoice, attached right after the voucher is saved (Saleh, Dec 2026) */ saveInvoiceFile?: (fd: FormData) => Promise<ActionResult>; agreement: SubAgreementView; who: string; /** what we owe him over all his agreements: a deduction on another one lowers it (bug-hunter) */ overallDue?: number; /** repair deductions of his waiting for approval (Sara) */ pendingTaken?: number; decider?: boolean; balanceDays?: SubcontractorsData["balanceDays"]; /** his vouchers on every agreement (the same invoice number twice is said) */ allPayments?: SubAgreementView["payments"]; onClose: () => void; save?: Act; saveProof?: (fd: FormData) => Promise<ActionResult> }) {
  const t = useTranslations("subs");
  const te = useTranslations("errors");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const sum0 = subSummary(g, g.work.reduce((a, w) => a + w.amount, 0), paidOf([g]), takenOf([g]));
  const sum = { ...sum0, due: payDue(sum0.due, overallDue) };
  // paying on an agreement he hasn't signed: warned, never blocked (piece 5ب)
  const unsignedWarn = payWarning(g, g.versions ?? []);
  // what is left to pay here once his deductions waiting for approval are approved: those on this agreement,
  // within his whole due less all of them (Munira, round 3: one on another agreement doesn't lower this one alone)
  const after = payableAfterPending(sum0.due, overallDue, pendingTakenOf([g]), pendingTaken);
  // today when the dialog opens (a page left open overnight never keeps yesterday's limit)
  const [todayNow] = React.useState(today);
  const [date, setDate] = React.useState(todayNow);
  const [amount, setAmount] = React.useState(String(sum.due || ""));
  const [method, setMethod] = React.useState<"transfer" | "cash" | "cheque">("transfer");
  const [ref, setRef] = React.useState("");
  const [invoice, setInvoice] = React.useState("");
  // the VAT printed on his invoice (Saleh, «أ»): null follows the estimate until typed
  const [invVat, setInvVat] = React.useState<string | null>(null);
  // his invoice's own date (Saleh, Dec 2026): the payment day until typed
  const [invDate, setInvDate] = React.useState<string | null>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [invFile, setInvFile] = React.useState<File | null>(null);
  // one key per dialog: sending again after a lost answer is recognised as the same payment
  const [key] = React.useState(() => crypto.randomUUID());
  const over = num(amount) > sum.due + 0.005;
  // a voucher of the same amount on the same day: said, never refused (two real payments happen)
  // cash leaves the box, the rest the bank: a day before that balance's own day isn't counted in it
  // before a box balance is entered, cash counts from the bank balance's day (the home page's cash card)
  const boxDay = method === "cash" ? balanceDays?.box ?? null : null;
  const balanceDay = boxDay ?? balanceDays?.bank;
  // the typed balance is the END of its day: a payment on that day is already in it
  const beforeBalance = !!balanceDay && !!date && date <= balanceDay;
  const refKey = ref.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
  const twinRef = refKey ? g.payments.find((p) => (p.reference ?? "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase() === refKey) : undefined;
  const twin = twinRef ? undefined : g.payments.find((p) => p.paid_on === date && Math.abs(p.amount - num(amount)) < 0.005);
  const future = !!date && date > todayNow;
  // the proof goes with a transfer only (the picker is hidden for cash / cheque and its file isn't sent)
  const withProof = method === "transfer" && !!file;
  // his tax invoice number: asked only while he is registered for VAT on the voucher's day (piece 2b)
  const registered = !!g.vat?.since && !!date && date >= g.vat.since;
  // a registered subcontractor, the voucher dated before his registration: said, the field hidden (Sara, round 3)
  const beforeReg = !!g.vat?.since && !!date && date < g.vat.since;
  // asked only when this payment carries VAT (Sara, round 4: «no VAT» then «its VAT can't be recovered without it»)
  const askInvoice = registered && num(amount) > 0 && voucherVat(g, num(amount), date) > 0;
  const invoiceNumber = askInvoice ? invoice.trim() || null : null;
  // what the database will put in it (an estimate: the card's figures)
  const vatNow = registered ? voucherVat(g, num(amount), date) : 0;
  const invoiceDup = askInvoice ? invoiceTwin(allPayments ?? g.payments, invoice) : undefined;
  const invoiceVat = invoiceNumber ? (invVat === null ? vatNow : num(invVat)) : null;
  const vatCap = invoiceVatMax(g.vat, date, num(amount), vatNow);
  const invoiceVatEmpty = !!invoiceNumber && invVat !== null && invVat.trim() === "";
  const invoiceVatOver = invoiceVat != null && !invoiceVatEmpty && invoiceVat > vatCap + 0.005;
  const invoiceDate = invoiceNumber ? (invDate ?? date) : null;
  const invoiceDateFuture = !!invoiceDate && invoiceDate > todayNow;
  const send = async () => {
    if (!withProof) return save!({ key, agreement_id: g.id, paid_on: date, amount: num(amount), method, reference: ref || null, note: null, invoice_number: invoiceNumber, invoice_vat: invoiceVat, invoice_date: invoiceDate });
    const body = await proofBody(file!);
    if (!(body instanceof Blob)) return body;
    const fd = new FormData();
    fd.set("key", key);
    fd.set("agreement_id", g.id);
    fd.set("paid_on", date);
    fd.set("amount", String(num(amount)));
    fd.set("reference", ref);
    if (invoiceNumber) fd.set("invoice_number", invoiceNumber);
    if (invoiceNumber && invoiceVat != null) fd.set("invoice_vat", String(invoiceVat));
    if (invoiceDate) fd.set("invoice_date", invoiceDate);
    fd.set("file", body);
    return saveProof!(fd);
  };
  // his invoice's file goes right after the voucher, found by this dialog's key; a file too large is said
  // before anything is saved, and a failed attach is said (saving again finds the voucher and attaches)
  const sendAll = async () => {
    const attach = invoiceNumber && invFile && saveInvoiceFile ? await proofBody(invFile) : null;
    if (attach && !(attach instanceof Blob)) return attach;
    const r = await send();
    if (!r.ok || !(attach instanceof Blob)) return r;
    const fd = new FormData();
    fd.set("key", key);
    fd.set("file", attach);
    const a = await settle(() => saveInvoiceFile!(fd));
    return a.ok ? a : ({ ok: false, error: "subInvoiceFileNotAttached" } as ActionResult);
  };
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("addPayment")}
      description={<>{who}<br />{sum.ahead > 0.005 || sum.owesUs > 0.005
          ? [sum.ahead > 0.005 && t("listAhead", { amount: fmt.money(sum.ahead) }), sum.owesUs > 0.005 && t("listOwesUs", { amount: fmt.money(sum.owesUs) })].filter(Boolean).join(" · ")
          : t("dueNow", { amount: fmt.money(sum.due) })}</>}
      pending={pending}
      submitDisabled={!date || future || !(num(amount) > 0) || invoiceVatOver || invoiceVatEmpty || (!!invoiceNumber && !invoiceDate) || invoiceDateFuture}
      onSubmit={() => run((withProof ? saveProof : save) && sendAll, { onSuccess: onClose })}
    >
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id="py-d" label={t("date")} error={future ? te("futureDate") : undefined}>
          <Input type="date" value={date} max={todayNow} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field id="py-a" label={t("amount")} hint={num(amount) > 0 ? (registered ? (invoiceVat != null && invVat !== null && !invoiceVatEmpty ? t("payVatInvoice", { vat: fmt.money(invoiceVat) }) : vatNow > 0 ? t("payVatEstimate", { vat: fmt.money(vatNow) }) : t("payVatZero")) : beforeReg ? t("payVatBeforeReg") : undefined) : undefined}>
          <NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="pay-amount" />
        </Field>
      </div>
      {/* a deduction waiting for approval: paid in full now, approved after = money he owes us back (Sara, 4هـ-2) — warn, don't block */}
      {pendingTaken > 0.005 && sum.due > 0.005 && Math.abs(after - sum.due) > 0.005 && (
        <div className="grid gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="pay-pending-bc">
          <p className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            {after < -0.005
              ? // «he would owe us» only when his whole account goes below zero; else nothing is left on this one (Munira)
                overallDue != null && overallDue - pendingTaken > -0.005
                ? t(decider ? "payPendingBcNoneYou" : "payPendingBcNone", { amount: fmt.money(pendingTaken) })
                : t(decider ? "payPendingBcOwesYou" : "payPendingBcOwes", { amount: fmt.money(pendingTaken), after: fmt.money(overallDue != null ? pendingTaken - overallDue : -after) })
              : t(decider ? "payPendingBcYou" : "payPendingBc", { amount: fmt.money(pendingTaken), after: fmt.money(Math.max(0, after)) })}
          </p>
          {after > 0.005 && Math.abs(num(amount) - after) > 0.005 && (
            <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => setAmount(after.toFixed(2))} data-testid="pay-pending-bc-use">
              {t("payPendingBcUse", { after: fmt.money(after) })}
            </Button>
          )}
        </div>
      )}
      {unsignedWarn && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="pay-unsigned">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />{" "}
          {unsignedWarn.kind === "unsigned"
            ? t("payUnsigned", { number: ltr(g.number ?? ""), date: fmt.date(unsignedWarn.sentAt) })
            : t("payUnsent", { number: ltr(g.number ?? "") })}
        </p>
      )}
      {(twin || twinRef) && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="pay-twin">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {twinRef ? t("payTwinRef", { number: ltr(twinRef.number) }) : t("payTwin", { number: ltr(twin!.number) })}
        </p>
      )}
      {over && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t(g.status === "closed" ? "payClosedOver" : "payAhead")}
        </p>
      )}
      {beforeBalance && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="pay-before-balance">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t(boxDay ? "payBeforeBox" : "payBeforeBank", { day: fmt.date(balanceDay!) })}
        </p>
      )}
      <Segmented name={t("method")} value={method} onChange={setMethod} options={(["transfer", "cash", "cheque"] as const).map((m) => ({ value: m, label: t(`method_${m}`) }))} />
      <Field id="py-r" label={t("transferRef")} optional={t("optional")}>
        <Input value={ref} onChange={(e) => setRef(e.target.value)} />
      </Field>
      {saveProof && method === "transfer" && <ProofPicker id="py-f" file={file} onChange={setFile} />}
      {/* his invoice after the payment's own fields (Sara) */}
      {askInvoice && (
        <Field id="py-inv" label={t("invoiceNumber")} optional={t("optional")} hint={invoice.trim() && invoiceText(invoice) !== invoice.trim() ? t("invoiceSaved", { number: ltr(invoiceText(invoice)) }) : t("invoiceNumberHint")}>
          <Input value={invoice} maxLength={40} dir="ltr" onChange={(e) => setInvoice(e.target.value)} data-testid="pay-invoice" />
        </Field>
      )}
      {invoiceNumber && (
        <div className="field-row grid gap-4 sm:grid-cols-2">
          <Field id="py-inv-vat" label={t("invoiceVat")} hint={t("invoiceVatHint", { vat: fmt.money(vatNow) })}
            error={invoiceVatEmpty ? t("invoiceVatEmpty", { vat: fmt.money(vatNow) }) : invoiceVatOver ? (vatCap > 0 ? te("subInvoiceVatMax", { max: fmt.money(vatCap) }) : te("subInvoiceVatNone")) : undefined}>
            <NumberInput value={invVat ?? vatNow.toFixed(2)} onChange={(e) => setInvVat(e.target.value)} data-testid="pay-invoice-vat" />
          </Field>
          <Field id="py-inv-date" label={t("invoiceDate")} error={invoiceDateFuture ? te("subInvoiceDate") : undefined}>
            <Input type="date" value={invoiceDate ?? ""} max={todayNow} onChange={(e) => setInvDate(e.target.value)} data-testid="pay-invoice-date" />
          </Field>
        </div>
      )}
      {invoiceNumber && saveInvoiceFile && <ProofPicker id="py-inv-file" file={invFile} onChange={setInvFile} label={t("invoiceFileLabel")} button={t("invoiceFilePick")} hint={t("invoiceFileHint")} />}
      {invoiceDup?.method === "offset" ? (
        <p className="rounded-2xl bg-muted px-4 py-2 text-[13px] text-muted-foreground" data-testid="invoice-twin-offset">{t("invoiceAlsoOffset")}</p>
      ) : invoiceDup && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="invoice-twin">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("invoiceTwice", { voucher: ltr(invoiceDup.number) })}
        </p>
      )}
    </FormDialog>
  );
}

// --- Petty cash ---------------------------------------------------------------------

export type PettyActions = {
  createAccount: Act;
  addEntry: Act;
  /** the owner cancels a custody voucher (cash sheet piece 3) */
  cancel?: (i: { id: string; reason: string }) => Promise<ActionResult>;
  upload: (fd: FormData) => Promise<ActionResult<{ path: string; draft: InvoiceDraft | null; flags: InvoiceFlag[]; aiError?: string }>>;
};

export function PettyCashView({ data, actions, base = "" }: { data: PettyCashData; actions?: PettyActions; /** "/dev/preview" in the preview */ base?: string }) {
  const t = useTranslations("petty");
  const { fmt } = useFormatter();
  const [newAccount, setNewAccount] = React.useState(false);
  const [entry, setEntry] = React.useState<{ account: string; kind: "topup" | "expense" | "return"; initialAmount?: number } | null>(null);
  const project = new Map(data.projects.map((p) => [p.id, p]));
  const [today0] = React.useState(today);
  const visible = data.accounts.filter((a) => data.canFinance || data.canManage || a.holder_id === data.userId);
  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      {data.canFinance && (
        <Button className="justify-self-start" variant="secondary" onClick={() => setNewAccount(true)}>
          <Plus /> {t("newAccount")}
        </Button>
      )}
      {visible.length === 0 ? (
        <EmptyState icon={<Wallet />} title={t("emptyTitle")} description={t("emptyBody")} />
      ) : (
        visible.map((a) => {
          const own = data.entries.filter((e) => e.account_id === a.id);
          // every project's entries, as the home page (finance.view); else the holder's own ledger
          const balance = custodyBalance(data, a.id);
          const mine = a.holder_id === data.userId;
          return (
            // «#acc-<id>»: the home page's custody list opens the person's own card (Sara)
            <section key={a.id} id={`acc-${a.id}`} className="grid scroll-mt-24 gap-3 rounded-3xl border border-border bg-surface p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[16px] font-bold">{a.name}</p>
                  <p className="text-[13px] text-muted-foreground">{t("holder", { name: a.holder })}</p>
                </div>
                <div className="text-end">
                  <p className="text-[12px] text-muted-foreground">{t("balance")}</p>
                  {/* owed to him: said in words, as on the home page (Sara) */}
                  <p className="font-latin text-[22px] font-extrabold tabular-nums">{balance < 0 ? t("owedTo", { amount: fmt.money(-balance) }) : fmt.money(balance)}</p>
                </div>
              </div>
              {balance < 0 && <p className="text-[12px] text-danger" data-testid="petty-negative">{t("negative")}</p>}
              <div className="flex flex-wrap gap-2">
                {/* the next step for a holder we owe: reimburse him, the amount ready (Sara) */}
                {balance < 0 && data.canFinance && a.is_active && (
                  <Button onClick={() => setEntry({ account: a.id, kind: "topup", initialAmount: Math.round(-balance * 100) / 100 })} data-testid="petty-refund">
                    <Wallet /> {t("refund", { amount: fmt.money(-balance) })}
                  </Button>
                )}
                {(mine || data.canManage) && a.is_active && (
                  <Button variant={balance < 0 && data.canFinance ? "secondary" : "primary"} onClick={() => setEntry({ account: a.id, kind: "expense" })}>
                    <Camera /> {t("addExpense")}
                  </Button>
                )}
                {data.canFinance && (
                  <>
                    <Button variant="secondary" onClick={() => setEntry({ account: a.id, kind: "topup" })}>
                      <Plus /> {t("topup")}
                    </Button>
                    <Button variant="ghost" onClick={() => setEntry({ account: a.id, kind: "return" })}>
                      {t("return")}
                    </Button>
                  </>
                )}
              </div>
              {own.length > 0 && (
                <ul className="grid gap-1.5 text-[13px]">
                  {own.slice(0, 15).map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-3 border-t border-border/60 pt-1.5">
                      <span className="min-w-0">
                        <span className="block truncate font-bold">
                          {e.description}
                          {e.has_receipt && <Receipt className="ms-1 inline size-3.5 text-muted-foreground" aria-label={t("hasReceipt")} />}
                          {e.ai_extracted && <Sparkles className="ms-1 inline size-3.5 text-primary" aria-label={t("aiRead")} />}
                        </span>
                        <span className="text-[12px] text-muted-foreground">
                          {/* a custody voucher's number opens its printed voucher (cash sheet piece 3) */}
                          {e.number && (
                            <>
                              <Link href={`${base}/print/custody/${encodeURIComponent(e.number)}`} className="font-semibold text-foreground underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="custody-voucher-link">
                                <DocNo>{e.number}</DocNo>
                              </Link>
                              {" · "}
                            </>
                          )}
                          {fmt.date(e.entry_date)} · {t(`kind_${e.kind}`)}
                          {e.cash_side && ` · ${t(`side_${e.kind as "topup" | "return"}_${e.cash_side}`)}`}
                          {e.contract_id && project.get(e.contract_id) && ` · ${project.get(e.contract_id)!.client}`}
                          {e.supplier_name && ` · ${e.supplier_name}`}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        <span className={cn("font-latin font-bold tabular-nums", e.kind === "topup" ? "text-success" : "")}>
                          {e.kind === "topup" ? "+ " : "− "}
                          {fmt.money(e.amount)}
                        </span>
                        {e.number && data.canCancel && actions?.cancel && e.kind !== "expense" && (
                          <CancelCustody entry={{ ...e, kind: e.kind, number: e.number }} holder={a.holder.split(" · ")[0]} balance={balance} written={data.written} cancel={actions.cancel} />
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {/* cancelled vouchers stay, struck, with their reason */}
              {data.voids.filter((v) => v.account_id === a.id).map((v) => (
                <p key={v.id} className="flex items-center justify-between gap-3 border-t border-border/60 pt-1.5 text-[13px] text-muted-foreground" data-testid="custody-void">
                  <span className="min-w-0">
                    <span className="line-through"><DocNo>{v.number}</DocNo> · {fmt.date(v.entry_date)} · {t(`kind_${v.kind}`)}</span>
                    <span className="block text-[12px]">{t("cancelledLine", { reason: v.reason })}</span>
                  </span>
                  <span className="shrink-0 font-latin tabular-nums line-through">{fmt.money(v.amount)}</span>
                </p>
              ))}
            </section>
          );
        })
      )}
      {newAccount && <AccountDialog members={data.members} onClose={() => setNewAccount(false)} save={actions?.createAccount} />}
      {entry && <EntryDialog {...entry} today={today0} data={data} onClose={() => setEntry(null)} actions={actions} />}
    </div>
  );
}

function AccountDialog({ members, onClose, save }: { members: PettyCashData["members"]; onClose: () => void; save?: Act }) {
  const t = useTranslations("petty");
  const { run, pending, fieldText } = useActionRunner();
  const [holder, setHolder] = React.useState(members[0]?.id ?? "");
  const [name, setName] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  return (
    <FormDialog open onOpenChange={(v) => !v && onClose()} title={t("newAccount")} pending={pending} onSubmit={() => run(save && (() => save({ holder_id: holder, name })), { onFieldErrors: setErrors, onSuccess: onClose })}>
      <Field id="pa-h" label={t("holderLabel")}>
        <NativeSelect value={holder} onChange={(e) => setHolder(e.target.value)}>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="pa-n" label={t("accountName")} error={fieldText(errors.name)}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("accountNameHint")} />
      </Field>
    </FormDialog>
  );
}

/** «إلغاء السند» (the owner, cash sheet piece 3): what the holder's custody becomes and the written balances it sits in */
function CancelCustody({ entry, holder, balance, written, cancel }: {
  entry: { id: string; kind: "topup" | "return"; number: string; amount: number; entry_date: string; cash_side: "bank" | "cash" | null };
  holder: string; balance: number; written: PettyCashData["written"]; cancel: (i: { id: string; reason: string }) => Promise<ActionResult>;
}) {
  const t = useTranslations("petty");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [ask, setAsk] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const effect = cancelCustodyEffect(entry, balance, written);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={t("voucherMenu")} data-testid="custody-voucher-menu">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="text-danger" onSelect={() => setAsk(true)}>
            <XCircle /> {t("cancelVoucher")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FormDialog
        open={ask}
        onOpenChange={setAsk}
        title={t("cancelTitle", { number: ltr(entry.number) })}
        description={t("cancelBody")}
        pending={pending}
        danger
        submitLabel={t("cancelConfirm")}
        submitDisabled={reason.trim().length < 3}
        onSubmit={() => run(() => cancel({ id: entry.id, reason: reason.trim() }), { onSuccess: () => setAsk(false) })}
      >
        <p className={cn("text-[13px]", effect.after < 0 && "font-semibold text-danger")} data-testid="custody-cancel-after">
          {effect.after < 0 ? t("cancelAfterOwed", { name: holder, amount: fmt.money(-effect.after) }) : t("cancelAfter", { name: holder, amount: fmt.money(effect.after) })}
        </p>
        {effect.covered.map((k) => (
          <p key={k} className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="custody-cancel-covered">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t(`cancelCovered_${k}`, { day: fmt.date(written[k]!) })}
          </p>
        ))}
        <Field id="cu-r" label={t("cancelReason")}>
          <Textarea id="cu-r" value={reason} maxLength={300} rows={2} onChange={(e) => setReason(e.target.value)} data-testid="custody-cancel-reason" />
        </Field>
      </FormDialog>
    </>
  );
}

/** a custody's balance: over every project when finance reads it (public.cash_custody), else from the ledger shown */
function custodyBalance(data: PettyCashData, account: string): number {
  return data.balances ? (data.balances[account] ?? 0) : pettyBalance(data.entries.filter((e) => e.account_id === account));
}

/** what is in the box now and after this top-up / return (cash sheet piece 2, Sara) — warns when it goes negative */
function BoxAfter({ now, amount, kind }: { now: number; amount: number; kind: "topup" | "return" }) {
  const t = useTranslations("petty");
  const { fmt } = useFormatter();
  const value = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const after = Math.round((kind === "topup" ? now - value : now + value) * 100) / 100;
  return (
    <>
      <p className="text-[13px] text-muted-foreground" data-testid="petty-box-after">
        {t(kind === "topup" ? "boxNowAfter" : "boxNowAfterReturn", { now: fmt.money(now), after: after < 0 ? `\u2212\u00a0${fmt.money(-after)}` : fmt.money(after) })}
      </p>
      {after < -0.005 && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="petty-box-negative">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("boxNegative")}
        </p>
      )}
    </>
  );
}

function EntryDialog({ account, kind, initialAmount, today, data, onClose, actions }: { account: string; kind: "topup" | "expense" | "return"; initialAmount?: number; today: string; data: PettyCashData; onClose: () => void; actions?: PettyActions }) {
  const sep = useListSep();
  const t = useTranslations("petty");
  const { run, pending, errorText } = useActionRunner();
  const [date, setDate] = React.useState(today);
  const [amount, setAmount] = React.useState(initialAmount ? String(initialAmount) : "");
  // the dialog's key (a custody voucher): sending it again after a lost answer finds the voucher made
  const [key] = React.useState(() => crypto.randomUUID());
  const [description, setDescription] = React.useState("");
  const { fmt } = useFormatter();
  // what the holder has in hand (a return above it is warned, never refused — Sara)
  const holderBalance = custodyBalance(data, account);
  // reimbursing a holder we owe (Sara): named as such, in the title and the entry
  const refund = kind === "topup" && initialAmount != null && holderBalance < 0;
  const holderName = data.accounts.find((x) => x.id === account)?.holder.split(" · ")[0] ?? "";
  const [supplier, setSupplier] = React.useState("");
  const [contract, setContract] = React.useState(data.projects[0]?.id ?? "");
  const [path, setPath] = React.useState<string | null>(null);
  const [ai, setAi] = React.useState(false);
  // a top-up / return: the box by default once its balance is written, else the bank (cash sheet piece 2)
  const [side, setSide] = React.useState<"cash" | "bank">(data.boxNow != null ? "cash" : "bank");
  const [reading, setReading] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const camera = React.useRef<HTMLInputElement>(null);
  const library = React.useRef<HTMLInputElement>(null);

  const onPhoto = async (file: File | undefined) => {
    if (!file || !actions) return;
    setReading(true);
    setNote(null);
    const fd = new FormData();
    fd.set("file", await shrinkImage(file));
    fd.set("ai", data.aiEnabled ? "1" : "0");
    const r = await settle(() => actions.upload(fd));
    setReading(false);
    if (!r.ok) return setNote(errorText(r.error));
    setPath(r.data!.path);
    const d = r.data!.draft;
    if (!d) return setNote(r.data!.aiError ? t("aiOff") : t("photoAttached"));
    setAi(true);
    if (d.total != null) setAmount(String(d.total));
    if (d.supplier_name) setSupplier(d.supplier_name);
    if (d.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(d.invoice_date)) setDate(d.invoice_date);
    if (d.lines.length) setDescription(d.lines.map((l) => l.description).join(sep).slice(0, 300));
    setNote(t("aiFilled"));
  };

  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={refund ? t("dialog_refund", { name: holderName }) : t(`dialog_${kind}`)}
      pending={pending}
      onSubmit={() =>
        run(
          actions &&
            (() =>
              actions.addEntry({
                account_id: account, kind, entry_date: date, amount: num(amount), contract_id: kind === "expense" ? contract || null : null,
                description: description || (refund ? t("kind_refund") : t(`kind_${kind}`)), supplier_name: supplier || null, attachment_path: path, ai_extracted: ai,
                cash_side: kind === "expense" ? null : side,
                ...(kind === "expense" ? {} : { key }),
              })),
          { onSuccess: onClose },
        )
      }
    >
      {kind !== "expense" && (
        <div className="grid gap-1.5">
          {/* a visible label (Sara): where the cash came from / went to */}
          <p className="text-[13px] font-semibold">{t(`side_${kind}`)}</p>
          <Segmented
            name={t(`side_${kind}`)}
            value={side}
            onChange={setSide}
            options={(["cash", "bank"] as const).map((k) => ({ value: k, label: t(`side_${kind}_${k}`) }))}
          />
          {side === "cash" && data.boxNow != null && <BoxAfter now={data.boxNow} amount={num(amount)} kind={kind} />}
        </div>
      )}
      {kind === "expense" && (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" loading={reading} onClick={() => camera.current?.click()}>
              <Camera /> {t("photoReceipt")}
            </Button>
            <Button type="button" variant="secondary" disabled={reading} onClick={() => library.current?.click()}>
              <Images /> {t("pickReceipt")}
            </Button>
          </div>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={library} type="file" accept="image/*" className="hidden" onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
          {note && <p className="text-[13px] text-muted-foreground">{note}</p>}
        </div>
      )}
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id="pe-d" label={t("date")}>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field id="pe-a" label={t("amount")} hint={kind === "return" ? (holderBalance < 0 ? t("holderOwed", { amount: fmt.money(-holderBalance) }) : t("holderHas", { name: holderName, amount: fmt.money(holderBalance) })) : undefined}>
          <NumberInput value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      </div>
      {kind === "return" && num(amount) > 0 && num(amount) > holderBalance + 0.005 && (
        <p className="flex gap-2 rounded-2xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="petty-return-over">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("returnOver")}
        </p>
      )}
      {kind === "expense" && (
        <>
          <Field id="pe-p" label={t("project")} hint={t("projectHint")}>
            <NativeSelect value={contract} onChange={(e) => setContract(e.target.value)}>
              <option value="">{t("general")}</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {ltr(p.number)} · {p.client}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field id="pe-s" label={t("supplier")} optional={t("optional")}>
            <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} />
          </Field>
        </>
      )}
      <Field id="pe-x" label={t("description")}>
        <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t(`descHint_${kind}`)} />
      </Field>
    </FormDialog>
  );
}

/**
 * Repair costs taken off his balance on this agreement (piece 4هـ-2): approved ones lower what is due, those
 * waiting / refused / cancelled are said and move nothing. Recorded and decided from the maintenance request.
 */
/** An offset: a repair deduction settling his work on this agreement (sheet rule 6) — no money moves, no
 *  voucher number; it carries his VAT on the work it settles, so his tax invoice for that work goes on it too. */
function OffsetLine({ o, g, others, setInvoice, nested = false, from }: {
  o: NonNullable<SubAgreementView["offsets"]>[number]; g: SubAgreementView; others: SubAgreementView["payments"]; setInvoice?: (i: { id: string; number: string | null; vat?: number | null; date?: string | null }) => Promise<ActionResult>;
  /** under its deduction's line (the same project) */ nested?: boolean;
  /** the deduction is on another of his projects: named here (Sara) */ from?: { project: string; invoice: string | null };
}) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const vat = o.vat ?? 0;
  const [edit, setEdit] = React.useState(false);
  const Tag = nested ? "div" : "li";
  // no money column: the deduction moved his balance; this says which of his work it settled (Sara)
  return (
    <Tag className={cn("grid gap-0.5 text-muted-foreground", nested ? "ms-3 border-s-2 border-sand ps-2" : "border-t border-border/60 pt-1")} data-testid="offset-line">
      <span>{!nested && `${fmt.date(o.paid_on)} · `}{t("offsetSettled", { amount: fmt.money(o.amount) })}</span>
      {from && (
        <span className="block" data-testid="offset-from">
          {from.invoice ? t.rich("offsetFrom", { project: iso(from.project), inv: () => <DocNo>{from.invoice}</DocNo> }) : t("offsetFromNoInvoice", { project: iso(from.project) })}
        </span>
      )}
      {(vat > 0 || o.invoice_number) && (
        <span className="block" data-testid="offset-vat">
          {vat > 0 && t("payVatHis", { vat: fmt.money(vat) })}{vat > 0 && o.invoice_number && " · "}{o.invoice_number && <span className="whitespace-nowrap">{t("payInvoice", { number: ltr(o.invoice_number) })}</span>}
        </span>
      )}
      {o.invoice_review && (
        <span className="flex flex-wrap items-center gap-x-2 text-[13px]" data-testid="offset-invoice-review">
          <span className="font-semibold text-warning">{t("invoiceReview")}</span>
          {setInvoice && <AddInvoice pay={o} others={others} save={setInvoice} label={t("offsetLine")} cap={invoiceVatMax(g.vat, o.paid_on, o.amount, o.invoice_vat_now ?? vat)} review />}
        </span>
      )}
      {/* his invoice on it can be corrected or removed (Munira: cancelling the deduction waits for that) */}
      {setInvoice && o.invoice_number && !o.invoice_review && (
        <span className="flex flex-wrap items-center gap-x-2 text-[13px]">
          <button type="button" className="inline-flex items-center font-semibold text-foreground underline underline-offset-2 pointer-coarse:min-h-11" onClick={() => setEdit(true)} data-testid="offset-edit-invoice">
            {t("editInvoice")}
          </button>
          <AddInvoice pay={o} others={others} save={setInvoice} label={t("offsetLine")} cap={invoiceVatMax(g.vat, o.paid_on, o.amount, o.invoice_vat_now ?? vat)} open={edit} onClose={() => setEdit(false)} />
        </span>
      )}
      {vat > 0 && !o.invoice_number && (
        <span className="flex flex-wrap items-center gap-x-2 text-[13px]" data-testid="offset-no-invoice">
          <span className="font-semibold text-warning">{t("payNoInvoice")}</span>
          {setInvoice && <AddInvoice pay={o} others={others} save={setInvoice} label={t("offsetLine")} cap={invoiceVatMax(g.vat, o.paid_on, o.amount, o.invoice_vat_now ?? vat)} />}
        </span>
      )}
    </Tag>
  );
}

function BackchargeLine({ b, base, decider = false, docs = false, children }: { b: NonNullable<SubAgreementView["backcharges"]>[number]; base: string; decider?: boolean; /** finance.view: our invoice / credit note open (4هـ-3) */ docs?: boolean; /** its offsets on this project (4هـ-3) */ children?: React.ReactNode }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const TONE = { pending: "warning", approved: "neutral", rejected: "neutral", cancelled: "danger" } as const;
  return (
        <li className="grid gap-1 border-t border-border/60 pt-1" data-testid={`backcharge-${b.status}`}>
          <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0">
            {/* a waiting one has no day of its own yet: the day it was recorded (Sara) */}
            {(b.on ?? b.created_on) && `${fmt.date((b.on ?? b.created_on)!)} · `}
            {t("bcLine")}
            {b.request && (
              <Link href={`${base}/maintenance?r=${b.request}`} className="ms-1.5 text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center">
                <DocNo>{b.request}</DocNo>
              </Link>
            )}
            {b.status !== "approved" && <Badge tone={TONE[b.status]} className="ms-1.5">{t(b.status === "pending" && decider ? "bc_pendingYou" : `bc_${b.status}`)}</Badge>}
            {(b.invoice || b.credit_note) && (
              <span className="flex flex-wrap gap-x-3">
                {b.invoice && <BcDoc number={b.invoice} kind="invoice" base={base} docs={docs} />}
                {b.credit_note && <BcDoc number={b.credit_note} kind="credit" base={base} docs={docs} />}
              </span>
            )}
            {b.status === "cancelled" && b.cancel_reason && <span className="block text-muted-foreground">{b.cancel_reason}</span>}
            {(b.vat ?? 0) > 0 && <span className="block text-muted-foreground" data-testid="backcharge-vat">{t("bcVatOf", { vat: fmt.money(b.vat ?? 0), net: fmt.money(b.amount - (b.vat ?? 0)) })}</span>}
          </span>
          {/* struck only when it moves nothing any more; a waiting one is faint, never struck (Sara) */}
          <span className={cn("shrink-0 font-latin whitespace-nowrap tabular-nums", b.status === "pending" && "text-muted-foreground", (b.status === "cancelled" || b.status === "rejected") && "text-muted-foreground line-through")}>
            {"−\u00a0"}{fmt.money(b.amount)}
          </span>
          </span>
          {children}
        </li>
  );
}

/** Our tax invoice for a repair deduction, or the credit note that cancelled it (4هـ-3): a link with finance.view, else its number. */
function BcDoc({ number, kind, base, docs }: { number: string; kind: "invoice" | "credit"; base: string; docs: boolean }) {
  const t = useTranslations("subs");
  const label = t.rich(kind === "invoice" ? "bcOurInvoice" : "bcCreditNote", { number: () => <DocNo>{number}</DocNo> });
  return docs ? (
    <Link href={kind === "invoice" ? `${base}/invoices/${number}` : `${base}/print/credit-notes/${number}`} target={kind === "credit" ? "_blank" : undefined}
      className="text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid={`backcharge-${kind}`}>
      {label}
    </Link>
  ) : (
    <span className="text-muted-foreground" data-testid={`backcharge-${kind}`}>{label}</span>
  );
}

/** His answer on a voucher from his page (piece 5أ): confirmed (quiet), reported (warning, his note), or still waiting (new vouchers only). */
function ReceiptLine({ ack, createdAt }: { ack?: ReceiptAck | null; createdAt?: string }) {
  const t = useTranslations("subs");
  const { fmt } = useFormatter();
  const state = receiptState(createdAt, ack);
  if (state === "received") {
    const device = deviceLabel(ack!.user_agent);
    return (
      <span className="block text-muted-foreground" data-testid="pay-receipt-received" title={ack!.user_agent ?? undefined}>
        {t("receiptDone", { date: keepTime(fmt.dateTime(ack!.received_at!)) })}
        {device && ` · ${device}`}
        {ack!.reported_at && <span className="block">{t("receiptAfterReport", { date: keepTime(fmt.dateTime(ack!.reported_at)) })}</span>}
      </span>
    );
  }
  if (state === "reported") {
    return (
      <span className="flex items-start gap-1 font-semibold text-warning" data-testid="pay-receipt-reported">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
        {t("receiptReported", { date: keepTime(fmt.dateTime(ack!.reported_at!)) })}
        {ack!.note && <span className="block font-normal text-muted-foreground" dir="auto">{ack!.note}</span>}
        </span>
      </span>
    );
  }
  if (state === "awaiting") return <span className="block text-muted-foreground" data-testid="pay-receipt-awaiting">{t("receiptAwaiting")}</span>;
  return null;
}
