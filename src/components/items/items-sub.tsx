"use client";
/**
 * Who supplies and installs an items quote, and how we pay him (owner, Dec 2026: the cameras quote
 * went out with no subcontractor). He is picked from the service's subcontractors (or any other), or
 * added from his own quote as read; his payments are tied to the order's stages — read from his
 * quote, else the client's percentages. The database checks the same rules on save.
 */
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { NumberInput } from "@/components/forms/form-kit";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-action";
import { NativeSelect } from "@/components/ui/native-select";
import type { ItemsSubChoice } from "@/lib/data/items";
import { SUPPLY_STAGE, type OrderEvent } from "@/lib/items";
import { defaultSubTerms, sortSubTerms, subDueAmounts, subTermsProblems, type SubStage, type SubTerm } from "@/lib/items/subcontractor";
import { toNumber } from "@/lib/validation/numbers";
import { cn, iso } from "@/lib/utils";

/** the subcontractor chosen: one on file, or a new one from his quote (added on save) */
export type SubPick = { id: string } | { new: { name: string; vat: string | null; cr: string | null } } | null;
/** what reading his quote said about him */
export type SubIssuer = { name: string | null; vat: string | null; cr: string | null; id: string | null; how: "vat" | "cr" | "name" | "nameTaken" | "crTaken" | "nameTwice" | null };

