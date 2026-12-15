import { describe, expect, it } from "vitest";
import { agreementTotal, splitLine, workAmount } from "@/lib/subcontractors";

/** A subcontractor's VAT on screen (piece 2a): the same rule as the database's split (Abdulaziz's figures). */
const reg = { rate: 15, inclusive: false, since: "2026-11-01" };
describe("a work line's split", () => {
  it("registered, before VAT: 2,250 + 337.50 = 2,587.50; half a halala away from zero (74.925 → 74.93)", () => {
    expect(splitLine(2250, reg, "2026-12-01")).toEqual({ net: 2250, vat: 337.5, amount: 2587.5 });
    expect(splitLine(499.5, reg, "2026-12-01")).toEqual({ net: 499.5, vat: 74.93, amount: 574.43 });
  });
  it("registered, inclusive: 3,191.25 = 2,775.00 + 416.25", () => {
    expect(splitLine(3191.25, { ...reg, inclusive: true }, "2026-12-01")).toEqual({ net: 2775, vat: 416.25, amount: 3191.25 });
  });
  it("before his registration date, or not registered: no VAT", () => {
    expect(splitLine(1440, { ...reg, since: "2026-12-08" }, "2026-12-01")).toEqual({ net: 1440, vat: 0, amount: 1440 });
    expect(splitLine(1440, { ...reg, since: null }, "2026-12-09")).toEqual({ net: 1440, vat: 0, amount: 1440 });
    expect(splitLine(1440, undefined, "2026-12-09")).toEqual({ net: 1440, vat: 0, amount: 1440 });
  });
});

describe("what a work entry earns, shown before saving", () => {
  it("150 m² × 15 for a registered subcontractor: 2,587.50", () => {
    expect(workAmount({ basis: "per_m2", rate: 15, quantity_m2: 400, vat: reg }, { quantity_m2: 150 }, "2026-12-01")).toBe(2587.5);
  });
});

describe("the agreement's value (rule 4): recorded work as recorded + the rest at today's VAT", () => {
  it("400 m² × 15 before VAT, registered: 6,900; with 250 m² recorded still 6,900", () => {
    const g = { basis: "per_m2" as const, rate: 15, quantity_m2: 400, vat: reg };
    expect(agreementTotal(g, [], "2026-12-15")).toBe(6900);
    expect(agreementTotal(g, [{ quantity_m2: 150, percent: null, amount: 2587.5 }, { quantity_m2: 100, percent: null, amount: 1725 }], "2026-12-15")).toBe(6900);
  });
  it("registered half way, 300 × 12: 1,440 before + the rest with VAT = 3,924 (C4)", () => {
    const g = { basis: "per_m2" as const, rate: 12, quantity_m2: 300, vat: { rate: 15, inclusive: false, since: "2026-12-08" } };
    expect(agreementTotal(g, [{ quantity_m2: 120, percent: null, amount: 1440 }], "2026-12-15")).toBe(3924);
  });
  it("a lump 11,500 before VAT: 13,225; inclusive: 11,500; not registered: 11,500", () => {
    expect(agreementTotal({ basis: "lump", rate: 11500, quantity_m2: null, vat: reg }, [], "2026-12-15")).toBe(13225);
    expect(agreementTotal({ basis: "lump", rate: 11500, quantity_m2: null, vat: { ...reg, inclusive: true } }, [], "2026-12-15")).toBe(11500);
    expect(agreementTotal({ basis: "lump", rate: 11500, quantity_m2: null }, [], "2026-12-15")).toBe(11500);
  });
});

describe("a work line as the project's cost (rule 9)", () => {
  it("before VAT while the company is registered on its day; the total before that; old rows the total", async () => {
    const { subWorkCost } = await import("@/lib/subcontractors");
    const line = { agreement_id: "g", amount: 6900, net: 6000, vat: 900, work_date: "2026-12-10" };
    expect(subWorkCost(line, "2026-10-01T09:00:00Z")).toBe(6000);
    expect(subWorkCost(line, "2026-12-11T09:00:00Z")).toBe(6900);
    expect(subWorkCost(line, null)).toBe(6900);
    expect(subWorkCost({ agreement_id: "g", amount: 500 }, "2026-01-01T00:00:00Z")).toBe(500);
  });
});

describe("his progress is the share of the job, not of the money", () => {
  it("50 % recorded before his registration reads 50 %, not 47 %", async () => {
    const { subSummary } = await import("@/lib/subcontractors");
    const g = { basis: "lump" as const, rate: 9000, quantity_m2: null, vat: { rate: 15, inclusive: false, since: "2026-12-01" }, work: [{ quantity_m2: null, percent: 50, amount: 4500 }] };
    expect(subSummary(g, 4500, 0).progress).toBe(50);
  });
});
