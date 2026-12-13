"use client";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { PortalHero } from "@/components/portal/portal-view";
import { Rights } from "@/components/rights";
import { Badge } from "@/components/ui/badge";
import { projectOnLink, projectStep, type ClientPageProject } from "@/lib/client-page-shared";
import type { PortalData } from "@/lib/portal";

const STEP_TONE = { quote: "warning", beforeVat: "neutral", quoteRevising: "neutral", quoteChanges: "neutral", quoteExpired: "neutral", quoteAccepted: "success", quoteDeclined: "neutral", contract: "warning", work: "primary", warranty: "success", done: "neutral" } as const;

/**
 * His projects, once he has two or more (owner, Dec 2026): «كل مشاريعك» (?all=1) on any of his links
 * lists them; each opens its own page — quote, contract, work, payments and warranty — on that same link.
 * A link itself always opens its own project.
 */
export function ProjectsListView({ org, clientName, projects, token, logoUrl, previewHrefs }: {
  org: PortalData["org"];
  clientName: string;
  projects: ClientPageProject[];
  token: string;
  logoUrl: string | null;
  /** preview: where a quote / contract opens */
  previewHrefs?: { quote: string; contract: string };
}) {
  const t = useTranslations("clientPage");
  const tp = useTranslations("pricing");
  const { fmt } = useFormatter();
  return (
    <main className="min-h-dvh bg-background pb-10">
      <PortalHero org={org} logoUrl={logoUrl} clientName={clientName} intro={t("intro")} number="" />
      <div className="relative z-10 mx-auto -mt-6 grid max-w-[880px] gap-4 px-4 [&>*]:min-w-0">
        <ul className="grid gap-3">
          {projects.map((p) => {
            const step = projectStep(p);
            return (
              <li key={p.number}>
                <Link
                  href={previewHrefs ? previewHrefs[p.kind] : projectOnLink(p.number, token)}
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
                  <ChevronLeft className="size-5 text-muted-foreground ltr:rotate-180" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
        <Rights className="text-center" />
      </div>
    </main>
  );
}
