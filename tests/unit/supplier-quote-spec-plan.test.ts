import { describe, expect, it } from "vitest";
import { planSpecLines } from "@/lib/catalogue/supplier-quote";

const C = { id: "c", category: "c_channel", specs: {} };
const C5 = { id: "c5", category: "c_channel", specs: { gauge_mm: 0.5 } };
const STUD = { id: "s", category: "stud", specs: {} };
const BOARD = { id: "b", category: "gypsum_board", specs: { board_type: "normal", thickness_mm: 12.5 } };

describe("planSpecLines — each gauge its own material, never a duplicate", () => {
  it("sets the gauge on ours, and makes one new material for another gauge shared by two lines", () => {
    const r = planSpecLines(
      [
        { mode: "set", baseGroupId: "c", specs: { gauge_mm: 0.5 } },
        { mode: "new", baseGroupId: "c", specs: { gauge_mm: 0.4 } },
        { mode: "new", baseGroupId: "c", specs: { gauge_mm: 0.4 } },
        null,
      ],
      [C, STUD],
    );
    expect(r).toEqual({ plans: [{ kind: "set", groupId: "c" }, { kind: "new", baseGroupId: "c", key: 'c_channel:[null,0.4,null,null]' }, { kind: "new", baseGroupId: "c", key: 'c_channel:[null,0.4,null,null]' }, null] });
  });
  it("a new spec equal to one another line sets reuses that material", () => {
    const r = planSpecLines([{ mode: "set", baseGroupId: "c", specs: { gauge_mm: 0.5 } }, { mode: "new", baseGroupId: "c", specs: { gauge_mm: 0.5 } }], [C]);
    expect(r).toEqual({ plans: [{ kind: "set", groupId: "c" }, { kind: "existing", groupId: "c" }] });
  });
  it("a material of that spec already on file is used, never copied", () => {
    const r = planSpecLines([{ mode: "new", baseGroupId: "c", specs: { gauge_mm: 0.5 } }], [C, C5]);
    expect(r).toEqual({ plans: [{ kind: "existing", groupId: "c5" }] });
  });
  it("refuses two different gauges set on one material, a gauge over another, and a spec foreign to the category", () => {
    expect(planSpecLines([{ mode: "set", baseGroupId: "c", specs: { gauge_mm: 0.5 } }, { mode: "set", baseGroupId: "c", specs: { gauge_mm: 0.4 } }], [C])).toEqual({ error: "specTwice" });
    expect(planSpecLines([{ mode: "set", baseGroupId: "c5", specs: { gauge_mm: 0.4 } }], [C5])).toEqual({ error: "invalid" });
    expect(planSpecLines([{ mode: "new", baseGroupId: "c", specs: { width_mm: 75 } }], [C])).toEqual({ error: "invalid" });
    expect(planSpecLines([{ mode: "set", baseGroupId: "b", specs: { board_type: "moisture" } }], [BOARD])).toEqual({ error: "invalid" });
  });
  it("a stud takes its width and gauge together", () => {
    expect(planSpecLines([{ mode: "new", baseGroupId: "s", specs: { gauge_mm: 0.5, width_mm: 75 } }], [STUD])).toEqual({ plans: [{ kind: "new", baseGroupId: "s", key: "stud:[null,0.5,null,75]" }] });
  });

  it("a new thickness copies our board's type: a moisture board of that thickness isn't it", () => {
    const M15 = { id: "m15", category: "gypsum_board", specs: { board_type: "moisture", thickness_mm: 15 } };
    const r = planSpecLines([{ mode: "new", baseGroupId: "b", specs: { thickness_mm: 15 } }], [BOARD, M15]);
    expect(r).toEqual({ plans: [{ kind: "new", baseGroupId: "b", key: expect.stringContaining("normal") }] });
  });
});
