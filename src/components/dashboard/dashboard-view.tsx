"use client";
import { AlertTriangle, ArrowUpLeft, Check, Plus, ListChecks, Navigation } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useFormatter } from "@/components/formatter-provider";
import {
  ApprovalsCard,
  OwnerFinanceSections,
  type FinanceActions,
} from "@/components/finance/owner-dashboard";
import { Button } from "@/components/ui/button";
import type { OwnerFinance } from "@/lib/data/finance";
import type { QuoteWaiting } from "@/lib/portal-flow";
import type { UpcomingSurvey } from "@/lib/survey/upcoming";
import { mapLink } from "@/lib/geo";
import { DocNo } from "@/components/doc-no";
import { Badge } from "@/components/ui/badge";
import type { TodayProject } from "@/lib/data/projects";
import { cn } from "@/lib/utils";

export type SetupStep = {
  key: "setupCompany" | "setupLogo" | "setupTeam" | "setupCatalogue";
  done: boolean;
  href?: string;
};

export type DashboardData = {
  userName: string | null;
  setup: SetupStep[];
  basePath?: string;
  /** owner finance (finance.view); without it the home shows the getting-started view */
  finance?: OwnerFinance | null;
  financeActions?: FinanceActions;
  /** approvals.decide without finance.view: the pending approvals card on its own */
  approvals?: OwnerFinance["approvals"] | null;
  /** hr.view: documents expiring within 60 days (count, expired) */
  expiring?: { total: number; expired: number } | null;
  /** quotes.view: the clients' answers waiting for us (accepted → contract, changes → revise) */
  quotesWaiting?: QuoteWaiting[] | null;
  /** «معاينات قادمة» (clients.view) */
  upcomingSurveys?: UpcomingSurvey[] | null;
  /** «مشاريعي اليوم»: site staff (projects.manage) without the owner's finance view */
  todayProjects?: TodayProject[] | null;
};

const ease = [0.16, 1, 0.3, 1] as const;
const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.05 } },
};
const item = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease } },
};

/**
 * Owner home in the "Atelier" style. Phase 1 has no business data yet, so
 * figures show zero and sections explain what will appear; real numbers
 * arrive with later phases.
 */
