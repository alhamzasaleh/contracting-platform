import type { CommissionStatus } from "./index";
import { commissionTotals } from "./index";

/**
 * The success partner's page (owner, Nov 2026): each client who came through him, drawn as six steps —
 * survey · offer · the client's answer · contract · work · handover — each done / now / waiting for the
 * client / stopped / to come, with the day it happened, one word for where it stands, and his reward:
 * expected from the latest issued offer (a range with options), then the reward of the signed contract.
 * Pure: the database (public.marketer_portal_view) gives the facts, this decides how they read.
 */
export type PartnerDeal = {
  client: string;
  /** the project's name (contracts.title, else the quote's / his latest survey's) */
  title?: string | null;
  /** an opaque key of the client (counts a client with two offers once) */
  ref?: string;
  service?: string | null;
  /** no answer long after the offer, or agreed with no contract for 30 days — lost (quoteOutcome) */
  stale?: boolean;
  since: string;
  survey?: { date: string; done: boolean } | null;
  offer?: { date?: string | null; status: string; decision?: "accepted" | "changes_requested" | "rejected" | null; decided_at?: string | null } | null;
  contract?: { number: string; status: "draft" | "sent" | "accepted" | "cancelled"; accepted_at: string | null } | null;
  work?: { started_at: string | null; progress: number | null } | null;
  handover_at?: string | null;
  reward?:
    | { kind: "expected"; min: number; max: number }
    | { kind: "contract"; amount: number; paid_amount: number; status: CommissionStatus; vouchers: { number: string; paid_on: string; amount: number }[] }
    | null;
};

export const STEP_KEYS = ["survey", "offer", "answer", "contract", "work", "handover"] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export type StepState = "done" | "now" | "wait" | "stop" | "todo";
export type Step = { key: StepKey; state: StepState; date: string | null };

export type DealGroup = "before" | "work" | "handed" | "lost";
/** the one word at the top of the card (message key `tag_<key>`), its colour and the progress % in work */
export type DealTag = { key: "surveyBooked" | "awaitSurvey" | "pricing" | "revising" | "offerSent" | "changes" | "accepted" | "contractDraft" | "contractSent" | "signed" | "work" | "handed" | "lost"; tone: "clay" | "amber" | "green" | "red"; progress?: number };

export type RewardView =
  | { kind: "expected"; min: number; max: number; note: { key: "byOffer"; date: string | null } | { key: "options" } }
  | { kind: "contract"; amount: number; state: "confirmed" | "due" | "partly" | "paid"; left: number; paidOn: string | null; vouchers: { number: string; paid_on: string; amount: number }[] }
  | { kind: "none"; reason: "lost" | "cancelled" };

export type DealView = { steps: Step[]; group: DealGroup; tag: DealTag; reward: RewardView | null };

const day = (d: string | null | undefined) => (d ? d.slice(0, 10) : null);

