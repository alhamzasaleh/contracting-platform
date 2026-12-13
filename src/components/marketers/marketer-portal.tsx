"use client";
import { Rights } from "@/components/rights";
import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { DocNo } from "@/components/doc-no";
import { useFormatter } from "@/components/formatter-provider";
import { PortalHero } from "@/components/portal/portal-view";
import type { MarketerPortalData } from "@/lib/marketer-portal";
import { DEAL_GROUPS, dealView, partnerTotals, type DealFilter, type DealTag, type RewardView, type Step } from "@/lib/marketers/pipeline";
import { lastValidDay } from "@/lib/contracts";
import { cn } from "@/lib/utils";

/**
 * The success partner's own page (owner, Nov 2026): every client who came through him — even those
 * who didn't agree — with a six-step line (survey · offer · approval · contract · work · handover), the
 * day of each step reached, one word for where it stands, and his reward. Never a price or a contract's
 * value, the project's place or the client's contact details.
 */
export function MarketerPortalView({ data, logoUrl, token }: { data: MarketerPortalData; logoUrl: string | null; /** his link's token: his vouchers open under the same link */ token: string }) {
  const t = useTranslations("partnerPage");
  const { fmt } = useFormatter();
  const [filter, setFilter] = useState<DealFilter>("all");
  const deals = data.deals.map((d) => ({ d, v: dealView(d) }));
  const totals = partnerTotals(data.deals);
  const count = (f: DealFilter) => (f === "all" ? deals.length : deals.filter((x) => x.v.group === f).length);
  const shown = filter === "all" ? deals : deals.filter((x) => x.v.group === filter);
  const org = { ...data.org, cr_number: null, vat_number: null, city: null, address: null, signatory_name: null, signatory_title: null, logo_path: null };
  const voucherHref = (n: string) => `/m/${encodeURIComponent(data.marketer.number)}/${token}/voucher/${encodeURIComponent(n)}`;
  return (
    <main className="min-h-dvh bg-background pb-10">
      <PortalHero org={org} logoUrl={logoUrl} clientName={data.marketer.name} intro={t("intro", { percent: fmt.number(data.marketer.commission_percent) })} number={data.marketer.number} />
      <div className="relative z-10 mx-auto -mt-6 grid max-w-[880px] gap-4 px-4 [&>*]:min-w-0">
        <section className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3 rounded-3xl border border-border bg-surface p-5 shadow-sm" data-testid="partner-stats">
          <Stat label={t("clients")} value={fmt.number(totals.clients)} />
          <Stat label={t("expected")} value={fmt.money(totals.expected)} />
          <Stat label={t("due")} value={fmt.money(totals.due)} strong />
          <Stat label={t("paid")} value={fmt.money(totals.paid)} />
        </section>
        {deals.length === 0 ? (
          <p className="rounded-3xl border border-border bg-surface p-5 text-[14px] text-muted-foreground">{t("empty")}</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t("filters")}>
              {DEAL_GROUPS.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={cn(
                    "min-h-9 pointer-coarse:min-h-11 rounded-full border px-3.5 text-[13px] transition-colors",
                    filter === f ? "border-foreground bg-foreground text-background" : "border-border bg-surface hover:bg-surface-sunken",
                  )}
                >
                  {t("filterCount", { label: t(`f_${f}`), n: fmt.number(count(f)) })}
                </button>
              ))}
            </div>
            {shown.length === 0 ? (
              <p className="rounded-3xl border border-border bg-surface p-5 text-[14px] text-muted-foreground">{t("noneInFilter")}</p>
            ) : (
              <ul className="grid gap-3">
                {shown.map(({ d, v }, i) => (
                  <li key={`${d.client}-${d.contract?.number ?? i}`} className="grid gap-1 rounded-3xl border border-border bg-surface p-5" data-testid="partner-item">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="min-w-0 text-[16px] font-bold">{d.client}</h2>
                      <Tag tag={v.tag} />
                    </div>
                    <p className="text-[13px] text-muted-foreground">{t("since", { date: shortDay(fmt, d.since) })}</p>
                    <Timeline steps={v.steps} />
                    {v.reward && <Reward reward={v.reward} voucherHref={voucherHref} />}
                  </li>
                ))}
              </ul>
            )}
            <Legend />
          </>
        )}
        <p className="text-center text-[12px] text-subtle-foreground">{t("validUntil", { date: fmt.date(lastValidDay(data.expires_at)) })}</p>
        <Rights className="text-subtle-foreground" />
      </div>
    </main>
  );
}

