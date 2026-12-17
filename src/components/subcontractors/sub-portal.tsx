"use client";
import { paidOf, receivedOf, takenOf } from "@/lib/subcontractors/statement";
import { SubMaintenanceSection, type Taken, type SubMaintenanceActions } from "@/components/subcontractors/sub-maintenance";
import { SubOrdersSection, type SubOrderAction } from "@/components/subcontractors/sub-orders";
import { SubReceipt, type SubReceiptAction } from "@/components/subcontractors/sub-receipt";
import { newestUnanswered } from "@/lib/subcontractors/receipt";
import { m2Digits } from "@/lib/subcontractors/portal";
import { Rights } from "@/components/rights";
import { Check, Copy, Download } from "lucide-react";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { SubDues, useSubDueWhen } from "@/components/subcontractors/sub-dues";
import { dueOfWork } from "@/lib/items/subcontractor";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { PortalHero } from "@/components/portal/portal-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { lastValidDay } from "@/lib/contracts";
import { formatIban } from "@/lib/validation/iban";
import { awaitedInvoices, invoiceToWrite, portalPay, portalRegistered, portalVoucherVat, portalWorkVat } from "@/lib/subcontractors/portal";
import { DEFAULT_SUB_PAYDAY, nextPayday } from "@/lib/subcontractors/payday";
import type { SubPortalData } from "@/lib/sub-portal";
import { cn, iso, ltr } from "@/lib/utils";
import { AgreementPortalLine } from "@/components/subcontractors/agreement-portal";
import { SubWarrantyLine } from "@/components/subcontractors/sub-warranty";

