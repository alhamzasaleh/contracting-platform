"use client";
import { Rights } from "@/components/rights";
import { Download } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { SubDues, useSubDueWhen } from "@/components/subcontractors/sub-dues";
import { dueOfWork } from "@/lib/items/subcontractor";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { PortalHero } from "@/components/portal/portal-view";
import { Badge } from "@/components/ui/badge";
import { lastValidDay } from "@/lib/contracts";
import type { SubPortalData } from "@/lib/sub-portal";
import { cn } from "@/lib/utils";

/** The subcontractor's own page: his projects, the work recorded for him, his payments and his balance. */
export function SubPortalView({ data, logoUrl, token }: { data: SubPortalData; logoUrl: string | null; token: string }) {
  const t = useTranslations("subPage");
  const ts = useTranslations("subs");
  const { fmt } = useFormatter();
  const dueWhen = useSubDueWhen();
  const base = `/s/${encodeURIComponent(data.subcontractor.number)}/${token}`;
  const org = { ...data.org, cr_number: null, vat_number: null, city: null, address: null, signatory_name: null, signatory_title: null, logo_path: null };
  const tot = data.statement.totals;
  return (
    <main className="min-h-dvh bg-background pb-10">
      <PortalHero org={org} logoUrl={logoUrl} clientName={data.subcontractor.name} intro={t("intro")} number={data.subcontractor.number} />
      <div className="relative z-10 mx-auto -mt-6 grid max-w-[880px] gap-4 px-4 [&>*]:min-w-0">
        <section className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3 rounded-3xl border border-border bg-surface p-5 shadow-sm">
          <Stat label={t("projects")} value={fmt.number(data.agreements.length)} />
          <Stat label={ts(data.agreements.length > 0 && data.agreements.every((g) => g.schedule === "stages") ? "earnedDueOwn" : "earnedOwn")} value={fmt.money(tot.earned)} />
          <Stat label={ts("paidOwn")} value={fmt.money(tot.paid)} />
          <Stat label={tot.balance < 0 ? ts("paidAheadOwn") : ts("dueOwn")} value={fmt.money(Math.abs(tot.balance))} strong />
        </section>
        <div className="flex flex-wrap justify-center gap-4 print:hidden">
          <Link href={`${base}/statement`} target="_blank" className="inline-flex items-center gap-2 text-[14px] font-semibold text-primary hover:underline pointer-coarse:min-h-11">
            {ts("statement")}
          </Link>
          <a href={`${base}/pdf/statement`} className="inline-flex items-center gap-2 text-[14px] font-semibold text-primary hover:underline pointer-coarse:min-h-11">
            <Download className="size-4" /> {t("statementPdf")}
          </a>
        </div>
        {data.agreements.length === 0 ? (
          <p className="rounded-3xl border border-border bg-surface p-5 text-[14px] text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="grid gap-3">
            {data.agreements.map((g) => {
              const agreed = g.agreed;
              const earned = g.work.reduce((a, w) => a + w.amount, 0);
              const paid = g.payments.reduce((a, p) => a + p.amount, 0);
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
                  <div className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
                    <Stat label={ts("agreed")} value={fmt.money(agreed)} note={g.words.value ? t(g.words.value === "due" ? "valueVatDue" : "valueVatInc") : undefined} testId="sub-agreed" />
                    <Stat label={ts(g.schedule === "stages" ? "earnedDueOwn" : "earnedOwn")} value={fmt.money(earned)} />
                    <Stat label={ts("paidOwn")} value={fmt.money(paid)} />
                    <Stat label={earned - paid < 0 ? ts("paidAheadOwn") : ts("dueOwn")} value={fmt.money(Math.abs(earned - paid))} strong />
                  </div>
                  {g.dues && g.dues.length > 0 && <SubDues dues={g.dues} paid={paid} own />}
                  {(g.work.length > 0 || g.payments.length > 0 || (g.voids?.length ?? 0) > 0) && (
                    <ul className="grid gap-1 text-[12px]">
                      {[...g.work.map((w, i) => ({ key: `w${i}`, date: w.work_date, kind: "work" as const, w, due: dueSeq[i] == null ? null : g.dues!.find((d) => d.seq === dueSeq[i]) ?? null })), ...g.payments.map((p) => ({ key: p.number, date: p.paid_on, kind: "pay" as const, p })), ...(g.voids ?? []).map((v) => ({ key: v.number, date: v.paid_on, kind: "void" as const, v }))]
                        .sort((a, b) => (a.date < b.date ? 1 : -1))
                        .map((e) => (
                          <li key={e.key} className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-1">
                            <span>
                              {fmt.date(e.date)} ·{" "}
                              {e.kind === "void" ? (
                                <>
                                  <DocNo>{e.v.number}</DocNo>{" "}
                                  <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger" data-testid="voucher-cancelled">{ts("cancelled")}</span>
                                  <span className="block text-muted-foreground">{ts("cancelledOn", { date: fmt.date(e.v.cancelled_at) })}</span>
                                </>
                              ) : e.kind === "work" ? (
                                e.due ? ts("dueWork", { seq: e.due.seq, when: dueWhen(e.due) }) : e.w.quantity_m2 != null ? ts("workM2", { n: fmt.number(e.w.quantity_m2, 1) }) : ts("workPct", { n: fmt.number(e.w.percent ?? 0, 0) })
                              ) : (
                                <>
                                  {ts(`method_${e.p.method}` as "method_cash")} ·{" "}
                                  <Link href={`${base}/voucher/${encodeURIComponent(e.p.number)}`} target="_blank" className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                                    <DocNo>{e.p.number}</DocNo>
                                  </Link>
                                  {e.p.proof && (
                                    <>
                                      {" · "}
                                      <a href={`${base}/proof/${encodeURIComponent(e.p.number)}`} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" data-testid="sub-proof">
                                        {ts("proofOpen")}
                                      </a>
                                    </>
                                  )}
                                </>
                              )}
                            </span>
                            <span className={cn("shrink-0 font-latin whitespace-nowrap tabular-nums", e.kind === "void" && "text-muted-foreground line-through")}>
                              {e.kind === "pay" ? "−\u00a0" : e.kind === "work" ? "+\u00a0" : ""}
                              {fmt.money(e.kind === "pay" ? e.p.amount : e.kind === "void" ? e.v.amount : e.w.amount)}
                            </span>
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
      {note && <span className="text-[11px] text-muted-foreground">{note}</span>}
    </div>
  );
}