export function ItemsSubCard({
  subs, stages, pick, onPick, terms, onTerms, issuer, termsUnclear, payments, stopped = false, part = "all", bare = false, order = false, value: valueOf, clientAdvance, supply = false, notice = null,
}: {
  subs: ItemsSubChoice[];
  stages: SubStage[];
  pick: SubPick;
  onPick: (p: SubPick) => void;
  /** null = his payments follow the client's percentages */
  terms: SubTerm[] | null;
  onTerms: (t: SubTerm[] | null) => void;
  issuer: SubIssuer | null;
  termsUnclear: boolean;
  /** the client's payments (the default copy) */
  payments: { percent: number; event: OrderEvent }[];
  /** the quote's subcontractor was stopped since it was saved */
  stopped?: boolean;
  /** the editor shows «who» at its top and «his payments» after the client's (Sara, Dec 2026) */
  part?: "all" | "pick" | "pay";
  /** inside a dialog: no card frame and title of its own */
  bare?: boolean;
  /** an order already accepted (linking him now): never «it can't go out» */
  order?: boolean;
  /** his agreement's value for the one picked (`subAgreementValue`): each payment's amount beside its share */
  value?: (subVat: boolean) => number;
  /** the client's advance (with VAT), said beside his */
  clientAdvance?: number | null;
  /** a supply-only quote: «مقاول التوريد» */
  supply?: boolean;
  /** what switching the quote's type did to his payments, said inside his card (Sara, round 2) */
  notice?: string | null;
}) {
  const t = useTranslations("items");
  const { fmt } = useFormatter();
  const value = !pick ? "" : "new" in pick ? "new" : pick.id;
  const own = subs.filter((s) => s.onService);
  const others = subs.filter((s) => !s.onService);
  const shown = terms ?? defaultSubTerms(payments, stages);
  const problems = terms ? subTermsProblems(terms, stages) : [];
  const sum = (terms ?? []).reduce((s, x) => s + (x.percent || 0), 0);
  // «توريد فقط»: the one delivery reads «when the client receives the items» (Sara, Dec 2026)
  const whenText = (x: SubTerm) => (x.event === "signing" ? t("subOnSigning") : x.stage === SUPPLY_STAGE ? t("subOnReceipt") : t("subOnStage", { stage: iso(x.stage) }));
  const whenValue = (x: SubTerm) => (x.event === "signing" ? "signing" : `s:${x.stage}`);
  // a row whose moment changes moves to its place in the stages' order: never «sort them yourself» (Sara, Dec 2026)
  const setRow = (i: number, p: Partial<{ percent: number; when: string }>) => {
    const rows = (terms ?? []).map((x, j): SubTerm => {
      if (j !== i) return x;
      const percent = p.percent ?? x.percent;
      const when = p.when ?? whenValue(x);
      return when === "signing" ? { percent, event: "signing" } : { percent, event: "stage", stage: when.slice(2) };
    });
    onTerms(p.when ? sortSubTerms(rows, stages) : rows);
  };
  const pct = (x: number) => fmt.number(x, Number.isInteger(x) ? 0 : 2);
  // what we pay him, for the one picked: each payment's amount as his schedule will hold it
  const picked = !pick ? null : "new" in pick ? { vat: !!pick.new.vat } : subs.find((x) => x.id === pick.id) ?? null;
  const total = valueOf && picked ? valueOf(picked.vat) : null;
  const amounts = total != null ? subDueAmounts(total, shown) : null;
  const amountOf = (i: number) => (amounts && !problems.includes("sum") ? amounts[i] : null);
  const advance = shown[0]?.event === "signing" ? amountOf(0) : null;

  const pickPart = (
    <>
      <Field id="i-sub" label={t("subPick")}>
        <NativeSelect
          id="i-sub"
          value={value}
          onChange={(e) => {
            const v = e.target.value;
            if (!v) onPick(null);
            else if (v === "new" && issuer?.name) onPick({ new: { name: issuer.name, vat: issuer.vat, cr: issuer.cr } });
            else onPick({ id: v });
          }}
          data-testid="items-sub-pick"
        >
          {/* «none» isn't a choice once one is picked: an items quote without one can't go out */}
          {!pick && <option value="">{t("subNone")}</option>}
          {issuer?.name && !issuer.id && !issuer.how?.endsWith("Taken") && issuer.how !== "nameTwice" && <option value="new">{t("subNewFromQuote", { name: issuer.name })}</option>}
          {own.length > 0 && (
            <optgroup label={t("subOfService")}>
              {own.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label={t("subOthers")}>
              {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </optgroup>
          )}
        </NativeSelect>
      </Field>
      {issuer?.name && (
        <p className={cn("rounded-xl px-3 py-2 text-[12px]", issuer.how === "nameTaken" || issuer.how === "crTaken" || issuer.how === "nameTwice" ? "bg-warning-soft" : "bg-surface-sunken text-foreground")} data-testid="items-sub-issuer">
          {issuer.how === "nameTaken" || issuer.how === "crTaken" || issuer.how === "nameTwice"
            ? t(issuer.how === "nameTwice" ? "subIssuerNameTwice" : issuer.how === "crTaken" ? "subIssuerCrTaken" : "subIssuerNameTaken", { name: issuer.name })
            : issuer.id
              ? t("subIssuerOnFile", { name: issuer.name })
              : t(issuer.vat ? "subIssuerNewVat" : "subIssuerNew", { name: issuer.name, vat: issuer.vat ?? "" })}
        </p>
      )}
      {stopped && <p className="text-[12px] text-warning" data-testid="items-sub-stopped">{t("subStopped")}</p>}
      {!pick && !order && <p className="text-[12px] text-warning" data-testid="items-sub-missing">{t("subMissing")}</p>}
    </>
  );

  const payPart = pick && (
        <div className="grid gap-2" data-testid="items-sub-pay">
          <p className="text-[13px] font-bold">{t("subPayTitle")}</p>
          {total != null && <p className="text-[12px] text-muted-foreground" data-testid="items-sub-value">{t("subValue", { amount: fmt.money(total) })}</p>}
          {termsUnclear && <p className="text-[12px] text-warning" data-testid="items-sub-terms-unclear">{t("subTermsUnclear")}</p>}
          {notice && <p className="text-[12px] text-warning" data-testid="items-sub-terms-back">{notice}</p>}
          {!terms ? (
            <>
              <p className="text-[12px] text-muted-foreground">{t("subPayLikeClient")}</p>
              <ul className="grid gap-1 text-[13px]" data-testid="items-sub-terms-default">
                {shown.map((x, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-x-2 border-t border-border/60 pt-1">
                    <span>{whenText(x)}</span>
                    <span className="font-latin whitespace-nowrap tabular-nums">
                      {pct(x.percent)}%{amountOf(i) != null && <span className="text-muted-foreground"> · {fmt.money(amountOf(i)!)}</span>}
                    </span>
                  </li>
                ))}
              </ul>
              <Button type="button" variant="secondary" size="sm" className="justify-self-start" onClick={() => onTerms(shown.map((x) => ({ ...x })))} data-testid="items-sub-terms-edit">
                {t("subPayEdit")}
              </Button>
            </>
          ) : (
            <>
              <ul className="grid gap-2">
                {terms.map((x, i) => (
                  // stacked on a phone, so the stage's name is never cut (Sara, Dec 2026)
                  <li key={i} className="field-row grid grid-cols-1 gap-2 min-[400px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" data-testid="items-sub-term">
                    <Field id={`st-${i}-p`} label={t("payPercent")} hint={amountOf(i) != null ? fmt.money(amountOf(i)!) : undefined}>
                      <NumberInput
                        // rows reorder when one is added: the field follows its row's stage
                        key={whenValue(x)}
                        id={`st-${i}-p`}
                        defaultValue={x.percent}
                        suffix="%"
                        onChange={(e) => {
                          const v = toNumber(e.target.value);
                          if (typeof v === "number" && v > 100) e.target.value = "100";
                          setRow(i, { percent: typeof v === "number" ? Math.min(100, Math.max(0, v)) : 0 });
                        }}
                      />
                    </Field>
                    <Field
                      id={`st-${i}-w`}
                      label={t("payWhen")}
                      action={terms.length > 1 ? <IconButton label={t("removePayment")} onClick={() => onTerms(terms.filter((_, j) => j !== i))} className="size-9 text-danger"><Trash2 /></IconButton> : undefined}
                    >
                      <NativeSelect id={`st-${i}-w`} value={whenValue(x)} onChange={(e) => setRow(i, { when: e.target.value })}>
                        <option value="signing">{t("subOnSigning")}</option>
                        {stages.map((s) => <option key={s.name} value={`s:${s.name}`}>{s.name === SUPPLY_STAGE ? t("subOnReceipt") : t("subOnStage", { stage: s.name })}</option>)}
                      </NativeSelect>
                    </Field>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  {terms.length < 12 && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={sum >= 100 - 0.005}
                      title={sum >= 100 - 0.005 ? t("paySumFull") : undefined}
                      onClick={() => {
                        const used = new Set(terms.map(whenValue));
                        const next = stages.find((s) => !used.has(`s:${s.name}`));
                        const left = Math.round(Math.max(0, 100 - sum) * 100) / 100;
                        // placed in the stages' order (the advance first), never at the end out of order
                        const rank = (x: SubTerm) => (x.event === "signing" ? 0 : stages.findIndex((s) => s.name === x.stage) + 1);
                        const added: SubTerm = next ? { percent: left, event: "stage", stage: next.name } : { percent: left, event: "signing" };
                        onTerms([...terms, added].sort((a, b) => rank(a) - rank(b)));
                      }}
                      data-testid="items-sub-term-add"
                    >
                      <Plus className="size-4" /> {t("addPayment")}
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="sm" onClick={() => onTerms(null)} data-testid="items-sub-terms-reset">
                    {t("subPayBackToClient")}
                  </Button>
                </div>
                <span className={cn("text-[12px]", problems.includes("sum") ? "text-danger" : "text-muted-foreground")}>
                  {t(problems.includes("sum") ? "paySum" : "paySumOk", { n: pct(Math.round(sum * 100) / 100) })}
                </span>
              </div>
              {problems.some((p) => p !== "sum") && (
                <p className="text-[12px] text-danger" data-testid="items-sub-terms-problem">{t(problems.includes("decimals") ? "subTermsDecimals" : problems.includes("order") ? "subTermsOrder" : "subTermsBad")}</p>
              )}
            </>
          )}
          {/* the owner's choice: his advance falls due with the client's acceptance, before the client pays his (said, Sara) */}
          {shown[0]?.event === "signing" && (
            <p className="text-[12px] text-muted-foreground" data-testid="items-sub-advance">
              {advance != null && clientAdvance != null ? t("subAdvanceVs", { client: fmt.money(clientAdvance), sub: fmt.money(advance) }) : t("subAdvanceWhen")}
            </p>
          )}
        </div>
  );

  if (part === "pick") return <section className="grid gap-3 rounded-2xl border border-border bg-surface p-4" data-testid="items-sub"><p className="text-[14px] font-bold">{t(supply ? "subTitleSupply" : "subTitle")}</p>{pickPart}</section>;
  if (part === "pay") return payPart ? <section className="grid gap-3 rounded-2xl border border-border bg-surface p-4" data-testid="items-sub-pay-card">{payPart}</section> : null;
  if (bare) return <div className="grid gap-3" data-testid="items-sub">{pickPart}{payPart}</div>;
  return (
    <section className="grid gap-3 rounded-2xl border border-border bg-surface p-4" data-testid="items-sub">
      <p className="text-[14px] font-bold">{t(supply ? "subTitleSupply" : "subTitle")}</p>
      {pickPart}
      {payPart}
    </section>
  );
}
