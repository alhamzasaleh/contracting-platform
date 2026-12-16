"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";
import type { ActionResult } from "@/lib/actions";
import { contactPhone, phoneForInput, phoneProblem } from "@/lib/validation/client-phone";

/** another subcontractor holding the typed number (warn, never block) */
export type FindSubPhone = (i: { phone: string; except?: string }) => Promise<ActionResult<{ number: string; name: string } | null>>;

/**
 * One check for a subcontractor's WhatsApp phone wherever it is typed — his dialog and his team in the
 * schedule (Sara, round 2 of piece 4): a number WhatsApp can't reach is said while typing (once long
 * enough) and when the dialog opens with one; a number on another subcontractor is said with a link to him.
 */
export function useSubPhone({ initial, findPhone, except, existing = !!except }: { initial: string | null | undefined; findPhone?: FindSubPhone; /** his own record, never a duplicate of itself */ except?: string | null; /** an existing record (its stored number is judged on opening) */ existing?: boolean }) {
  const [phone, setPhoneState] = React.useState(phoneForInput(initial));
  const [dup, setDup] = React.useState<{ number: string; name: string } | null>(null);
  // the check couldn't run (connection / app updated): said quietly, never blocking
  const [failed, setFailed] = React.useState<string | null>(null);
  const failureText = useFailureText();
  const asked = React.useRef(0);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => {
    const ref = asked;
    const tm = timer;
    return () => {
      ref.current++;
      clearTimeout(tm.current);
    };
  }, []);
  const setPhone = (typed: string) => {
    setPhoneState(typed);
    setDup(null);
    setFailed(null);
    clearTimeout(timer.current);
    const ask = ++asked.current;
    const parsed = contactPhone.safeParse(typed);
    if (!findPhone || !parsed.success || !parsed.data) return;
    const p = parsed.data;
    timer.current = setTimeout(() => {
      void settle(() => findPhone({ phone: p, ...(except ? { except } : {}) })).then((r) => {
        if (ask !== asked.current) return;
        if (r.ok) setDup(r.data ?? null);
        else setFailed(failureText(r.error));
      });
    }, 350);
  };
  const unchanged = phone === phoneForInput(initial);
  const typedProblem = !unchanged && phone.replace(/\D/g, "").length >= 9 && !contactPhone.safeParse(phone).success;
  // opened on a stored number WhatsApp can't reach (or none) and not changed yet
  const storedProblem = existing && unchanged ? phoneProblem(initial) : null;
  return { phone, setPhone, dup, failed, typedProblem, storedProblem, quiet: !!dup || typedProblem || !!storedProblem };
}

/** what the check found, under the field */
export function SubPhoneNotes({ check, base = "", shown = true, linkable = true }: { check: ReturnType<typeof useSubPhone>; base?: string; /** false while the field shows its own error */ shown?: boolean; /** the viewer may open his page (purchases.view + costs.view) */ linkable?: boolean }) {
  const t = useTranslations("subs");
  const { dup, failed, typedProblem, storedProblem } = check;
  return (
    <>
      {shown && (typedProblem || storedProblem) && (
        <p className="-mt-2 text-[13px] text-warning" data-testid="sub-phone-warn">
          {typedProblem ? t("phoneInvalid") : storedProblem === "none" ? t("phoneAddHint") : t("phoneInvalid")}
        </p>
      )}
      {failed && <p className="-mt-2 text-[12px] text-muted-foreground">{failed}</p>}
      {dup && (
        <p className="-mt-2 text-[13px] text-warning" data-testid="sub-phone-taken">
          {!linkable ? t("phoneTakenPlain", { name: dup.name }) : t.rich("phoneTaken", {
            name: dup.name,
            n: (chunks) => (
              <Link href={`${base}/projects/subcontractors/${dup.number}`} className="inline-flex min-h-11 items-center whitespace-nowrap underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      )}
    </>
  );
}
