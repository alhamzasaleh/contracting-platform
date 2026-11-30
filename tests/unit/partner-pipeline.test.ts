import { describe, expect, it } from "vitest";
import { dealView, partnerTotals, type PartnerDeal } from "@/lib/marketers/pipeline";

const base: PartnerDeal = { client: "أبو فهد", since: "2026-11-01" };
const states = (d: PartnerDeal) => dealView(d).steps.map((s) => s.state).join(" ");
const dates = (d: PartnerDeal) => dealView(d).steps.map((s) => s.date);

describe("the partner's timeline", () => {
  it("a survey booked: now, with its day; nothing else", () => {
    const d = { ...base, survey: { date: "2026-12-03", done: false } };
    expect(states(d)).toBe("now todo todo todo todo todo");
    expect(dates(d)[0]).toBe("2026-12-03");
    expect(dealView(d).tag.key).toBe("surveyBooked");
    expect(dealView(d).reward).toBeNull();
  });

  it("no survey yet / survey done and not priced", () => {
    expect(dealView(base).tag.key).toBe("awaitSurvey");
    const d = { ...base, survey: { date: "2026-11-20", done: true } };
    expect(states(d)).toBe("done todo todo todo todo todo");
    expect(dealView(d).tag.key).toBe("pricing");
  });

  it("the offer with the client: waiting for his answer, the expected reward by the offer's day", () => {
    const d: PartnerDeal = { ...base, survey: { date: "2026-11-20", done: true }, offer: { date: "2026-11-24", status: "issued" }, reward: { kind: "expected", min: 1840, max: 1840 } };
    expect(states(d)).toBe("done done wait todo todo todo");
    expect(dates(d).slice(0, 3)).toEqual(["2026-11-20", "2026-11-24", null]);
    expect(dealView(d).tag).toEqual({ key: "offerSent", tone: "clay" });
    expect(dealView(d).reward).toEqual({ kind: "expected", min: 1840, max: 1840, note: { key: "byOffer", date: "2026-11-24" } });
  });

  it("changes asked: amber with the day; options: a range", () => {
    const d: PartnerDeal = { ...base, survey: { date: "2026-11-12", done: true }, offer: { date: "2026-11-15", status: "issued", decision: "changes_requested", decided_at: "2026-11-17" }, reward: { kind: "expected", min: 1280, max: 1640 } };
    expect(states(d)).toBe("done done wait todo todo todo");
    expect(dates(d)[2]).toBe("2026-11-17");
    expect(dealView(d).tag).toEqual({ key: "changes", tone: "amber" });
    expect(dealView(d).reward).toMatchObject({ min: 1280, max: 1640, note: { key: "options" } });
  });

  it("being revised: the offer is now; no reward until issued again", () => {
    const d: PartnerDeal = { ...base, survey: { date: "2026-11-12", done: true }, offer: { status: "revising" } };
    expect(states(d)).toBe("done now todo todo todo todo");
    expect(dealView(d).tag.key).toBe("revising");
  });

  it("declined: stopped at the answer with its day, lost, no reward", () => {
    const d: PartnerDeal = { ...base, survey: { date: "2026-10-03", done: true }, offer: { date: "2026-10-06", status: "rejected", decision: "rejected", decided_at: "2026-10-12" } };
    expect(states(d)).toBe("done done stop todo todo todo");
    expect(dates(d)[2]).toBe("2026-10-12");
    expect(dealView(d)).toMatchObject({ group: "lost", tag: { key: "lost", tone: "red" }, reward: { kind: "none", reason: "lost" } });
    // expired without an answer: lost too, no day
    expect(states({ ...d, offer: { date: "2026-10-06", status: "expired" } })).toBe("done done stop todo todo todo");
    // no answer long after the offer / agreed and no contract for 30 days (the database says stale)
    const stale: PartnerDeal = { ...base, stale: true, offer: { date: "2026-08-01", status: "issued", decision: "accepted", decided_at: "2026-08-03" } };
    expect(states(stale)).toBe("done done stop todo todo todo");
    expect(dealView(stale).group).toBe("lost");
  });

  it("accepted on his page → the contract is being prepared, then sent (waiting for the signature)", () => {
    const o = { date: "2026-11-06", status: "accepted", decision: "accepted" as const, decided_at: "2026-11-08" };
    expect(states({ ...base, offer: o })).toBe("done done done now todo todo");
    const sent: PartnerDeal = { ...base, offer: o, contract: { number: "C-2026-004", status: "sent", accepted_at: null }, reward: { kind: "expected", min: 900, max: 900 } };
    expect(states(sent)).toBe("done done done wait todo todo");
    expect(dealView(sent).tag.key).toBe("contractSent");
    expect(dealView(sent).group).toBe("before");
  });

  it("signed and under way: progress % in the tag, the reward confirmed", () => {
    const d: PartnerDeal = {
      ...base,
      survey: { date: "2026-11-04", done: true },
      offer: { date: "2026-11-06", status: "accepted", decision: "accepted", decided_at: "2026-11-08" },
      contract: { number: "C-2026-004", status: "accepted", accepted_at: "2026-11-10" },
      work: { started_at: "2026-11-15", progress: 60 },
      reward: { kind: "contract", amount: 2120, paid_amount: 0, status: "expected", vouchers: [] },
    };
    expect(states(d)).toBe("done done done done now todo");
    expect(dates(d)).toEqual(["2026-11-04", "2026-11-06", "2026-11-08", "2026-11-10", "2026-11-15", null]);
    expect(dealView(d)).toMatchObject({ group: "work", tag: { key: "work", progress: 60 }, reward: { kind: "contract", state: "confirmed", amount: 2120 } });
    // signed, work not started yet
    expect(dealView({ ...d, work: { started_at: null, progress: 0 } }).tag.key).toBe("signed");
    // a verbal agreement (no answer on the page): the answer takes the signing day
    expect(dates({ ...d, offer: { date: "2026-11-06", status: "issued" } })[2]).toBe("2026-11-10");
  });

  it("handed over and paid: all done, the voucher's day", () => {
    const d: PartnerDeal = {
      ...base,
      offer: { date: "2026-10-09", status: "accepted" },
      contract: { number: "C-2026-001", status: "accepted", accepted_at: "2026-10-13" },
      work: { started_at: "2026-10-20", progress: 100 },
      handover_at: "2026-11-14",
      reward: { kind: "contract", amount: 1450, paid_amount: 1450, status: "paid", vouchers: [{ number: "PV-2026-001", paid_on: "2026-11-16", amount: 1450 }] },
    };
    expect(states(d)).toBe("done done done done done done");
    expect(dealView(d)).toMatchObject({ group: "handed", tag: { key: "handed", tone: "green" }, reward: { state: "paid", paidOn: "2026-11-16", left: 0 } });
    // raised after paying (a signed measurement): partly paid, what is left
    expect(dealView({ ...d, reward: { ...d.reward!, amount: 1600, status: "expected" } as PartnerDeal["reward"] }).reward).toMatchObject({ state: "partly", left: 150 });
  });

  it("a cancelled contract: stopped at the contract, no reward", () => {
    const d: PartnerDeal = { ...base, offer: { date: "2026-10-09", status: "accepted" }, contract: { number: "C-2026-002", status: "cancelled", accepted_at: null }, reward: { kind: "contract", amount: 500, paid_amount: 0, status: "cancelled", vouchers: [] } };
    expect(states(d)).toBe("done done done stop todo todo");
    expect(dealView(d)).toMatchObject({ group: "lost", reward: { kind: "none", reason: "cancelled" } });
  });

  it("totals: clients counted once; expected = the low end of offers + signed not due; due; paid", () => {
    const deals: PartnerDeal[] = [
      { ...base, reward: { kind: "expected", min: 1280, max: 1640 } },
      { ...base, client: "ب", reward: { kind: "contract", amount: 2120, paid_amount: 0, status: "expected", vouchers: [] } },
      { ...base, client: "ج", reward: { kind: "contract", amount: 700, paid_amount: 0, status: "due", vouchers: [] } },
      { ...base, client: "د", reward: { kind: "contract", amount: 1450, paid_amount: 1450, status: "paid", vouchers: [] } },
      { ...base, client: "هـ", reward: { kind: "contract", amount: 300, paid_amount: 0, status: "cancelled", vouchers: [] } },
    ];
    expect(partnerTotals(deals)).toEqual({ clients: 5, expected: 3400, due: 700, paid: 1450 });
    // two clients sharing a name are two; one client with two offers is one
    expect(partnerTotals([{ ...base, ref: "a" }, { ...base, ref: "b" }, { ...base, ref: "a" }]).clients).toBe(2);
  });
});
