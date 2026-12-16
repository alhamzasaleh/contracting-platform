import { describe, expect, it } from "vitest";
import { subLinkState, SUB_LINK_SOON } from "@/lib/subcontractors/link";

/*
 * Piece 4b (Abdulaziz's sheet, Dec 2026): his page link for 90 days. A link issued Wednesday 16 Dec 2026
 * 10:00 Riyadh is valid to the end of 16 Mar 2027 (expires_at = 17 Mar 00:00 Riyadh = 16 Mar 21:00 UTC).
 */
const EXP = "2027-03-16T21:00:00Z";
const at = (iso: string) => new Date(iso);

describe("his page link's state on his card", () => {
  it("live: valid until its last day", () => {
    expect(subLinkState({ expires_at: EXP }, at("2026-12-16T07:00:00Z"), true)).toEqual({ kind: "active", until: "2027-03-16", days: 90 });
  });
  it("ending within a week while he has something to follow: said with the days left — the bell's own rule (4ح)", () => {
    expect(subLinkState({ expires_at: EXP }, at("2027-03-10T09:00:00Z"), true)).toEqual({ kind: "soon", until: "2027-03-16", days: 6 });
    // 13 days ahead: not yet (it was 14 before 4ح — the card and the bell disagreed, Sara)
    expect(subLinkState({ expires_at: EXP }, at("2027-03-03T09:00:00Z"), true).kind).toBe("active");
    expect(SUB_LINK_SOON).toBe(7);
  });
  it("ending soon with no running agreement: just its date", () => {
    expect(subLinkState({ expires_at: EXP }, at("2027-03-03T09:00:00Z"), false).kind).toBe("active");
  });
  it("its last day still opens; from Riyadh midnight it's expired, on the day it ended", () => {
    expect(subLinkState({ expires_at: EXP }, at("2027-03-16T20:59:00Z"), true).kind).toBe("soon");
    expect(subLinkState({ expires_at: EXP }, at("2027-03-16T21:00:00Z"), true)).toEqual({ kind: "expired", until: "2027-03-16", days: 0 });
  });
  it("no link", () => {
    expect(subLinkState(null, at("2027-03-03T09:00:00Z"), true)).toEqual({ kind: "none", until: null, days: 0 });
  });
});
