import { describe, expect, it } from "vitest";
import { nextPayday, payLines, subPayState, workRaises } from "@/lib/subcontractors/payday";

/*
 * Piece 4d (Abdulaziz's sheet, Saleh Dec 2026): subcontractors are paid on one weekday (Thursday by
 * default). A work line is due from the later of its date and the day it was recorded; it is paid on the
 * first payday strictly after that (the week closes on Wednesday). Oldest first; late from the day after
 * a payday that passed with it unpaid. Days: Dec 2026 — Thu 3, 10, 17, 24, 31; today Wed 16.
 */
const THU = 4;
const line = (day: string, amount: number, recorded = day) => ({ day, recorded, amount });

describe("the first payday strictly after a day", () => {
  it("Sat–Wed → that week's Thursday; Thu / Fri → the next one", () => {
    expect(nextPayday("2026-12-12", THU)).toBe("2026-12-17");
    expect(nextPayday("2026-12-16", THU)).toBe("2026-12-17");
    expect(nextPayday("2026-12-17", THU)).toBe("2026-12-24");
    expect(nextPayday("2026-12-18", THU)).toBe("2026-12-24");
  });
  it("another payday (Wednesday)", () => {
    expect(nextPayday("2026-12-16", 3)).toBe("2026-12-23");
    expect(nextPayday("2026-12-13", 3)).toBe("2026-12-16");
  });
});

// «أبو فهد»: A1 Mon 7 (2,400) · A2 Sun 13 (1,800) · A3 Wed 16 (1,200), nothing paid
const abuFahd = [line("2026-12-07", 2400), line("2026-12-13", 1800), line("2026-12-16", 1200)];

describe("criterion 1: on Wednesday 16", () => {
  it("late since Thursday 10 (6 days) 2,400; next payday Thursday 17: 3,000; owed 5,400", () => {
    const s = subPayState(abuFahd, 0, THU, "2026-12-16");
    expect(s.owed).toBe(5400);
    expect(s.late).toEqual({ since: "2026-12-10", days: 6, amount: 2400 });
    expect(s.next).toEqual({ payday: "2026-12-17", amount: 3000 });
    expect(s.flows).toEqual([
      { payday: "2026-12-10", amount: 2400 },
      { payday: "2026-12-17", amount: 3000 },
    ]);
  });
  it("«الإتقان»: covered 25 % then 5,000 due Thursday 17, not late", () => {
    const s = subPayState([line("2026-12-01", 5000), line("2026-12-15", 5000)], 5000, THU, "2026-12-16");
    expect(s.late).toBeNull();
    expect(s.next).toEqual({ payday: "2026-12-17", amount: 5000 });
  });
});

describe("criterion 4: recorded on Thursday itself", () => {
  it("is paid the next Thursday", () => {
    const s = subPayState([line("2026-12-17", 600)], 0, THU, "2026-12-17");
    expect(s.next).toEqual({ payday: "2026-12-24", amount: 600 });
    expect(s.late).toBeNull();
  });
});

describe("criterion 5: recorded late with an old date", () => {
  it("due from the day recorded: Saturday 19 → Thursday 24, never late on the 19th", () => {
    const s = subPayState([line("2026-12-09", 960, "2026-12-19")], 0, THU, "2026-12-19");
    expect(s.late).toBeNull();
    expect(s.next).toEqual({ payday: "2026-12-24", amount: 960 });
  });
});

describe("criterion 6: a partial payment covers the oldest first", () => {
  it("3,000 on Thursday 17 → on Friday 18 late since 17 (1 day) 2,400; A4 600 due on the 24th", () => {
    const s = subPayState([...abuFahd, line("2026-12-17", 600)], 3000, THU, "2026-12-18");
    expect(s.late).toEqual({ since: "2026-12-17", days: 1, amount: 2400 });
    expect(s.next).toEqual({ payday: "2026-12-24", amount: 600 });
    expect(s.owed).toBe(3000);
  });
});

describe("criterion 9: paid ahead", () => {
  it("nothing owed, nothing late, no flows", () => {
    const s = subPayState([line("2026-12-01", 5000), line("2026-12-10", 5000)], 12000, THU, "2026-12-16");
    expect(s).toEqual({ owed: 0, late: null, next: null, flows: [] });
  });
});

describe("criterion 10: a cancelled voucher", () => {
  it("the 1 Dec line is uncovered again: late since Thursday 3 (13 days)", () => {
    const s = subPayState([line("2026-12-01", 5000), line("2026-12-15", 5000)], 0, THU, "2026-12-16");
    expect(s.late).toEqual({ since: "2026-12-03", days: 13, amount: 5000 });
  });
});

