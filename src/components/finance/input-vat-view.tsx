"use client";
import { Download, Lock, Receipt, Unlock } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog, NumberInput, useActionRunner, useListSep } from "@/components/forms/form-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import type { InputVatData } from "@/lib/data/input-vat";
import type { VatSummaryPeriod } from "@/lib/finance/input-vat";
import { toNumber } from "@/lib/validation/numbers";

export type InputVatActions = {
  close?: (i: { period: string; amount: number; on: string; note: string | null }) => Promise<ActionResult>;
  reopen?: (i: { id: string }) => Promise<ActionResult>;
};

/**
 * «ضريبة المشتريات» (owner, Dec 2026 — «keep it simple»): what each project is expected to get back, the
 * total per quarter, and «حصّلتها» to close a quarter (its recovered tax that had been carried as cost
 * lowers the projects' cost). The accountant's detail is the CSV.
 */
export function InputVatView({ data, actions, base = "" }: { data: InputVatData; actions?: InputVatActions; base?: string }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [closing, setClosing] = React.useState<VatSummaryPeriod | null>(null);
  const [reopening, setReopening] = React.useState<VatSummaryPeriod | null>(null);
  const sep = useListSep();
  const quarter = (period: string) => t("vatQuarter", { q: Math.floor((Number(period.slice(5, 7)) - 1) / 3) + 1, y: period.slice(0, 4) });
  if (!data.periods.length && !data.noNumber && !data.noInvoice.count && !data.beforeReg) return <EmptyState icon={<Receipt />} title={t("vatEmptyTitle")} description={t("vatEmptyBody")} />;
  return (
    <div className="grid min-w-0 gap-5 [&>*]:min-w-0" data-testid="input-vat">
      <section className="grid gap-3 min-[360px]:grid-cols-2">
        <div className="rounded-2xl border border-border bg-surface p-4">
          <p className="text-[13px] text-muted-foreground">{t("vatOpen")}</p>
          <p className="font-latin text-[20px] font-extrabold tabular-nums text-primary">{fmt.money(data.open)}</p>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-4">
          <p className="text-[13px] text-muted-foreground">{t("vatRecovered")}</p>
          <p className="font-latin text-[20px] font-extrabold tabular-nums">{fmt.money(data.recovered)}</p>
        </div>
      </section>
      <p className="text-[12px] text-muted-foreground">{t("vatScope")}</p>
      {data.noNumber > 0 && <p className="rounded-xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="vat-no-number">{t("vatNoNumber", { amount: fmt.money(data.noNumber) })}</p>}
      {/* his credit notes expected and not in: seen on the tab itself, before any closing (Sara, 5ج-2) */}
      {data.creditsDue && data.creditsDue.vat > 0.005 && (
        <p className="rounded-xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="vat-credits-due">
          {t("vatCreditsDue", { amount: fmt.money(data.creditsDue.vat) })} <SubNames subs={data.creditsDue.subs} base={base} />
        </p>
      )}
      {data.noInvoice.count > 0 && (
        <div className="rounded-xl bg-warning-soft px-4 py-2 text-[13px]" data-testid="vat-no-invoice">
          <p>{t("vatNoInvoice", { amount: fmt.money(data.noInvoice.amount), count: data.noInvoice.count })}</p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {data.noInvoice.subs.map((x) => (
              <li key={x.number}>
                {x.href ? (
                  <Link href={`${base}${x.href}`} className="font-semibold text-foreground underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                    {x.name}
                  </Link>
                ) : (
                  <span className="font-semibold">{x.name}</span>
                )}{" "}
                <span className="text-muted-foreground">
                  <DocNo>{x.number}</DocNo>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.beforeReg > 0 && <p className="rounded-xl border border-border bg-surface px-4 py-2 text-[13px] text-muted-foreground" data-testid="vat-before-reg">{t("vatBeforeReg", { amount: fmt.money(data.beforeReg) })}</p>}

      <section className="grid gap-2 rounded-2xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold">{t("vatPeriods")}</h2>
          {/* the real file only (a preview has no data behind it) */}
          {!base && (
            <Button asChild size="sm" variant="secondary">
              <a href="/api/reports/input-vat" download>
                <Download /> {t("vatCsv")}
              </a>
            </Button>
          )}
        </div>
        <ul className="grid gap-2">
          {data.periods.map((p) => (
            <li key={p.period} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-[14px]" data-testid="vat-period">
              <span className="min-w-0">
                <span className="font-semibold">{quarter(p.period)}</span>
                {p.closed ? (
                  <span className="ms-2 text-[13px] text-muted-foreground">{t("vatClosedLine", { amount: fmt.money(p.closed.recovered), date: fmt.date(p.closed.recovered_on) })}</span>
                ) : null}
                {p.subs > 0 && <span className="block text-[12px] text-muted-foreground" data-testid="vat-subs-part">{t("vatSubsPart", { amount: fmt.money(p.subs) })}</span>}
                {p.credits < 0 && (
                  <span className="block text-[12px] text-muted-foreground" data-testid="vat-credits-part">
                    {t("vatCreditsPart", { amount: fmt.money(-p.credits) })} <SubNames subs={p.creditSubs} base={base} />
                  </span>
                )}
                {p.review > 0 && (
                  <span className="block text-[12px]" data-testid="vat-review">
                    <span className="font-semibold text-warning">{t("vatReviewLine", { count: p.review })}</span>{" "}
                    {p.reviewSubs.map((x, i) => (
                      <React.Fragment key={x.number}>
                        {i > 0 && sep}
                        {x.href ? (
                          <Link href={`${base}${x.href}`} className="text-foreground underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{x.name}</Link>
                        ) : (
                          x.name
                        )}
                      </React.Fragment>
                    ))}
                  </span>
                )}
                {p.late > 0 && <span className="block text-[12px] text-muted-foreground">{t("vatLate", { amount: fmt.money(p.late) })}</span>}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-latin font-bold tabular-nums">{fmt.money(p.amount)}</span>
                {p.closed ? (
                  <>
                    <Badge tone="success">
                      <Lock className="size-3" aria-hidden /> {t("vatClosed")}
                    </Badge>
                    {data.canManage && actions?.reopen && (
                      <Button size="sm" variant="ghost" onClick={() => setReopening(p)}>
                        <Unlock /> {t("vatReopen")}
                      </Button>
                    )}
                  </>
                ) : p.canClose ? (
                  data.canManage && actions?.close && (
                    <Button size="sm" onClick={() => setClosing(p)} data-testid="vat-close">
                      {t("vatGotIt")}
                    </Button>
                  )
                ) : (
                  <Badge>{t("vatQuarterRunning")}</Badge>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {data.projects.length > 0 && (
        <section className="grid gap-2 rounded-2xl border border-border bg-surface p-4">
          <h2 className="text-[16px] font-bold">{t("vatProjects")}</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pe-3 text-start font-semibold">{t("vatProject")}</th>
                  <th className="py-2 ps-3 text-end font-semibold">{t("vatOpen")}</th>
                  <th className="py-2 ps-3 text-end font-semibold">{t("vatRecovered")}</th>
                </tr>
              </thead>
              <tbody>
                {data.projects.map((p) => (
                  <tr key={p.key || "stock"} className="border-b border-border/60" data-testid="vat-project">
                    <td className="py-2 pe-3">
                      {p.number ? (
                        <>
                          {p.href ? (
                            <Link href={`${base}${p.href}`} className="text-primary hover:underline">
                              <DocNo>{p.number}</DocNo>
                            </Link>
                          ) : (
                            <DocNo>{p.number}</DocNo>
                          )}
                          {p.client && <span className="text-muted-foreground"> · {p.client}</span>}
                        </>
                      ) : (
                        t("vatStock")
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2 ps-3 text-end font-latin tabular-nums">{fmt.money(p.open)}</td>
                    <td className="whitespace-nowrap py-2 ps-3 text-end font-latin tabular-nums">{fmt.money(p.recovered)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {reopening?.closed && actions?.reopen && (
        <FormDialog
          open
          onOpenChange={(v) => !v && setReopening(null)}
          title={t("vatReopenTitle", { quarter: quarter(reopening.period) })}
          description={t("vatReopenConfirm")}
          submitLabel={t("vatReopen")}
          cancelLabel={t("back")}
          pending={pending}
          onSubmit={() => run(() => actions.reopen!({ id: reopening.closed!.id }), { onSuccess: () => setReopening(null) })}
        >
          {null}
        </FormDialog>
      )}
      {closing && actions?.close && <CloseDialog period={closing} label={quarter(closing.period)} today={data.today} creditsDue={data.creditsDue} base={base} onClose={() => setClosing(null)} submit={actions.close} />}
    </div>
  );
}

function CloseDialog({ period, label, today, creditsDue, base, onClose, submit }: { period: VatSummaryPeriod; label: string; today: string; /** subcontractors' credit notes expected and not in (piece 5ج-2): warned, never blocking */ creditsDue?: InputVatData["creditsDue"]; base: string; onClose: () => void; submit: NonNullable<InputVatActions["close"]> }) {
  const t = useTranslations("finance");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [amount, setAmount] = React.useState(String(period.amount));
  const [on, setOn] = React.useState(today);
  const [note, setNote] = React.useState("");
  const parsed = toNumber(amount);
  const num = typeof parsed === "number" && parsed >= 0 ? parsed : null;
  const [tried, setTried] = React.useState(false);
  // a zero closes the quarter with nothing back: asked twice, never by an empty field
  const [zeroOk, setZeroOk] = React.useState(false);
  const amountError = tried && num == null ? t("vatAmountInvalid") : num != null && num > period.amount + 0.005 ? t("vatTooMuchHint") : num === 0 && zeroOk ? t("vatZeroConfirm") : undefined;
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("vatCloseTitle", { quarter: label })}
      description={t("vatCloseHint", { amount: fmt.money(period.amount) })}
      submitLabel={t("vatCloseQuarter")}
      pending={pending}
      onSubmit={() => {
        setTried(true);
        if (num == null || num > period.amount + 0.005) return;
        if (num === 0 && !zeroOk) return setZeroOk(true);
        run(() => submit({ period: period.period, amount: num, on, note: note.trim() || null }), { onSuccess: onClose });
      }}
    >
      <div className="field-row grid gap-4 sm:grid-cols-2">
        <Field id="vat-a" label={t("vatAmountBack")} error={amountError}>
          <NumberInput value={amount} onChange={(e) => { setAmount(e.target.value); setZeroOk(false); setTried(false); }} />
        </Field>
        <Field id="vat-d" label={t("date")}>
          <Input type="date" value={on} max={today} onChange={(e) => setOn(e.target.value)} />
        </Field>
      </div>
      {period.subs > 0 && <p className="text-[13px] text-muted-foreground" data-testid="vat-close-locks">{t("vatCloseLocks", { amount: fmt.money(period.subs) })}</p>}
      {period.review > 0 && <p className="rounded-xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="vat-close-review">{t("vatCloseReview", { count: period.review })}</p>}
      {creditsDue && creditsDue.vat > 0.005 && (
        <p className="rounded-xl bg-warning-soft px-3 py-2 text-[13px]" data-testid="vat-close-credits">
          {t("vatCloseCredits", { amount: fmt.money(creditsDue.vat) })} <SubNames subs={creditsDue.subs} base={base} />
        </p>
      )}
      <Field id="vat-n" label={t("vatNote")} optional={t("optional")}>
        <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** subcontractors named, each a link to his page when the viewer may open it (Sara, 5ج-2) */
function SubNames({ subs, base }: { subs: { number: string; name: string; href?: string | null }[]; base: string }) {
  const t = useTranslations("finance");
  return (
    <>
      {subs.map((x, i) => (
        <React.Fragment key={x.number}>
          {i > 0 && t("vatNameSep")}
          {x.href ? (
            <Link href={`${base}${x.href}`} className="font-semibold text-foreground underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{x.name}</Link>
          ) : (
            <span className="font-semibold">{x.name}</span>
          )}
        </React.Fragment>
      ))}
    </>
  );
}
