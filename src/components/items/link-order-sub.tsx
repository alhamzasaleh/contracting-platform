"use client";
/**
 * Linking the subcontractor of an order the client accepted without one (owner, Dec 2026 —
 * Q-2026-005). One button and its dialog, on the quote page and in the project file (Sara: one tap,
 * where the need is shown), with his agreement's value and what falls due at once. On an offer that
 * is out and not answered yet (`link.accepted` false) the same dialog links or changes him as internal
 * work: no new version, nothing to the client; his agreement opens when the client accepts.
 */
import { useTranslations } from "next-intl";
import * as React from "react";
import { useFormatter } from "@/components/formatter-provider";
import { FormDialog, useActionRunner } from "@/components/forms/form-kit";
import { ItemsSubCard, type SubPick } from "@/components/items/items-sub";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/actions";
import type { OrderLink } from "@/lib/data/items";
import { defaultSubTerms, subAgreementValue, subDueAmounts, subTermsProblems, type SubTerm } from "@/lib/items/subcontractor";

export function LinkOrderSub({ link, linkSub, variant = "primary", size = "sm", className, testId = "order-link-sub" }: {
  link: OrderLink; linkSub?: (i: Record<string, unknown>) => Promise<ActionResult>; variant?: "primary" | "secondary"; size?: "sm" | "md" | "lg"; className?: string; testId?: string;
}) {
  const t = useTranslations("quotes");
  const { fmt } = useFormatter();
  const { run, pending } = useActionRunner();
  const [open, setOpen] = React.useState(false);
  const [pick, setPick] = React.useState<SubPick>(link.current ? { id: link.current.id } : null);
  const [terms, setTerms] = React.useState<SubTerm[] | null>(link.current?.terms ?? null);
  const label = link.current ? t("offerChangeSub") : t("orderLinkSub");
  const termsOk = !terms || subTermsProblems(terms, link.stages).length === 0;
  const value = (subVat: boolean) => subAgreementValue({ cost: link.cost, vatPercent: link.vatPercent, subVat, markedCost: link.markedCost });
  const picked = !pick ? null : "new" in pick ? { vat: !!pick.new.vat } : link.subs.find((x) => x.id === pick.id) ?? null;
  // what falls due the moment he is linked: the advance and the stages already received
  const shown = terms ?? defaultSubTerms(link.payments, link.stages);
  const total = picked ? value(picked.vat) : null;
  const dueNow = total != null && termsOk && link.accepted
    ? subDueAmounts(total, shown).reduce((a, x, i) => (shown[i].event === "signing" || link.received.includes((shown[i] as { stage: string }).stage) ? a + x : a), 0)
    : null;
  return (
    <>
      <Button size={size} variant={variant} className={className} onClick={() => setOpen(true)} data-testid={testId}>{label}</Button>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={label}
        description={link.accepted ? t("orderLinkSubAccepted") : t("offerLinkSubHint")}
        pending={pending}
        wide
        submitDisabled={!pick || !termsOk}
        onSubmit={() => {
          if (!pick || !termsOk) return;
          run(linkSub && (() => linkSub({ quote_id: link.quoteId, subcontractor: pick, sub_terms: terms })), { onSuccess: () => setOpen(false) });
        }}
      >
        <ItemsSubCard
          subs={link.subs} stages={link.stages} pick={pick}
          onPick={(p) => { setPick(p); if (!p) setTerms(null); }}
          terms={terms} onTerms={setTerms} issuer={null} termsUnclear={false} payments={link.payments}
          bare order value={value} clientAdvance={link.clientAdvance}
        />
        {total != null && (dueNow != null || !link.accepted) && (
          <p className="rounded-xl bg-surface-sunken px-3 py-2 text-[13px]" data-testid="order-link-figures">
            {dueNow != null ? t("orderLinkFigures", { value: fmt.money(total), due: fmt.money(dueNow) }) : t("offerLinkFigures", { value: fmt.money(total) })}
          </p>
        )}
      </FormDialog>
    </>
  );
}
