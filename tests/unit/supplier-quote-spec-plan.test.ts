import { describe, expect, it } from "vitest";
import { planSpecLines } from "@/lib/catalogue/supplier-quote";

const NONE = { gauge_mm: null, width_mm: null, thickness_mm: null };
const C = { materialId: "c", category: "c_channel", specs: {} };
const C5 = { materialId: "c", category: "c_channel", specs: { gauge_mm: 0.5 } };
const STUD = { materialId: "s", category: "stud", specs: {} };
const BOARD = { materialId: "b", category: "gypsum_board", specs: { board_type: "normal", thickness_mm: 12.5 } };
const B125 = { gauge_mm: null, width_mm: null, thickness_mm: 12.5 };

describe("planSpecLines — each gauge an option of the same material, never a new material", () => {
  it("sets the gauge on our unspecced option, and adds one option for another gauge shared by two lines", () => {
    const r = planSpecLines(
      [
        { mode: "set", baseGroupId: "c", baseOption: NONE, specs: { gauge_mm: 0.5 } },
        { mode: "new", baseGroupId: "c", baseOption: NONE, specs: { gauge_mm: 0.4 } },
        { mode: "new", baseGroupId: "c", baseOption: NONE, specs: { gauge_mm: 0.4 } },
        null,
      ],
      [C, STUD],
    );
    expect(r).toEqual({
      plans: [
        { kind: "set", groupId: "c", option: NONE, specs: { gauge_mm: 0.5 } },
        { kind: "new", groupId: "c", option: { ...NONE, gauge_mm: 0.4 }, key: "c#0.4||" },
        { kind: "new", groupId: "c", option: { ...NONE, gauge_mm: 0.4 }, key: "c#0.4||" },
        null,
      ],
    });
  });
  it("a new option equal to one another line sets reuses it", () => {
    const r = planSpecLines(
      [
        { mode: "set", baseGroupId: "c", baseOption: NONE, specs: { gauge_mm: 0.5 } },
        { mode: "new", baseGroupId: "c", baseOption: NONE, specs: { gauge_mm: 0.5 } },
      ],
      [C],
    );
    expect(r).toEqual({ plans: [expect.objectContaining({ kind: "set" }), expect.objectContaining({ kind: "existing", groupId: "c", key: "c#0.5||" })] });
  });
  it("an option already on file is used, never added twice", () => {
    const r = planSpecLines([{ mode: "new", baseGroupId: "c", baseOption: NONE, specs: { gauge_mm: 0.5 } }], [C, C5]);
    expect(r).toEqual({ plans: [expect.objectContaining({ kind: "existing", groupId: "c" })] });
  });
  it("refuses two gauges set on one option, a gauge over another, and a spec foreign to the category", () => {
    expect(
      planSpecLines(
        [
          { mode: "set", baseGroupId: "c", baseOption: NONE, specs: { gauge_mm: 0.5 } },
          { mode: "set", baseGroupId: "c", baseOption: NONE, specs: { gauge_mm: 0.4 } },
        ],
        [C],
      ),
    ).toEqual({ error: "specTwice" });
    expect(planSpecLines([{ mode: "set", baseGroupId: "c", baseOption: { ...NONE, gauge_mm: 0.5 }, specs: { gauge_mm: 0.4 } }], [C5])).toEqual({ error: "invalid" });
    expect(planSpecLines([{ mode: "new", baseGroupId: "c", baseOption: NONE, specs: { width_mm: 75 } }], [C])).toEqual({ error: "invalid" });
    expect(planSpecLines([{ mode: "set", baseGroupId: "b", baseOption: B125, specs: { board_type: "moisture" } }], [BOARD])).toEqual({ error: "invalid" });
    expect(planSpecLines([{ mode: "set", baseGroupId: "c", baseOption: { ...NONE, gauge_mm: 0.6 }, specs: { gauge_mm: 0.6 } }], [C])).toEqual({ error: "invalid" });
  });
  it("a stud takes its width and gauge together", () => {
    expect(planSpecLines([{ mode: "new", baseGroupId: "s", baseOption: NONE, specs: { gauge_mm: 0.5, width_mm: 75 } }], [STUD])).toEqual({
      plans: [{ kind: "new", groupId: "s", option: { gauge_mm: 0.5, width_mm: 75, thickness_mm: null }, key: "s#0.5|75|" }],
    });
  });
  it("a new thickness of our board is an option of the same board material", () => {
    const r = planSpecLines([{ mode: "new", baseGroupId: "b", baseOption: B125, specs: { thickness_mm: 15 } }], [BOARD]);
    expect(r).toEqual({ plans: [{ kind: "new", groupId: "b", option: { ...NONE, thickness_mm: 15 }, key: "b#||15" }] });
  });
});
