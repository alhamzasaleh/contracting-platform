import { describe, expect, it } from "vitest";
import { visitPassed } from "@/lib/whatsapp/client-messages";

/** Owner, Dec 2026: the client never gets a visit time that has already passed — checked again when the message is sent. */
describe("visitPassed (Riyadh time)", () => {
  // 2026-12-13 09:30 in Riyadh = 06:30 UTC
  const now = new Date("2026-12-13T06:30:00Z");
  it("a day before today has passed", () => expect(visitPassed({ date: "2026-12-12", time: "15:00:00" }, now)).toBe(true));
  it("today without a time has passed", () => expect(visitPassed({ date: "2026-12-13", time: null }, now)).toBe(true));
  it("today at a time already past has passed", () => expect(visitPassed({ date: "2026-12-13", time: "09:00:00" }, now)).toBe(true));
  it("today later is still ahead", () => expect(visitPassed({ date: "2026-12-13", time: "10:00:00" }, now)).toBe(false));
  it("tomorrow, with or without a time, is ahead", () => {
    expect(visitPassed({ date: "2026-12-14", time: null }, now)).toBe(false);
    expect(visitPassed({ date: "2026-12-14", time: "08:00" }, now)).toBe(false);
  });
  it("a Riyadh day that is still yesterday in UTC counts by Riyadh", () => {
    // 2026-12-13 01:00 Riyadh = 2026-12-12 22:00 UTC
    expect(visitPassed({ date: "2026-12-12", time: "23:00:00" }, new Date("2026-12-12T22:00:00Z"))).toBe(true);
  });
  it("no date at all is treated as passed (nothing to tell him)", () => expect(visitPassed({}, now)).toBe(true));
});
