import { describe, expect, it } from "vitest";
import { subDueFlows } from "@/lib/finance";

describe("his payments not due yet are expected with their stage (owner, Dec 2026)", () => {
  const stages = ["توريد الأجهزة", "التمديد والتركيب", "البرمجة والتشغيل", "التسليم"].map((name, i) => ({ contract_id: "k", seq: i + 1, name }));
  const contracts = new Map([["k", { start_date: "2026-12-14", days: 20 }]]);
  it("the supply stage a quarter in, the last stage at delivery; what fell due isn't counted again", () => {
    const flows = subDueFlows([
      { id: "d1", contract_id: "k", amount: 3191.25, event: "signing", stage: null, due_at: "2026-12-13T10:00:00Z" },
      { id: "d2", contract_id: "k", amount: 2553, event: "stage", stage: "توريد الأجهزة", due_at: null },
      { id: "d3", contract_id: "k", amount: 638.25, event: "stage", stage: "التسليم", due_at: null },
    ], stages, contracts, "2026-12-13");
    expect(flows).toEqual([
      { date: "2026-12-19", amount: 2553, label: "subcontractors", kind: "subcontractors" },
      { date: "2027-01-03", amount: 638.25, label: "subcontractors", kind: "subcontractors" },
    ]);
  });
  it("a stage date already past is today", () => {
    expect(subDueFlows([{ id: "d2", contract_id: "k", amount: 100, event: "stage", stage: "توريد الأجهزة", due_at: null }], stages, contracts, "2027-02-01")[0].date).toBe("2027-02-01");
  });
});

describe("paid ahead covers his next payments first (review, Dec 2026)", () => {
  const stages = ["توريد الأجهزة", "التمديد والتركيب", "البرمجة والتشغيل", "التسليم"].map((name, i) => ({ contract_id: "k", seq: i + 1, name }));
  const contracts = new Map([["k", { start_date: "2026-12-14", days: 20 }]]);
  it("6,000 paid on 3,191.25 earned: of 2,553 + 638.25 only 382.50 is still to come", () => {
    const flows = subDueFlows([
      { id: "d3", agreement_id: "g", seq: 3, contract_id: "k", amount: 638.25, event: "stage", stage: "التسليم", due_at: null },
      { id: "d2", agreement_id: "g", seq: 2, contract_id: "k", amount: 2553, event: "stage", stage: "توريد الأجهزة", due_at: null },
    ], stages, contracts, "2026-12-13", new Map([["g", 6000 - 3191.25]]));
    expect(flows.map((f) => f.amount)).toEqual([382.5]);
  });
  it("another agreement's advance never lowers his", () => {
    const flows = subDueFlows([{ id: "d2", agreement_id: "g", seq: 2, contract_id: "k", amount: 2553, event: "stage", stage: "توريد الأجهزة", due_at: null }], stages, contracts, "2026-12-13", new Map([["h", 1000]]));
    expect(flows.map((f) => f.amount)).toEqual([2553]);
  });
});

describe("piece 4d: paid on the subcontractors' payday", () => {
  const stages = ["توريد الأجهزة", "التمديد والتركيب", "البرمجة والتشغيل", "التسليم"].map((name, i) => ({ contract_id: "k", seq: i + 1, name }));
  const contracts = new Map([["k", { start_date: "2026-12-14", days: 20 }]]);
  it("a stage expected on Saturday 19 Dec is paid Thursday 24; one expected on Sunday 3 Jan on Thursday 7 Jan", () => {
    const flows = subDueFlows([
      { id: "d2", contract_id: "k", amount: 2553, event: "stage", stage: "توريد الأجهزة", due_at: null },
      { id: "d3", contract_id: "k", amount: 638.25, event: "stage", stage: "التسليم", due_at: null },
    ], stages, contracts, "2026-12-13", new Map(), 4);
    expect(flows.map((f) => f.date)).toEqual(["2026-12-24", "2027-01-07"]);
  });
});

describe("piece 4d: what he is owed lands on its payday (criterion 2)", async () => {
  const { subPayFlows } = await import("@/lib/finance");
  it("late on today, the rest on its Thursday; one paid ahead never lowers another", () => {
    const flows = subPayFlows(
      [
        { sub: "a", day: "2026-12-07", recorded: "2026-12-07", amount: 2400 },
        { sub: "a", day: "2026-12-13", recorded: "2026-12-13", amount: 1800 },
        { sub: "a", day: "2026-12-16", recorded: "2026-12-16", amount: 1200 },
        { sub: "b", day: "2026-12-01", recorded: "2026-12-01", amount: 5000 },
        { sub: "b", day: "2026-12-15", recorded: "2026-12-15", amount: 5000 },
        { sub: "c", day: "2026-12-15", recorded: "2026-12-15", amount: 100 },
      ],
      new Map([["b", 5000], ["c", 900]]),
      4,
      "2026-12-16",
    );
    expect(flows).toEqual([
      { date: "2026-12-16", amount: 2400, label: "subcontractors", kind: "subcontractors" },
      { date: "2026-12-17", amount: 8000, label: "subcontractors", kind: "subcontractors" },
    ]);
  });
});