export function dealView(d: PartnerDeal): DealView {
  const st: Record<StepKey, Step> = Object.fromEntries(STEP_KEYS.map((k) => [k, { key: k, state: "todo", date: null }])) as Record<StepKey, Step>;
  const set = (k: StepKey, state: StepState, date: string | null | undefined = null) => (st[k] = { key: k, state, date: day(date) });
  const o = d.offer ?? null;
  const c = d.contract ?? null;
  const priced = !!o || !!c;
  const steps = () => STEP_KEYS.map((k) => st[k]);

  // the survey: its day when there is one; a client priced without one (totals) has passed it
  if (d.survey) set("survey", d.survey.done || priced ? "done" : "now", d.survey.date);
  else if (priced) set("survey", "done");
  else set("survey", "now");
  if (!priced) {
    return { steps: steps(), group: "before", tag: d.survey && !d.survey.done ? { key: "surveyBooked", tone: "clay" } : d.survey ? { key: "pricing", tone: "clay" } : { key: "awaitSurvey", tone: "clay" }, reward: null };
  }
  const offered = o && o.status !== "revising" ? o.date ?? null : null;
  const reward = rewardView(d);

  // stopped: a cancelled contract, a declined or expired offer
  if (c?.status === "cancelled") {
    set("offer", "done", offered);
    set("answer", "done", o?.decided_at);
    set("contract", "stop");
    return { steps: steps(), group: "lost", tag: { key: "lost", tone: "red" }, reward: reward ?? { kind: "none", reason: "cancelled" } };
  }
  if (!c && o && (d.stale || o.decision === "rejected" || o.status === "rejected" || o.status === "expired")) {
    set("offer", "done", offered);
    set("answer", "stop", o.decision === "rejected" ? o.decided_at : null);
    return { steps: steps(), group: "lost", tag: { key: "lost", tone: "red" }, reward: { kind: "none", reason: "lost" } };
  }

  if (!c) {
    if (o?.status === "revising") {
      set("offer", "now");
      return { steps: steps(), group: "before", tag: { key: "revising", tone: "clay" }, reward };
    }
    set("offer", "done", offered);
    if (o?.decision === "accepted") {
      set("answer", "done", o.decided_at);
      set("contract", "now");
      return { steps: steps(), group: "before", tag: { key: "accepted", tone: "clay" }, reward };
    }
    if (o?.decision === "changes_requested") {
      set("answer", "wait", o.decided_at);
      return { steps: steps(), group: "before", tag: { key: "changes", tone: "amber" }, reward };
    }
    set("answer", "wait");
    return { steps: steps(), group: "before", tag: { key: "offerSent", tone: "clay" }, reward };
  }

  // a contract: the offer was agreed (on his page, or by word)
  set("offer", "done", offered);
  set("answer", "done", o?.decision === "accepted" ? o.decided_at : c.accepted_at);
  if (c.status === "draft") {
    set("contract", "now");
    return { steps: steps(), group: "before", tag: { key: "contractDraft", tone: "clay" }, reward };
  }
  if (c.status === "sent") {
    set("contract", "wait");
    return { steps: steps(), group: "before", tag: { key: "contractSent", tone: "clay" }, reward };
  }
  set("contract", "done", c.accepted_at);
  if (d.handover_at) {
    set("work", "done", d.work?.started_at);
    set("handover", "done", d.handover_at);
    return { steps: steps(), group: "handed", tag: { key: "handed", tone: "green" }, reward };
  }
  const progress = Math.max(0, Math.min(100, Math.round(d.work?.progress ?? 0)));
  const started = !!d.work?.started_at || progress > 0;
  set("work", "now", d.work?.started_at);
  return { steps: steps(), group: "work", tag: started ? { key: "work", tone: "clay", progress } : { key: "signed", tone: "clay" }, reward };
}

function rewardView(d: PartnerDeal): RewardView | null {
  const r = d.reward;
  if (!r) return null;
  if (r.kind === "expected") {
    const min = Number(r.min), max = Number(r.max);
    return { kind: "expected", min, max, note: max - min > 0.005 ? { key: "options" } : { key: "byOffer", date: day(d.offer?.date) } };
  }
  if (r.status === "cancelled") return { kind: "none", reason: "cancelled" };
  const amount = Number(r.amount), paid = Number(r.paid_amount ?? 0);
  const left = Math.max(0, Math.round((amount - paid) * 100) / 100);
  const vouchers = (r.vouchers ?? []).map((v) => ({ ...v, amount: Number(v.amount) }));
  const paidOn = vouchers.length ? vouchers[vouchers.length - 1].paid_on : null;
  const state = r.status === "paid" || (paid > 0 && left === 0) ? "paid" : paid > 0 ? "partly" : r.status === "due" ? "due" : "confirmed";
  return { kind: "contract", amount, state, left, paidOn, vouchers };
}

/** The figures at the top: his clients, expected (the lower end of an offer's range + signed rewards not due yet), due, paid. */
export function partnerTotals(deals: PartnerDeal[]) {
  const contracts = deals.flatMap((d) => (d.reward?.kind === "contract" ? [{ status: d.reward.status, amount: Number(d.reward.amount), paid_amount: Number(d.reward.paid_amount ?? 0) }] : []));
  const k = commissionTotals(contracts);
  const offers = deals.reduce((a, d) => a + (d.reward?.kind === "expected" ? Number(d.reward.min) : 0), 0);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return { clients: new Set(deals.map((d) => d.ref ?? d.client)).size, expected: r2(offers + k.expected), due: k.due, paid: k.paid };
}

export const DEAL_GROUPS = ["all", "before", "work", "handed", "lost"] as const;
export type DealFilter = (typeof DEAL_GROUPS)[number];
