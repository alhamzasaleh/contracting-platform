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
