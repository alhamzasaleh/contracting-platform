import { describe, expect, it } from "vitest";
import { subWarranty } from "@/lib/subcontractors/link";

/* Piece 4c (Abdulaziz's sheet): his warranty follows the project's — C-2026-003 handed over Thursday 14 Jan 2027, 6 months. */
describe("his warranty line", () => {
  it("before the handover: the months, starting at the handover", () => {
    expect(subWarranty({ months: 6, handover_on: null, ends_on: null }, "2026-12-20")).toEqual({ kind: "before", months: 6, from: null, until: null });
  });
  it("after it: from the handover to the client's own end", () => {
    expect(subWarranty({ months: 6, handover_on: "2027-01-14", ends_on: "2027-07-14" }, "2027-03-01")).toEqual({ kind: "running", months: 6, from: "2027-01-14", until: "2027-07-14" });
    expect(subWarranty({ months: 6, handover_on: "2027-01-14", ends_on: "2027-07-14" }, "2027-07-14")?.kind).toBe("running");
  });
  it("after its last day: ended", () => {
    expect(subWarranty({ months: 6, handover_on: "2027-01-14", ends_on: "2027-07-14" }, "2027-07-15")?.kind).toBe("ended");
  });
  it("no warranty: nothing", () => {
    expect(subWarranty(null, "2027-03-01")).toBeNull();
    expect(subWarranty(undefined, "2027-03-01")).toBeNull();
  });
});

// Munira (piece 4c): a subcontractor whose team was booked then replaced did no work — never named on a repair
describe("who did the works on a project", async () => {
  const { workedOn } = await import("@/lib/subcontractors/link");
  const row = (number: string, status: string, done_m2: number, done_percent: number) => ({ subcontractor_number: number, name: number, scope: null, status, done_m2, done_percent });
  it("work recorded, or still running: named once each", () => {
    expect(workedOn([row("SC-1", "closed", 120, 0), row("SC-2", "active", 0, 0), row("SC-1", "active", 0, 0), row("SC-3", "closed", 0, 40)])).toEqual([
      { number: "SC-1", name: "SC-1" },
      { number: "SC-2", name: "SC-2" },
      { number: "SC-3", name: "SC-3" },
    ]);
  });
  it("a closed agreement with nothing done: not named", () => {
    expect(workedOn([row("SC-9", "closed", 0, 0)])).toEqual([]);
  });
});

describe("what he did on the project, next to his name (Sara)", async () => {
  const { workedOn } = await import("@/lib/subcontractors/link");
  it("his scopes on the project", () => {
    expect(workedOn([{ subcontractor_number: "SC-1", name: "أبو فهد", scope: "أسقف المجلس", status: "closed", done_m2: 80, done_percent: 0 }, { subcontractor_number: "SC-1", name: "أبو فهد", scope: "قواطع", status: "active", done_m2: 0, done_percent: 0 }])).toEqual([{ number: "SC-1", name: "أبو فهد", scope: "أسقف المجلس، قواطع" }]);
  });
});