describe("criterion 16: payday moved to Wednesday", () => {
  it("A2 (Sunday 13) due today, not late; A3 (Wednesday 16) on the 23rd", () => {
    const s = subPayState(abuFahd.slice(1), 0, 3, "2026-12-16");
    expect(s.late).toBeNull();
    expect(s.next).toEqual({ payday: "2026-12-16", amount: 1800 });
    expect(s.flows).toEqual([
      { payday: "2026-12-16", amount: 1800 },
      { payday: "2026-12-23", amount: 1200 },
    ]);
  });
});

describe("halalas", () => {
  it("thirds paid in full: no float leftovers", () => {
    expect(subPayState([line("2026-12-07", 33.33), line("2026-12-07", 33.33), line("2026-12-07", 33.34)], 100, THU, "2026-12-16")).toEqual({ owed: 0, late: null, next: null, flows: [] });
    const s = subPayState([line("2026-12-07", 0.1), line("2026-12-08", 0.2), line("2026-12-15", 0.01)], 0.3, THU, "2026-12-16");
    expect(s.late).toBeNull();
    expect(s.next).toEqual({ payday: "2026-12-17", amount: 0.01 });
  });
});

/*
 * Abdulaziz's decision (Dec 2026): every INCREASE of a work line's amount is a new obligation known on the
 * day of the increase — due from that Riyadh day (paid the first Thursday after it); a decrease takes off
 * the newest increases first, then the line itself. The database keeps the increases
 * (`subcontractor_work.raises`) by a trigger; the line's own part stays dated by when it was recorded.
 */
describe("a line increased later is due from the day of the increase", () => {
  // Abu Fahd: 2,400 dated Mon 7, recorded the same day, paid 2,400 on Thursday 10
  const linesOf = (amount: number, raises: { a: number; d: string }[]) => payLines({ work_date: "2026-12-07", recorded: "2026-12-07", amount, raises });

  it("raised to 2,700 on Wednesday 16: 300 due Thursday 17, nothing late", () => {
    const raises = workRaises([], 2400, 2700, "2026-12-16");
    expect(raises).toEqual([{ a: 300, d: "2026-12-16" }]);
    expect(linesOf(2700, raises)).toEqual([{ day: "2026-12-07", recorded: "2026-12-07", amount: 2400 }, { day: "2026-12-07", recorded: "2026-12-16", amount: 300 }]);
    const s = subPayState(linesOf(2700, raises), 2400, THU, "2026-12-16");
    expect(s.late).toBeNull();
    expect(s.next).toEqual({ payday: "2026-12-17", amount: 300 });
    expect(s.owed).toBe(300);
  });
  it("raised on Thursday 17 itself: due Thursday 24", () => {
    const s = subPayState(linesOf(2700, workRaises(null, 2400, 2700, "2026-12-17")), 2400, THU, "2026-12-17");
    expect(s.late).toBeNull();
    expect(s.next).toEqual({ payday: "2026-12-24", amount: 300 });
  });
  it("then lowered to 2,600: the increase becomes 200", () => {
    const raised = workRaises([], 2400, 2700, "2026-12-16");
    expect(workRaises(raised, 2700, 2600, "2026-12-16")).toEqual([{ a: 200, d: "2026-12-16" }]);
  });
  it("lowered to 2,000: the increase is gone, 400 paid ahead", () => {
    const raised = workRaises([], 2400, 2700, "2026-12-16");
    const raises = workRaises(raised, 2700, 2000, "2026-12-16");
    expect(raises).toEqual([]);
    const s = subPayState(linesOf(2000, raises), 2400, THU, "2026-12-16");
    expect(s.owed).toBe(0);
    expect(s.flows).toEqual([]);
  });
  it("two increases: a cut takes the newest first", () => {
    const r1 = workRaises([], 1000, 1200, "2026-12-14");
    const r2 = workRaises(r1, 1200, 1500, "2026-12-16");
    expect(workRaises(r2, 1500, 1100, "2026-12-16")).toEqual([{ a: 100, d: "2026-12-14" }]);
  });
  it("his VAT added on the 16th: 3,000 dated 1 Dec paid on the 3rd becomes 3,450 → 450 due Thursday 17", () => {
    const raises = workRaises([], 3000, 3450, "2026-12-16");
    const s = subPayState(payLines({ work_date: "2026-12-01", recorded: "2026-12-01", amount: 3450, raises }), 3000, THU, "2026-12-16");
    expect(s.late).toBeNull();
    expect(s.next).toEqual({ payday: "2026-12-17", amount: 450 });
  });
  it("a line never raised is one pay line on the day it was recorded", () => {
    expect(payLines({ work_date: "2026-12-07", recorded: "2026-12-09", amount: 100 })).toEqual([{ day: "2026-12-07", recorded: "2026-12-09", amount: 100 }]);
  });
});