/** The subcontractor's own page: his projects, the work recorded for him, his payments and his balance. */
export function SubPortalView({ data, logoUrl, token, maintenanceActions, receiptAction, orderAction }: { data: SubPortalData; logoUrl: string | null; token: string; maintenanceActions?: SubMaintenanceActions; receiptAction?: SubReceiptAction; orderAction?: SubOrderAction }) {
  const t = useTranslations("subPage");
  const ts = useTranslations("subs");
  const tm = useTranslations("subMaint");
  const waiting = (data.maintenance ?? []).filter((m) => m.status === "sent").length;
  const ordersWaiting = (data.orders ?? []).filter((o) => o.status === "offered").length;
  const to = useTranslations("subOrder");
  const { fmt } = useFormatter();
  const dueWhen = useSubDueWhen();
  const base = `/s/${encodeURIComponent(data.subcontractor.number)}/${token}`;
  const org = { ...data.org, cr_number: null, vat_number: null, city: null, address: null, signatory_name: null, signatory_title: null, logo_path: null };
  const tot = data.statement.totals;
  // one clay «استلمتها» on the page: the newest voucher he hasn't confirmed (piece 5أ)
  const firstToConfirm = newestUnanswered(data.agreements.flatMap((g) => g.payments));
  // his VAT on each line (piece 2d-2): as the database fixed it, never our recount
  const workVat = (w: { work_date: string; vat: number }) => {
    const v = portalWorkVat(w, data.subcontractor, data.today);
    if (!v) return null;
    return <span className="block text-muted-foreground" data-testid="work-vat">{v.kind === "vat" ? t("workVat", { vat: fmt.money(v.vat) }) : t("workBeforeReg")}</span>;
  };
  const voucherVat = (p: Parameters<typeof portalVoucherVat>[0]) => {
    const v = portalVoucherVat(p);
    if (!v) return null;
    return (
      <span className="block text-muted-foreground" data-testid="voucher-vat">
        {v.taxable != null && <>{t("taxablePart", { amount: fmt.money(Math.round((v.taxable - v.vat) * 100) / 100) })} · </>}
        {v.kind === "invoice"
          ? t(v.date ? "payInvoiceDated" : "payInvoice", { vat: fmt.money(v.vat), number: ltr(v.number), date: v.date ? fmt.date(v.date) : "" })
          : t("payEstimated", { vat: fmt.money(v.vat) })}
      </span>
    );
  };
  return (
    <main className="min-h-dvh bg-background pb-10">
      <PortalHero org={org} logoUrl={logoUrl} clientName={data.subcontractor.name} intro={t("intro")} number={data.subcontractor.number} />
      <div className="relative z-10 mx-auto -mt-6 grid max-w-[880px] gap-4 px-4 [&>*]:min-w-0">
        <section className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3 rounded-3xl border border-border bg-surface p-5 shadow-sm">
          <Stat label={t("projects")} value={fmt.number(data.agreements.length)} />
          <Stat label={ts(data.agreements.length > 0 && data.agreements.every((g) => g.schedule === "stages") ? "earnedDueOwn" : "earnedOwn")} value={fmt.money(tot.earned)} note={tot.earnedVat > 0 ? ts("ofVat", { vat: fmt.money(tot.earnedVat) }) : undefined} testId="sub-total-earned" />
          <Stat
            label={ts("paidOwn")}
            value={fmt.money(tot.paid)}
            note={tot.paidVat > 0 ? ts("ofVat", { vat: fmt.money(tot.paidVat) }) : undefined}
            testId="sub-total-paid"
          />
          {(tot.back ?? 0) > 0 && <Stat label={ts("backOwn")} value={fmt.money(tot.back ?? 0)} testId="sub-total-back" />}
          {tot.taken > 0 && (
            <Stat label={ts("bcTakenOwn")} value={fmt.money(tot.taken)} testId="sub-total-taken"
              note={(tot.offsetSettled ?? 0) > 0 && (tot.offsetVat ?? 0) > 0 ? ts("offsetUnder", { amount: fmt.money(tot.offsetSettled ?? 0), vat: fmt.money(tot.offsetVat ?? 0) }) : undefined} />
          )}
          {/* below zero because of a repair deduction (paid no more than earned) = he owes us, not a payment ahead (Munira) */}
          <Stat label={tot.balance < 0 ? ts(tot.paid - (tot.back ?? 0) <= tot.earned ? "owedByYou" : "paidAheadOwn") : ts("dueOwn")} value={fmt.money(Math.abs(tot.balance))} strong />
          {/* when he is paid, inside the figures card (Sara: a box of its own read like an empty field) */}
          {/* money of ours with him: how to give it back, never «موعد الصرف» (Sara, 5ج-1) */}
          {tot.balance < -0.005 ? <OwedLine data={data} amount={-tot.balance} /> : <PaydayLine data={data} />}
          {/* a request waiting for his answer sits below the first screen: one line down to it (Sara, 4هـ-1) */}
          {waiting > 0 && (
            <a href="#maintenance" className="col-span-full inline-flex min-h-11 items-center gap-2 border-t border-border pt-3 text-[14px] font-semibold text-primary hover:underline" data-testid="sub-maint-waiting">
              {tm("waiting", { n: waiting })}
            </a>
          )}
          {ordersWaiting > 0 && (
            <a href="#orders" className="col-span-full inline-flex min-h-11 items-center gap-2 border-t border-border pt-3 text-[14px] font-semibold text-primary hover:underline" data-testid="sub-orders-waiting">
              {to("waiting", { n: ordersWaiting })}
            </a>
          )}
        </section>
        {/* warranty requests sent to him (piece 4هـ-1): an answer waits, so above his projects */}
        <SubMaintenanceSection items={data.maintenance ?? []} number={data.subcontractor.number} token={token} today={data.today} actions={maintenanceActions} taken={takenByForward(data.agreements)} />
        {/* paid extra work offered to him (piece 4ز): an answer waits, so above his projects too */}
        <SubOrdersSection items={data.orders ?? []} number={data.subcontractor.number} token={token} action={orderAction} />
        <div className="flex flex-wrap justify-center gap-4 print:hidden">
          <Link href={`${base}/statement`} target="_blank" className="inline-flex items-center gap-2 text-[14px] font-semibold text-primary hover:underline pointer-coarse:min-h-11">
            {ts("statement")}
          </Link>
          <a href={`${base}/pdf/statement`} className="inline-flex items-center gap-2 text-[14px] font-semibold text-primary hover:underline pointer-coarse:min-h-11">
            <Download className="size-4" /> {t("statementPdf")}
          </a>
        </div>
        {portalRegistered(data.subcontractor, data.today) && <InvoiceDetails data={data} token={token} />}
        {data.agreements.length === 0 ? (
          <p className="rounded-3xl border border-border bg-surface p-5 text-[14px] text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="grid gap-3">
            {data.agreements.map((g, _i, all) => {
              // the first agreement waiting for his signature carries the clay button
              const firstToSign = all.find((x) => x.sign?.status === "sent" && !x.sign.remarked)?.id;
              const agreed = g.agreed;
              const earned = g.work.reduce((a, w) => a + w.amount, 0);
              // net of money he gave back (piece 5ج-1)
              const paid = paidOf([g]);
              // a repair cost taken off his balance (piece 4هـ-2): lowers what he is owed, said on its own
              const taken = takenOf([g]);
              // rounded before comparing: float sums never turn a settled account into «paid ahead 0.00»
              const bal = Math.round((earned - paid - taken) * 100) / 100;
              const place = [g.district, g.city].filter(Boolean).join(" · ");
              // paid by stages: a line names the payment that fell due, never «إنجاز 50%» (Sara, Dec 2026)
              const dueSeq = g.dues?.length ? dueOfWork(g.dues, g.work) : [];
              return (
                <li key={g.id} className="grid gap-3 rounded-3xl border border-border bg-surface p-5 text-[14px]" data-testid="sub-item">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 font-bold">
                      {g.client} · <DocNo>{g.contract}</DocNo>
                    </p>
                    {g.status === "closed" && <Badge tone="neutral">{ts("closed")}</Badge>}
                  </div>
                  <p className="text-[13px] text-muted-foreground">
                    {g.scope}
                    {place && ` · ${place}`} · {g.basis === "per_m2"
                      ? ts(g.words.rate === "ex" ? "perM2Ex" : g.words.rate === "inc" ? "perM2In" : "perM2", { rate: fmt.money(g.rate) })
                      : g.words.rate
                        ? t(g.words.rate === "ex" ? "lumpEx" : "lumpInc")
                        : ts("lump")}
                  </p>
                  {/* his agreement to sign, or signed (piece 5ب); his warranty only once he signed it */}
                  <AgreementPortalLine number={g.number} sign={g.sign} changed={g.changed} base={base} primary={g.id === firstToSign} />
                  <SubWarrantyLine w={g.warranty} today={data.today} own />
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3 text-[13px]">
                    <Stat label={t("agreedOwn")} value={fmt.money(agreed)} note={g.words.value ? t(g.words.value === "mixed" ? "valueVatMixed" : "valueVatInc") : undefined} testId="sub-agreed" />
                    <Stat label={ts(g.schedule === "stages" ? "earnedDueOwn" : "earnedOwn")} value={fmt.money(earned)} />
                    {/* his vouchers; what he gave back apart (Sara, 5ج-1) */}
                    <Stat label={ts("paidOwn")} value={fmt.money(paid + receivedOf([g]))} />
                    {receivedOf([g]) > 0 && <Stat label={ts("backOwn")} value={fmt.money(receivedOf([g]))} />}
                    {taken > 0 && <Stat label={ts("bcTakenOwn")} value={fmt.money(taken)} />}
                    <Stat label={bal < 0 ? ts(paid <= earned ? "owedByYou" : "paidAheadOwn") : ts("dueOwn")} value={fmt.money(Math.abs(bal))} strong />
                  </div>
                  {g.dues && g.dues.length > 0 && <SubDues dues={g.dues} paid={paid} taken={taken} own payday={data.payday} today={data.today} />}
                  {(g.work.length > 0 || g.payments.length > 0 || (g.voids?.length ?? 0) > 0 || (g.backcharges?.length ?? 0) > 0 || (g.receipts?.length ?? 0) > 0) && (
                    <ul className="grid gap-1 text-[12px]">
                      {[...g.work.map((w, i) => ({ key: `w${i}`, date: w.work_date, kind: "work" as const, w, due: dueSeq[i] == null ? null : g.dues!.find((d) => d.seq === dueSeq[i]) ?? null })), ...g.payments.map((p) => ({ key: p.number, date: p.paid_on, kind: "pay" as const, p })), ...(g.voids ?? []).map((v) => ({ key: v.number, date: v.paid_on, kind: "void" as const, v })), ...(g.backcharges ?? []).map((b) => ({ key: b.id, date: b.on, kind: "bc" as const, b })), ...(g.receipts ?? []).map((r) => ({ key: r.number, date: r.received_on, kind: "rcp" as const, r }))]
                        .sort((a, b) => (a.date < b.date ? 1 : -1))
                        .map((e) => (
                          <li key={e.key} className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-1">
                            {/* the text wraps beside its amount, never pushing it under (Sara, 5ج-1 round 2) */}
                            <span className="min-w-0 flex-1">
                              {fmt.date(e.date)} ·{" "}
                              {e.kind === "rcp" ? (
                                <span data-testid={`sub-receipt-${e.r.status}`}>
                                  {ts("receiptOwnLine", { method: ts(`method_${e.r.method}` as "method_cash") })} ·{" "}
                                  <Link href={`${base}/receipt/${encodeURIComponent(e.r.number)}`} target="_blank" className="text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center">
                                    <DocNo>{e.r.number}</DocNo>
                                  </Link>
                                  {e.r.status === "cancelled" && (
                                    <span className="block font-semibold text-danger">{e.r.cancelled_on ? ts("cancelledOn", { date: fmt.date(e.r.cancelled_on) }) : ts("cancelled")}</span>
                                  )}
                                </span>
                              ) : e.kind === "bc" ? (
                                <span data-testid={`sub-backcharge-${e.b.status}`}>
                                  {ts("bcLineOwn")}
                                  {e.b.about && <span className="block text-muted-foreground" data-testid="sub-backcharge-about">{ts("bcAbout", { about: iso(e.b.about) })}</span>}
                                  {/* piece 4هـ-3: our tax invoice (his copy opens from his link) and our VAT in it */}
                                  {(e.b.invoice || (e.b.vat ?? 0) > 0) && (
                                    <span className="block text-muted-foreground" data-testid="sub-backcharge-invoice">
                                      {e.b.invoice && (
                                        <Link href={`${base}/invoice/${encodeURIComponent(e.b.invoice)}`} target="_blank" className="text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center">
                                          {ts.rich("bcOurInvoice", { number: () => <DocNo>{e.b.invoice!}</DocNo> })}
                                        </Link>
                                      )}
                                      {(e.b.vat ?? 0) > 0 && <>{e.b.invoice && " · "}<span className="whitespace-nowrap">{ts("bcVatIn", { vat: fmt.money(e.b.vat ?? 0) })}</span></>}
                                      {e.b.credit_note && (
                                        <>
                                          {" · "}
                                          <Link href={`${base}/invoice/${encodeURIComponent(e.b.credit_note)}`} target="_blank" className="text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="sub-backcharge-credit">
                                            {ts.rich("bcCreditNote", { number: () => <DocNo>{e.b.credit_note!}</DocNo> })}
                                          </Link>
                                        </>
                                      )}
                                    </span>
                                  )}
                                  {e.b.status === "cancelled" && (
                                    <>
                                      {" "}
                                      {/* «ملغى في …» says it once (Sara): the badge only when the day is unknown */}
                                      {e.b.cancelled_on ? (
                                        <span className="block font-semibold text-danger">{ts("cancelledOn", { date: fmt.date(e.b.cancelled_on) })}</span>
                                      ) : (
                                        <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger">{ts("cancelled")}</span>
                                      )}
                                    </>
                                  )}
                                </span>
                              ) : e.kind === "void" ? (
                                <>
                                  <DocNo>{e.v.number}</DocNo>{" "}
                                  <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger" data-testid="voucher-cancelled">{ts("cancelled")}</span>
                                  <span className="block text-muted-foreground">{ts("cancelledOn", { date: fmt.date(e.v.cancelled_at) })}</span>
                                </>
                              ) : e.kind === "work" ? (
                                <>
                                  {e.due ? ts("dueWork", { seq: e.due.seq, when: dueWhen(e.due) }) : e.w.quantity_m2 != null ? ts("workM2", { n: fmt.number(e.w.quantity_m2, m2Digits(e.w.quantity_m2)) }) : ts("workPct", { n: fmt.number(e.w.percent ?? 0, 0) })}
                                  {workVat(e.w)}
                                </>
                              ) : (
                                <>
                                  {ts(`method_${e.p.method}` as "method_cash")} ·{" "}
                                  <Link href={`${base}/voucher/${encodeURIComponent(e.p.number)}`} target="_blank" className="text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center">
                                    <DocNo>{e.p.number}</DocNo>
                                  </Link>
                                  {voucherVat(e.p)}
                                  {e.p.proof && (
                                    <>
                                      {" · "}
                                      <a href={`${base}/proof/${encodeURIComponent(e.p.number)}`} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="sub-proof">
                                        {ts("proofOpen")}
                                      </a>
                                    </>
                                  )}
                                </>
                              )}
                            </span>
                            <span className={cn("shrink-0 font-latin whitespace-nowrap tabular-nums", (e.kind === "void" || (e.kind === "bc" && e.b.status === "cancelled") || (e.kind === "rcp" && e.r.status === "cancelled")) && "text-muted-foreground line-through")}>
                              {e.kind === "pay" || (e.kind === "bc" && e.b.status === "approved") ? "−\u00a0" : e.kind === "work" || (e.kind === "rcp" && e.r.status === "live") ? "+\u00a0" : ""}
                              {fmt.money(e.kind === "pay" ? e.p.amount : e.kind === "void" ? e.v.amount : e.kind === "bc" ? e.b.amount : e.kind === "rcp" ? e.r.amount : e.w.amount)}
                            </span>
                            {/* his answer on the voucher: a row of its own under the amount, so he reads the amount first (Sara) */}
                            {e.kind === "pay" && (
                              <span className="basis-full">
                                <SubReceipt number={data.subcontractor.number} token={token} voucher={e.p.number} amount={e.p.amount} method={e.p.method} paidOn={e.p.paid_on} at={e.p.at} ack={e.p.ack} primary={firstToConfirm === e.p.number} action={receiptAction} />
                              </span>
                            )}
                          </li>
                        ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-center text-[12px] text-subtle-foreground">{t("validUntil", { date: fmt.date(lastValidDay(data.expires_at)) })}</p>
        <Rights className="text-subtle-foreground" />
      </div>
    </main>
  );
}

function Stat({ label, value, strong, note, testId }: { label: string; value: string; strong?: boolean; note?: string; testId?: string }) {
  return (
    // the amount stays on one line and shrinks with its box (a large phone font, owner Dec 2026)
    <div className="@container grid min-w-0 grid-rows-[1fr_auto] gap-0.5" data-testid={testId}>
      <span className="text-[12px] text-muted-foreground">{label}</span>
      <span className={cn("font-latin whitespace-nowrap tabular-nums", strong ? "text-[max(1rem,min(16px,12cqi))] font-extrabold" : "text-[max(1rem,min(15px,11cqi))] font-bold")}>{value}</span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </div>
  );
}

/**
 * What his tax invoice to us must carry (piece 2d-4; Sara's review): his own registration as we hold it, our
 * details with one copy button, and per voucher awaiting his invoice exactly what to write — the printed
 * voucher's own breakdown (not taxable, before VAT, VAT, total), never «taxable» for a figure with VAT.
 */
function InvoiceDetails({ data, token }: { data: SubPortalData; token: string }) {
  const t = useTranslations("subPage");
  const tv = useTranslations("voucher");
  const { fmt } = useFormatter();
  const [copied, setCopied] = useState(false);
  const b = data.buyer;
  const name = b.legal_name || b.name;
  const place = [b.address, b.city].filter(Boolean).join(t("placeSep"));
  const lines: [string, string, boolean][] = [
    [t("buyerName"), name, false],
    ...(b.vat_number ? [[t("buyerVat"), b.vat_number, true] as [string, string, boolean]] : []),
    ...(b.cr_number ? [[t("buyerCr"), b.cr_number, true] as [string, string, boolean]] : []),
    ...(place ? [[t("buyerAddress"), place, false] as [string, string, boolean]] : []),
  ];
  const waiting = awaitedInvoices(data.agreements);
  const since = data.subcontractor.vat_since!;
  const base = `/s/${encodeURIComponent(data.subcontractor.number)}`;
  return (
    <section className="grid gap-3 rounded-3xl border border-border bg-surface p-5 text-[14px]" data-testid="sub-invoice-details">
      <p className="text-[13px] text-muted-foreground" data-testid="sub-vat-since">
        {t(data.subcontractor.vat_since_estimated ? "yourVatEstimated" : "yourVat", { number: ltr(data.subcontractor.vat_number), date: fmt.date(since) })}
      </p>
      <h2 className="text-[15px] font-bold">{t("invoiceTitle")}</h2>
      <dl className="grid gap-1.5">
        {lines.map(([label, value, latin]) => (
          <div key={label} className="flex flex-wrap gap-x-3">
            <dt className="w-[6.5rem] shrink-0 text-muted-foreground">{label}</dt>
            <dd className={cn("min-w-0 font-semibold", latin && "font-latin tabular-nums")}>{latin ? <bdi dir="ltr">{value}</bdi> : value}</dd>
          </div>
        ))}
      </dl>
      <button
        type="button"
        className="inline-flex min-h-11 items-center gap-1.5 justify-self-start rounded-full border border-border px-4 text-[13px] font-semibold hover:bg-background"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(lines.map(([l, v]) => `${l}: ${v}`).join("\n"));
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            // no clipboard (old browser / denied): the details stay on screen to copy by hand
          }
        }}
        data-testid="sub-invoice-copy"
      >
        {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {copied ? t("copied") : t("copyDetails")}
      </button>
      {waiting.length > 0 && (
        <div className="grid gap-3 border-t border-border pt-3 text-[13px]" data-testid="sub-invoice-waiting">
          <p className="font-semibold">{t("waitingTitle")}</p>
          {waiting.map((p) => {
            const w = invoiceToWrite(p);
            return (
              <div key={p.offset ? `o-${p.paid_on}-${p.amount}` : p.number} className="grid gap-1 rounded-2xl bg-background p-3" data-testid={p.offset ? "sub-invoice-write-offset" : "sub-invoice-write"}>
                {p.offset ? (
                  // a repair deduction settled this work (4هـ-3): his invoice for his WORK — never our invoice's figures (Sara)
                  <p>{t("writeForOffset", { date: fmt.date(p.paid_on), project: iso(p.project) })}</p>
                ) : (
                <p>
                  {t("writeFor")}{" "}
                  <Link href={`${base}/${token}/voucher/${encodeURIComponent(p.number)}`} target="_blank" className="font-semibold text-primary hover:underline pointer-coarse:inline-flex gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center">
                    <DocNo>{p.number}</DocNo>
                  </Link>{" "}
                  · {fmt.date(p.paid_on)}
                </p>
                )}
                <dl className="grid gap-0.5">
                  {w.untaxed > 0 && <Amount label={tv("notTaxable")} value={fmt.money(w.untaxed)} />}
                  <Amount label={w.untaxed > 0 ? tv("taxableNet") : tv("beforeVat")} value={fmt.money(w.net)} />
                  <Amount label={tv("vatIn", { rate: fmt.number(data.vat_rate) })} value={fmt.money(w.vat)} />
                  <Amount label={t("writeTotal")} value={fmt.money(w.total)} strong />
                </dl>
              </div>
            );
          })}
          {/* only where a halala really differs (Sara: said under an exact 45.00 it meant nothing) */}
          {waiting.some((p) => { const w = invoiceToWrite(p); return Math.abs(w.vat - Math.round(w.net * data.vat_rate) / 100) >= 0.005; }) && (
            <p className="text-xs text-muted-foreground" data-testid="sub-invoice-rounding">{t("writeRounding")}</p>
          )}
        </div>
      )}
      {/* his credit note: the one we wait for, with the figures to write, then those we recorded (piece 5ج-2) */}
      {data.agreements.some((g) => g.credit_expected || (g.credit_notes?.length ?? 0) > 0) && (
        <div className="grid gap-3 border-t border-border pt-3 text-[13px]" data-testid="sub-credit">
          {data.agreements.filter((g) => g.credit_expected).map((g) => {
            const e = g.credit_expected!;
            return (
              <div key={g.id} className="grid gap-1 rounded-2xl bg-background p-3" data-testid="sub-credit-expected">
                <p className="font-semibold">{t("creditWait", { invoice: ltr(e.invoice_number ?? "") })}</p>
                {/* why we ask for it, and where it goes (Sara, 5ج-2: he won't issue it without knowing) */}
                <p data-testid="sub-credit-why">
                  {e.reason === "refund" && e.refund
                    ? t("creditWhyRefund", { amount: fmt.money(e.refund.amount), number: ltr(e.refund.number) })
                    : t(e.reason === "closed" ? "creditWhyClosed" : "creditWhyWork")}
                </p>
                <p className="text-muted-foreground">{g.client}</p>
                <dl className="grid gap-0.5">
                  <Amount label={tv("beforeVat")} value={fmt.money(e.net)} />
                  <Amount label={tv("vatIn", { rate: fmt.number(data.vat_rate) })} value={fmt.money(e.vat)} />
                  <Amount label={t("writeTotal")} value={fmt.money(Math.round((e.net + e.vat) * 100) / 100)} strong />
                </dl>
                <p className="text-muted-foreground" data-testid="sub-credit-send">{t("creditSendIt")}</p>
              </div>
            );
          })}
          {data.agreements.flatMap((g) => g.credit_notes ?? []).map((c) => (
            <p key={c.number} data-testid="sub-credit-recorded">{t("creditRecorded", { number: ltr(c.number), vat: fmt.money(c.vat), date: fmt.date(c.date) })}</p>
          ))}
        </div>
      )}
    </section>
  );
}

function Amount({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("font-latin whitespace-nowrap tabular-nums", strong && "font-bold")}>{value}</dd>
    </div>
  );
}

/** When he is paid (piece 4و): «موعد الصرف: كل خميس. الصرف الجاي الخميس 17 ديسمبر: 3,000.00 ر.س · ومتأخر من قبل: …». */
function PaydayLine({ data }: { data: SubPortalData }) {
  const t = useTranslations("subPage");
  const { fmt } = useFormatter();
  const pay = portalPay(data);
  const weekday = data.payday ?? DEFAULT_SUB_PAYDAY;
  // one amount on the next payday, what is late included — as the staff head says (Sara, 4و)
  const day = pay.next?.payday ?? (pay.late ? (new Date(`${data.today}T00:00:00Z`).getUTCDay() === weekday ? data.today : nextPayday(data.today, weekday)) : null);
  const amount = (pay.next?.amount ?? 0) + (pay.late?.amount ?? 0);
  const b = (c: ReactNode) => <b className="font-bold">{c}</b>;
  return (
    <p className="col-span-full border-t border-border pt-3 text-[14px] leading-6" data-testid="sub-payday">
      {t("payday", { day: String(weekday) })}
      {day && (day === data.today ? t.rich("paydayToday", { amount: fmt.money(amount), b }) : t.rich("paydayNext", { date: fmt.payDay(day), amount: fmt.money(amount), b }))}
      {pay.late && (pay.next
        ? t("paydayLate", { amount: fmt.money(pay.late.amount), since: fmt.payDay(pay.late.since) })
        : t("paydayAllLate", { since: fmt.payDay(pay.late.since) }))}
    </p>
  );
}

/** he holds money of ours: a running agreement takes it off his next payment (rule 2b); else the company's account */
function OwedLine({ data, amount }: { data: SubPortalData; amount: number }) {
  const t = useTranslations("subPage");
  const { fmt } = useFormatter();
  const [copied, setCopied] = useState(false);
  const running = data.agreements.some((g) => g.status === "active");
  const bank = data.org.bank;
  return (
    <div className="col-span-full grid gap-1.5 border-t border-border pt-3 text-[14px] leading-6" data-testid="sub-owed">
      {running ? (
        <p>{t("owedNext", { amount: fmt.money(amount) })}</p>
      ) : bank ? (
        <>
          <p>{t("owedTransfer", { amount: fmt.money(amount) })}</p>
          <p className="text-[13px] text-muted-foreground">{bank.name} · {bank.account_name}</p>
          <p className="flex flex-wrap items-center gap-2">
            <bdi dir="ltr" className="font-latin font-bold tabular-nums" data-testid="sub-owed-iban">{formatIban(bank.iban)}</bdi>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard?.writeText(bank.iban).then(() => setCopied(true), () => setCopied(false));
              }}
            >
              {copied ? <Check /> : <Copy />} {t(copied ? "copied" : "copyIban")}
            </Button>
          </p>
        </>
      ) : (
        <p>{t("owedContact", { amount: fmt.money(amount) })}</p>
      )}
    </div>
  );
}

/** approved deductions per maintenance request sent to him (his declined item says it was taken) */
function takenByForward(agreements: { backcharges?: { amount: number; vat?: number; status: string; forward_id?: string | null; invoice?: string | null }[] }[]): Record<string, Taken> {
  const out: Record<string, Taken> = {};
  for (const g of agreements) for (const b of g.backcharges ?? []) if (b.status === "approved" && b.forward_id) {
    const o = out[b.forward_id] ?? { amount: 0, vat: 0, invoice: null };
    out[b.forward_id] = { amount: o.amount + b.amount, vat: o.vat + (b.vat ?? 0), invoice: o.invoice ?? b.invoice ?? null };
  }
  return out;
}
