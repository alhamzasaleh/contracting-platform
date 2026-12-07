"use client";
import { ChevronLeft, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { PortalHero } from "@/components/portal/portal-view";
import { Rights } from "@/components/rights";
import { Badge } from "@/components/ui/badge";
import { lastValidDay } from "@/lib/contracts";
import { projectStep, type ClientPageData } from "@/lib/client-page-shared";
import { waHref } from "@/lib/whatsapp-link";

const STEP_TONE = { quote: "warning", quoteRevising: "neutral", quoteChanges: "neutral", quoteExpired: "neutral", quoteAccepted: "success", quoteDeclined: "neutral", contract: "warning", work: "primary", warranty: "success", done: "neutral" } as const;

/**
 * The client's own page (owner, Dec 2026, choice «ب»): all his projects in one place, each opening
 * its own page — the quote, the contract, the work, payments and warranty — with the same link.
 */
export function ClientPageView({ data, logoUrl, token, previewHrefs }: { data: ClientPageData; logoUrl: string | null; token: string; /** preview: where a quote / contract opens (default its own client page with the same token) */ previewHrefs?: { quote: string; contract: string } }) {
  const t = useTranslations("clientPage");
  const tp = useTranslations("pricing");
  const { fmt } = useFormatter();
  const org = { ...data.org, cr_number: null, vat_number: null, city: null, address: null, signatory_name: null, signatory_title: null, logo_path: null };
  const wa = data.org.whatsapp ? waHref(data.org.whatsapp, t("waHello", { name: data.client.name })) : null;
  return (
    <main className="min-h-dvh bg-background pb-10">
      <PortalHero org={org} logoUrl={logoUrl} clientName={data.client.name} intro={t("intro")} number={data.client.number} />
      <div className="relative z-10 mx-auto -mt-6 grid max-w-[880px] gap-4 px-4 [&>*]:min-w-0">
        {data.projects.length === 0 ? (
          <p className="rounded-3xl border border-border bg-surface p-5 text-[14px] text-muted-foreground shadow-sm">{t("empty")}</p>
        ) : (
          <ul className="grid gap-3">
            {data.projects.map((p) => {
              const step = projectStep(p);
              return (
                <li key={p.number}>
                  <Link
                    href={previewHrefs ? previewHrefs[p.kind] : `/p/${encodeURIComponent(p.number)}/${token}`}
                    className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-3xl border border-border bg-surface p-5 shadow-sm transition-colors hover:border-primary/40"
                    data-testid="client-project"
                  >
                    <span className="grid min-w-0 gap-1.5">
                      <span className="text-[17px] font-bold">{p.title ?? tp(`kind_${p.service}`)}</span>
                      <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                        {p.title && <span>{tp(`kind_${p.service}`)}</span>}
                        <DocNo>{p.number}</DocNo>
                        <Badge tone={STEP_TONE[step]}>{t(`step_${step}`)}</Badge>
                      </span>
                      {step === "warranty" && p.warranty_end && <span className="text-[12px] text-muted-foreground">{t("warrantyUntil", { date: fmt.date(p.warranty_end) })}</span>}
                    </span>
                    <ChevronLeft className="size-5 text-muted-foreground rtl:rotate-0 ltr:rotate-180" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {wa && (
          <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center gap-2 text-[14px] font-semibold text-primary hover:underline">
            <MessageCircle className="size-4" /> {t("contact")}
          </a>
        )}
        <p className="text-center text-[12px] text-muted-foreground">{t("validUntil", { date: fmt.date(lastValidDay(data.expires_at)) })}</p>
        <Rights className="text-center" />
      </div>
    </main>
  );
}
