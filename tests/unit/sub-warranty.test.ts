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