export function DashboardView({ data }: { data: DashboardData }) {
  const t = useTranslations("dashboard");
  const tp = useTranslations("payroll");
  const tf = useTranslations("projectFile");
  const tm = useTranslations("maps");
  const { fmt } = useFormatter();
  const hour = Number(
    new Intl.DateTimeFormat("en-u-nu-latn", {
      hour: "numeric",
      hour12: false,
      timeZone: "Asia/Riyadh",
    }).format(new Date()),
  );
  const greeting = hour < 12 ? t("greetingMorning") : t("greetingEvening");
  const firstName = data.userName?.split(" ")[0];
  const done = data.setup.filter((s) => s.done).length;
  const base = data.basePath ?? "";
  const setup = done < data.setup.length ? <SetupChecklist steps={data.setup} base={base} /> : null;

  return (
    <motion.div
      variants={container}
      initial="hidden"
      animate="show"
      className="flex flex-col gap-5 sm:gap-6"
    >
      {/* Greeting */}
      <motion.div
        variants={item}
        className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <p className="text-[13px] text-subtle-foreground">
            {fmt.date(new Date())}
          </p>
          <h1 className="mt-1 text-[32px] leading-tight font-extrabold sm:text-[44px]">
            {firstName ? t("greetingName", { greeting, name: firstName }) : greeting}
          </h1>
          <p className="mt-2 text-[15px] text-muted-foreground">
            {t("subtitle")}
          </p>
        </div>
        <Button asChild size="lg" className="self-start sm:self-auto">
          <Link href={`${base}/clients`}>
            <Plus /> {t("newQuote")}
          </Link>
        </Button>
      </motion.div>

      {data.expiring && data.expiring.total > 0 && (
        <motion.div variants={item}>
          <Link href={`${base}/team/payroll`} className="flex items-center gap-2 rounded-2xl border border-warning/40 bg-warning-soft/60 px-4 py-3 text-[14px] hover:bg-warning-soft">
            <AlertTriangle className="size-4 shrink-0" />
            {tp("homeExpiring", { n: data.expiring.total })}
            {data.expiring.expired > 0 && <span className="font-bold text-danger">· {tp("homeExpired", { n: data.expiring.expired })}</span>}
            <ArrowUpLeft className="ms-auto size-4 ltr:-scale-x-100" />
          </Link>
        </motion.div>
      )}

      {data.todayProjects && (
        <motion.section variants={item} className="grid gap-3 rounded-3xl border border-border bg-surface p-5" aria-labelledby="today-projects" data-testid="today-projects">
          <div>
            <h2 id="today-projects" className="text-[17px] font-bold">{tf("today_title")}</h2>
            {data.todayProjects.length > 0 && <p className="text-[13px] text-muted-foreground">{tf("today_hint")}</p>}
          </div>
          {data.todayProjects.length === 0 ? (
            <p className="text-[14px] text-muted-foreground">{tf("today_empty")}</p>
          ) : (
            <ul className="grid gap-2">
              {data.todayProjects.slice(0, 10).map((p) => (
                <li key={p.id}>
                  <Link href={`${base}/projects/${p.number}`} className="grid min-h-11 gap-1 rounded-2xl border border-border px-4 py-3 text-[14px] transition-colors hover:border-primary/40">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="font-bold">{p.client}</span>{p.title && <span> · {p.title}</span>} · <DocNo>{p.number}</DocNo>
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        {p.late && <Badge tone="danger">{tm("late")}</Badge>}
                        <Badge tone={p.visitedToday ? "success" : "warning"}>{p.visitedToday ? tf("today_visited") : tf("today_notVisited")}</Badge>
                      </span>
                    </span>
                    <span className="text-[13px] text-muted-foreground">
                      {p.stage ?? ""} <span className="font-latin tabular-nums">{p.progress}%</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </motion.section>
      )}

      {!!data.upcomingSurveys?.length && (
        <motion.section variants={item} className="grid gap-3 rounded-3xl border border-border bg-surface p-5" aria-labelledby="upcoming-surveys" data-testid="upcoming-surveys">
          <div>
            <h2 id="upcoming-surveys" className="text-[17px] font-bold">{t("upcomingSurveysTitle")}</h2>
            <p className="text-[13px] text-muted-foreground">{t("upcomingSurveysHint")}</p>
          </div>
          <ul className="grid gap-2">
            {data.upcomingSurveys.slice(0, 8).map((s) => (
              <li key={s.number} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl border border-border px-4 py-3 text-[14px]">
                <Link href={`${base}/clients/${s.client.number}/surveys/${s.number}`} className="min-w-0 hover:text-primary hover:underline">
                  <span className="font-bold">{s.client.name}</span>{s.title && <span data-testid="survey-project"> · {s.title}</span>} · <DocNo>{s.number}</DocNo>
                </Link>
                <span className="flex flex-wrap items-center gap-3 text-[13px]">
                  <span className="text-muted-foreground">
                    {fmt.date(s.date)}
                    {s.time && <> · <bdi className="font-latin tabular-nums" dir="ltr">{s.time}</bdi></>}
                  </span>
                  {(s.site || s.link) && (
                    <a href={s.site ? mapLink(s.site) : s.link!} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                      <Navigation className="size-3.5" /> {t("upcomingDirections")}
                    </a>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </motion.section>
      )}

      {!!data.quotesWaiting?.length && (
        <motion.section variants={item} className="grid gap-3 rounded-3xl border border-border bg-surface p-5" aria-labelledby="quotes-waiting" data-testid="quotes-waiting">
          <div>
            <h2 id="quotes-waiting" className="text-[17px] font-bold">{t("quotesWaitingTitle")}</h2>
            <p className="text-[13px] text-muted-foreground">{t("quotesWaitingHint")}</p>
          </div>
          <ul className="grid gap-2">
            {data.quotesWaiting.slice(0, 8).map((q) => (
              <li key={`${q.kind}-${q.number}`}>
                <Link href={`${base}${q.href}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl border border-border px-4 py-3 text-[14px] hover:border-primary/40">
                  <span className="min-w-0">
                    <span className="font-bold">{q.client}</span> · <DocNo>{q.number}</DocNo>
                  </span>
                  <span className={cn("text-[13px] font-semibold", q.kind === "contract" ? "text-success" : "text-warning")}>
                    {q.kind === "contract" ? t("quoteWaitingContract") : q.kind === "beforeVat" ? t("quoteWaitingBeforeVat") : t("quoteWaitingChanges")} · {fmt.date(q.since)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </motion.section>
      )}

      {data.finance ? (
        <OwnerFinanceSections
          f={data.finance}
          actions={data.financeActions}
          base={base}
          aside={setup}
        />
      ) : (
        // without finance.view there are no money figures on the home (never zeros or placeholders —
        // Sara, Dec 2026): an approver gets the approvals card, everyone else the cards above
        data.approvals ? (
          <motion.div variants={item}>
            <ApprovalsCard approvals={data.approvals} canDecide decide={data.financeActions?.decide} base={base} />
          </motion.div>
        ) : null
      )}

      {/* Setup checklist (hidden once everything is done). With finance it is passed to OwnerFinanceSections: from xl the last card of the side column (under receivables and alerts), below xl right after the profit chart. */}
      {!data.finance && setup}
    </motion.div>
  );
}

/** "Set up your account" steps with a progress ring. */
function SetupChecklist({ steps, base }: { steps: SetupStep[]; base: string }) {
  const t = useTranslations("dashboard");
  const { fmt } = useFormatter();
  const done = steps.filter((s) => s.done).length;
  return (
    <motion.section
              variants={item}
              className="@container overflow-hidden rounded-2xl border border-border bg-surface"
            >
              <div className="flex flex-wrap items-center gap-4 p-5 sm:p-6">
                <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary"><ListChecks className="size-6" /></span>
                <div className="min-w-[8rem] flex-1">
                  <h2 className="text-[19px] font-extrabold">{t("setupTitle")}</h2>
                  <p className="num text-sm text-muted-foreground">
                    {t("setupSubtitle", {
                      done: fmt.number(done),
                      total: fmt.number(steps.length),
                    })}
                  </p>
                </div>
                <ProgressRing value={done / steps.length} />
              </div>
              <div className="grid gap-2 px-5 pb-5 @lg:grid-cols-2 sm:px-6 sm:pb-6">
                {steps.map((s) => {
                  const inner = (
                    <>
                      <span
                        className={cn(
                          "flex size-7 shrink-0 items-center justify-center rounded-full border",
                          s.done
                            ? "border-transparent bg-primary text-primary-foreground"
                            : "border-border-strong bg-surface",
                        )}
                      >
                        {s.done ? (
                          <Check className="size-4" strokeWidth={2.5} />
                        ) : (
                          <span className="size-1.5 rounded-full bg-border-strong" />
                        )}
                      </span>
                      <span
                        className={cn(
                          "min-w-[7rem] flex-1 text-[14px]",
                          s.done &&
                            "text-muted-foreground line-through decoration-border-strong",
                        )}
                      >
                        {t(s.key)}
                      </span>
                      {s.href && !s.done && (
                        <ArrowUpLeft className="size-4 text-subtle-foreground ltr:-scale-x-100" />
                      )}
                      {!s.href && !s.done && (
                        <span className="shrink-0 rounded-full bg-surface-sunken px-2.5 py-0.5 text-xs whitespace-nowrap text-muted-foreground">
                          {t("phase", { n: fmt.number(2) })}
                        </span>
                      )}
                    </>
                  );
                  const cls =
                    "flex min-h-14 flex-wrap items-center gap-3 rounded-xl border border-border bg-surface-2/60 px-4 py-3 transition-colors";
                  return s.href && !s.done ? (
                    <Link
                      key={s.key}
                      href={`${base}${s.href}`}
                      className={cn(
                        cls,
                        "hover:border-primary/40 hover:bg-primary-softer",
                      )}
                    >
                      {inner}
                    </Link>
                  ) : (
                    <div key={s.key} className={cls}>
                      {inner}
                    </div>
                  );
                })}
              </div>
            </motion.section>
  );
}

function ProgressRing({ value }: { value: number }) {
  const r = 20;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 48 48" className="size-12 -rotate-90" aria-hidden>
      <circle
        cx="24"
        cy="24"
        r={r}
        fill="none"
        stroke="var(--border)"
        strokeWidth="4"
      />
      <motion.circle
        cx="24"
        cy="24"
        r={r}
        fill="none"
        stroke="var(--primary)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={c}
        initial={{ strokeDashoffset: c }}
        animate={{ strokeDashoffset: c * (1 - value) }}
        transition={{ duration: 1, ease, delay: 0.2 }}
      />
    </svg>
  );
}

/** Soft paired-bar silhouette (in/out) for the empty state. */