const TONE: Record<DealTag["tone"], string> = { clay: "text-primary", amber: "text-warning", green: "text-success", red: "text-danger" };

function Tag({ tag }: { tag: DealTag }) {
  const t = useTranslations("partnerPage");
  const { fmt } = useFormatter();
  return (
    <span className={cn("rounded-full bg-primary-softer px-2.5 py-0.5 text-[13px] whitespace-nowrap", TONE[tag.tone])} data-testid="partner-tag">
      {t(`tag_${tag.key}`, { progress: fmt.number(tag.progress ?? 0) })}
    </span>
  );
}

type Fmt = ReturnType<typeof useFormatter>["fmt"];
const thisYear = () => Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Riyadh", year: "numeric" }).format(new Date()));
/** the month's full name, with the year when it isn't this year */
function monthOf(fmt: Fmt, date: string) {
  const [y, m] = date.slice(0, 10).split("-").map(Number);
  return fmt.monthName(m) + (y !== thisYear() ? ` ${y}` : "");
}
/** «24 نوفمبر» for sentences */
function shortDay(fmt: Fmt, date: string) {
  return `${fmt.number(Number(date.slice(8, 10)))} ${monthOf(fmt, date)}`;
}

/** «24» bold over «نوفمبر» under a step of the line */
function DayMonth({ date }: { date: string }) {
  const { fmt } = useFormatter();
  const d = Number(date.slice(8, 10));
  const month = monthOf(fmt, date);
  return (
    <span className="ms-auto flex items-baseline gap-1 text-[11.5px] leading-tight whitespace-nowrap text-muted-foreground @min-[16rem]:ms-0 @min-[16rem]:mt-0.5 @min-[16rem]:grid @min-[16rem]:justify-items-center @min-[16rem]:gap-0">
      <b className="font-latin text-[15px] text-foreground tabular-nums">{fmt.number(d)}</b>
      {month}
    </span>
  );
}

const DOT: Record<Step["state"], string> = {
  done: "border-clay bg-clay text-white",
  now: "border-clay bg-surface shadow-[0_0_0_4px_color-mix(in_oklch,var(--clay)_22%,transparent)]",
  wait: "border-warning bg-surface",
  stop: "border-danger bg-danger text-white",
  todo: "border-border bg-surface",
};

function Timeline({ steps }: { steps: Step[] }) {
  const t = useTranslations("partnerPage");
  return (
    // six steps side by side while each has room (its name, then its day, on rows shared by all six so the days
    // stand at one level); on a narrow or zoomed phone one step a line — dot, name, day (Sara, Dec 2026)
    <div className="@container">
    <ol className="mt-3 mb-1 grid gap-y-1.5 @min-[16rem]:grid-cols-6 @min-[16rem]:gap-y-0.5" data-testid="partner-timeline">
      {steps.map((s, i) => (
        <li key={s.key} data-state={s.state} className="relative flex items-center gap-2 @min-[16rem]:row-span-3 @min-[16rem]:grid @min-[16rem]:grid-rows-subgrid @min-[16rem]:justify-items-center @min-[16rem]:text-center">
          {i > 0 && <span aria-hidden className={cn("absolute top-2 -start-1/2 hidden h-[3px] w-full @min-[16rem]:block", s.state === "todo" ? "bg-border" : "bg-clay")} />}
          <span aria-hidden className={cn("relative z-[1] grid size-[19px] place-items-center rounded-full border-[3px] text-[10px] leading-none font-bold", DOT[s.state])}>
            {s.state === "done" ? "✓" : s.state === "stop" ? "✕" : s.state === "now" ? <i className="size-[7px] rounded-full bg-clay" /> : s.state === "wait" ? <i className="size-[7px] rounded-full bg-warning" /> : null}
          </span>
          <span className={cn("text-[12px] leading-tight sm:text-[12.5px]", s.state === "todo" && "text-muted-foreground", (s.state === "now" || s.state === "wait" || s.state === "stop") && "font-bold", s.state === "wait" && "text-warning", s.state === "stop" && "text-danger")}>
            {t(`step_${s.key}`)}
            {s.state !== "todo" && <span className="sr-only"> · {t(`legend_${s.state}`)}</span>}
          </span>
          {s.date ? <DayMonth date={s.date} /> : s.state === "wait" ? <span className="ms-auto text-[11.5px] text-warning @min-[16rem]:ms-0 @min-[16rem]:pt-1">{t("waiting")}</span> : null}
        </li>
      ))}
    </ol>
    </div>
  );
}

