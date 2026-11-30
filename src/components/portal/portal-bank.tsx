"use client";
import { Check, Copy, Landmark } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import * as React from "react";
import { formatIban } from "@/lib/validation/iban";

type Payment = { seq: number; label: string; amount: number; status: string; adjust?: number };
type AddendumDue = { number: string; title: string; total: number; payment_status: string };
type Bank = { bank_name?: string | null; bank_account_name?: string | null; bank_iban?: string | null };

/** The payments asked for now (requested, not paid), at their amount after measurement adjustments. */
export function bankDue(payments: Payment[]): { seq: number; label: string; amount: number }[] {
  return payments
    .filter((p) => p.status === "requested")
    .map((p) => ({ seq: p.seq, label: p.label, amount: Math.round((p.amount + (p.adjust ?? 0)) * 100) / 100 }))
    .filter((p) => p.amount > 0);
}

/**
 * Where to transfer (owner, Nov 2026): the company's account, next to the payments asked for, with a
 * copy button and a line against fraud (only this account counts). Nothing without an account or a payment due.
 */
export function PortalBank({ org, payments, addenda = [] }: { org: Bank; payments: Payment[]; addenda?: AddendumDue[] }) {
  const t = useTranslations("portal");
  const { fmt } = useFormatter();
  const [copied, setCopied] = React.useState(false);
  const due = [
    ...bankDue(payments).map((d) => ({ key: `p${d.seq}`, label: d.label, amount: d.amount })),
    ...addenda.filter((a) => a.payment_status === "requested" && a.total > 0).map((a) => ({ key: a.number, label: a.title, amount: a.total })),
  ];
  if (!org.bank_name || !org.bank_account_name || !org.bank_iban || !due.length) return null;
  const iban = org.bank_iban;
  return (
    <section className="grid gap-4 rounded-3xl border border-primary/30 bg-surface p-5 print:hidden" data-testid="portal-bank">
      <div className="flex items-center gap-2">
        <Landmark className="size-5 text-primary" aria-hidden />
        <h2 className="text-[17px] font-bold">{t("bankTitle")}</h2>
      </div>
      <ul className="grid gap-1 text-[14px]">
        {due.map((d) => (
          <li key={d.key} className="flex flex-wrap items-baseline justify-between gap-2">
            <span>{d.label}</span>
            <span className="font-latin font-bold tabular-nums">{fmt.money(d.amount)}</span>
          </li>
        ))}
      </ul>
      <dl className="grid gap-2 rounded-2xl bg-surface-2 p-4 text-[14px]">
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-muted-foreground">{t("bankName")}</dt>
          <dd className="font-semibold">{org.bank_name}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-muted-foreground">{t("bankHolder")}</dt>
          <dd className="font-semibold">{org.bank_account_name}</dd>
        </div>
        <div className="grid gap-2">
          <dt className="text-muted-foreground">{t("bankIban")}</dt>
          <dd className="flex flex-wrap items-center justify-between gap-2">
            <bdi dir="ltr" className="font-latin text-[15px] font-bold tracking-wide tabular-nums" data-testid="portal-iban">
              {formatIban(iban)}
            </bdi>
            <button
              type="button"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border px-3 text-[13px] font-semibold hover:bg-surface"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(iban);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  // no clipboard (old browser / denied): the IBAN stays on screen to copy by hand
                }
              }}
            >
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              {copied ? t("bankCopied") : t("bankCopy")}
            </button>
          </dd>
        </div>
      </dl>
      <p className="text-[13px] text-muted-foreground">{t("bankWarning")}</p>
    </section>
  );
}
