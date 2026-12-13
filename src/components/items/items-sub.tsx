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
import type { OrderEvent } from "@/lib/items";
import { defaultSubTerms, subTermsProblems, type SubStage, type SubTerm } from "@/lib/items/subcontractor";
import { toNumber } from "@/lib/validation/numbers";
import { cn, iso } from "@/lib/utils";

/** the subcontractor chosen: one on file, or a new one from his quote (added on save) */
export type SubPick = { id: string } | { new: { name: string; vat: string | null; cr: string | null } } | null;
/** what reading his quote said about him */
export type SubIssuer = { name: string | null; vat: string | null; cr: string | null; id: string | null; how: "vat" | "cr" | "name" | "nameTaken" | null };

export function ItemsSubCard({
  subs, stages, pick, onPick, terms, onTerms, issuer, termsUnclear, payments, stopped = false,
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
}) {
  const t = useTranslations("items");
  const { fmt } = useFormatter();
  const value = !pick ? "" : "new" in pick ? "new" : pick.id;
  const own = subs.filter((s) => s.onService);
  const others = subs.filter((s) => !s.onService);
  const shown = terms ?? defaultSubTerms(payments, stages);
  const problems = terms ? subTermsProblems(terms, stages) : [];
  const sum = (terms ?? []).reduce((s, x) => s + (x.percent || 0), 0);
  const whenText = (x: SubTerm) => (x.event === "signing" ? t("subOnSigning") : t("subOnStage", { stage: iso(x.stage) }));
  const whenValue = (x: SubTerm) => (x.event === "signing" ? "signing" : `s:${x.stage}`);
  const setRow = (i: number, p: Partial<{ percent: number; when: string }>) =>
    onTerms(
      (terms ?? []).map((x, j) => {
        if (j !== i) return x;
        const percent = p.percent ?? x.percent;
        const when = p.when ?? whenValue(x);
        return when === "signing" ? { percent, event: "signing" } : { percent, event: "stage", stage: when.slice(2) };
      }),
    );
  const pct = (x: number) => fmt.number(x, Number.isInteger(x) ? 0 : 2);

  return (
    <section className="grid gap-3 rounded-2xl border border-border bg-surface p-4" data-testid="items-sub">
      <p className="text-[14px] font-bold">{t("subTitle")}</p>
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
          {issuer?.name && !issuer.id && <option value="new">{t("subNewFromQuote", { name: issuer.name })}</option>}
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
        <p className={cn("rounded-xl px-3 py-2 text-[12px]", issuer.how === "nameTaken" ? "bg-warning-soft" : "bg-primary/10 text-primary")} data-testid="items-sub-issuer">
          {issuer.how === "nameTaken"
            ? t("subIssuerNameTaken", { name: issuer.name })
            : issuer.id
              ? t("subIssuerOnFile", { name: issuer.name })
              : t(issuer.vat ? "subIssuerNewVat" : "subIssuerNew", { name: issuer.name, vat: issuer.vat ?? "" })}
        </p>
      )}
      {stopped && <p className="text-[12px] text-warning" data-testid="items-sub-stopped">{t("subStopped")}</p>}
      {!pick && <p className="text-[12px] text-warning" data-testid="items-sub-missing">{t("subMissing")}</p>}

      {pick && (
        <div className="grid gap-2">
          <p className="text-[13px] font-bold">{t("subPayTitle")}</p>
          {termsUnclear && <p className="text-[12px] text-warning" data-testid="items-sub-terms-unclear">{t("subTermsUnclear")}</p>}
          {!terms ? (
            <>
              <p className="text-[12px] text-muted-foreground">{t("subPayLikeClient")}</p>
              <ul className="grid gap-1 text-[13px]" data-testid="items-sub-terms-default">
                {shown.map((x, i) => (
                  <li key={i} className="flex justify-between gap-2 border-t border-border/60 pt-1">
                    <span>{whenText(x)}</span>
                    <span className="font-latin tabular-nums">{pct(x.percent)}%</span>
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
                  <li key={i} className="field-row grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2" data-testid="items-sub-term">
                    <Field id={`st-${i}-p`} label={t("payPercent")}>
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
                        {stages.map((s) => <option key={s.name} value={`s:${s.name}`}>{t("subOnStage", { stage: s.name })}</option>)}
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
                <p className="text-[12px] text-danger" data-testid="items-sub-terms-problem">{t(problems.includes("order") ? "subTermsOrder" : "subTermsBad")}</p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