function Reward({ reward, voucherHref }: { reward: RewardView; voucherHref: (n: string) => string }) {
  const t = useTranslations("partnerPage");
  const { fmt } = useFormatter();
  const amount =
    reward.kind === "none" ? "—" : reward.kind === "expected" ? (reward.max - reward.min > 0.005 ? t("range", { min: fmt.number(Math.floor(reward.min)), max: fmt.number(Math.ceil(reward.max)) }) : fmt.money(reward.min)) : fmt.money(reward.amount);
  const [state, note, tone] =
    reward.kind === "none"
      ? [t("r_none"), t(reward.reason === "cancelled" ? "r_cancelledNote" : "r_lostNote"), "text-muted-foreground"]
      : reward.kind === "expected"
        ? [t("r_expected"), reward.note.key === "options" ? t("r_options") : reward.note.date ? t("r_byOffer", { date: shortDay(fmt, reward.note.date) }) : t("r_byLastOffer"), ""]
        : reward.state === "paid"
          ? [t("r_paid"), reward.paidOn ? t("r_paidNote", { date: shortDay(fmt, reward.paidOn) }) : "", "text-success"]
          : reward.state === "partly"
            ? [t("r_partly"), t("r_partlyNote", { left: fmt.money(reward.left) }), ""]
            : reward.state === "due"
              ? [t("r_due"), t("r_dueNote"), "text-primary"]
              : [t("r_confirmed"), t("r_confirmedNote"), ""];
  return (
    <div className="@container mt-3 grid gap-2 border-t border-dashed border-border pt-2.5" data-testid="partner-reward">
      <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-[13px] @min-[18rem]:grid-cols-[auto_minmax(0,1fr)]">
        <div className="min-w-0">
          <span className="block text-[12.5px] text-muted-foreground">{t(reward.kind === "contract" ? "rewardContract" : "rewardExpected")}</span>
          <b className="font-latin text-[15px] whitespace-nowrap text-primary tabular-nums">{amount}</b>
        </div>
        <div className="min-w-0">
          <span className="block text-[12.5px] text-muted-foreground">{t("rewardState")}</span>
          {/* the state is the one thing he wants: it wraps rather than being cut */}
          <p data-testid="reward-state">
            <b className={cn("text-[14px]", tone)}>{state}</b>
            {note && <small className="ms-1 text-[12px] text-muted-foreground">{note}</small>}
          </p>
        </div>
      </div>
      {reward.kind === "contract" && reward.vouchers.length > 0 && (
        <div className="grid gap-0.5 text-[13px]">
          {reward.vouchers.map((v) => (
            <p key={v.number}>
              {t("voucherLine", { amount: fmt.money(v.amount), date: fmt.date(v.paid_on) })} ·{" "}
              <Link href={voucherHref(v.number)} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                <DocNo>{v.number}</DocNo>
              </Link>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function Legend() {
  const t = useTranslations("partnerPage");
  const items: [string, string][] = [
    ["legend_done", "bg-clay border-clay"],
    ["legend_now", "bg-surface border-clay"],
    ["legend_wait", "bg-warning border-warning"],
    ["legend_stop", "bg-danger border-danger"],
  ];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
      {items.map(([k, c]) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <i aria-hidden className={cn("inline-block size-3 rounded-full border-[3px]", c)} />
          {t(k)}
        </span>
      ))}
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    // the amount stays on one line and shrinks with its box (a large phone font, owner Dec 2026)
    <div className="@container grid min-w-0 grid-rows-[1fr_auto] gap-0.5">
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className={strong ? "font-latin text-[max(13px,min(16px,12cqi))] font-extrabold whitespace-nowrap tabular-nums text-primary" : "font-latin text-[max(13px,min(15px,11cqi))] font-bold whitespace-nowrap tabular-nums"}>{value}</p>
    </div>
  );
}
