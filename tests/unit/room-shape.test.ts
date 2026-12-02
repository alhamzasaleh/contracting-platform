import { describe, expect, it } from "vitest";
import { roomArea, roomEdges, roomPerimeter, roomFromRow, type RoomShape } from "@/lib/survey/shape";
import { roomCeiling, roomWalls, surveyQuantities, type SurveyRoom } from "@/lib/survey";

/**
 * A room is one shape (owner, Dec 2026): its main rectangle plus parts — a recess, an L leg, an open
 * dressing area, a corridor of an open-plan space — and corners cut at an angle. A boundary with no
 * wall (a part's side on the room, or a side open to another tagged room) is never a wall: counted
 * twice it painted 7.8 m² of walls that don't exist in bedroom F2-08 of the owner's survey.
 */
const r2 = (x: number) => Math.round(x * 100) / 100;
const base: RoomShape = { length_m: 4.4, width_m: 3.9, parts: [], open_m: 0, area_m2: null, perimeter_m: null };

describe("room shape", () => {
  it("a plain rectangle is as before", () => {
    expect(r2(roomArea(base))).toBe(17.16);
    expect(r2(roomPerimeter(base))).toBe(16.6);
  });
  it("F2-08: the bedroom + its closet recess is one room, the shared side is no wall", () => {
    const f208: RoomShape = { ...base, parts: [{ kind: "add", length: 1.3, width: 0.55, open: 1.3 }] };
    expect(r2(roomArea(f208))).toBe(17.88);
    expect(r2(roomPerimeter(f208))).toBe(17.7); // 16.6 + 3.7 − 2 × 1.3 (was 20.3 as two rooms)
  });
  it("a cut corner: a triangle off the area, its slanted side instead of the two legs", () => {
    const cut: RoomShape = { ...base, parts: [{ kind: "cut", length: 1, width: 1, open: 0 }] };
    expect(r2(roomArea(cut))).toBe(16.66);
    expect(r2(roomPerimeter(cut))).toBe(r2(16.6 - 2 + Math.SQRT2));
  });
  it("a side open to another tagged space (open plan) isn't a wall", () => {
    expect(r2(roomPerimeter({ ...base, open_m: 2 }))).toBe(14.6);
  });
  it("a curved room: the owner's own area and perimeter win", () => {
    const curved: RoomShape = { ...base, area_m2: 20, perimeter_m: 18 };
    expect(roomArea(curved)).toBe(20);
    expect(r2(roomPerimeter(curved))).toBe(18);
  });
  it("never below zero", () => {
    expect(roomPerimeter({ ...base, open_m: 100 })).toBe(0);
    expect(roomArea({ ...base, parts: [{ kind: "cut", length: 9, width: 9, open: 0 }] })).toBe(0);
  });
  it("edges add up to the perimeter (the gypsum edge angle follows the shape)", () => {
    const shapes: RoomShape[] = [
      { ...base, parts: [{ kind: "add", length: 1.3, width: 0.55, open: 1.3 }] },
      { ...base, parts: [{ kind: "cut", length: 1, width: 0.5, open: 0 }, { kind: "add", length: 2.8, width: 1, open: 1 }], open_m: 1.5 },
      { ...base, perimeter_m: 30 },
    ];
    for (const s of shapes) {
      const e = roomEdges(s);
      const total = [...e.main, ...e.parts.flatMap((p) => p.edges)].reduce((a, b) => a + b, 0);
      expect(r2(total)).toBe(r2(roomPerimeter(s)));
      expect([...e.main, ...e.parts.flatMap((p) => p.edges)].every((x) => x > 0)).toBe(true);
    }
  });
});

describe("rooms read from the database", () => {
  it("roomFromRow keeps the shape and drops bad parts", () => {
    const row = {
      id: "r1", name: "غرفة نوم (F2-08)", unit_label: "دور السطح", length_m: "4.40", width_m: "3.90", height_m: "3.00", openings_m2: "0",
      gypsum_ceiling: true, ceiling_board: "normal", paint_walls: true, paint_ceiling: true, wall_zone: "normal", c_along: null,
      parts: [{ kind: "add", length: 1.3, width: 0.55, open: 1.3 }, { kind: "weird", length: 1, width: 1, open: 0 }, { kind: "add", length: -1, width: 1, open: 0 }],
      open_m: "0", area_m2: null, perimeter_m: null,
    };
    const room = roomFromRow(row);
    expect(room.parts).toEqual([{ kind: "add", length: 1.3, width: 0.55, open: 1.3 }]);
    expect(r2(roomCeiling(room))).toBe(17.88);
    expect(r2(roomWalls(room))).toBe(53.1);
  });
  it("older rows without the new columns read as plain rectangles", () => {
    const room = roomFromRow({ id: "r", name: "x", unit_label: null, length_m: "4", width_m: "3", height_m: "3", openings_m2: "2", gypsum_ceiling: false, ceiling_board: "normal", paint_walls: true, paint_ceiling: false, wall_zone: "normal" });
    expect(room.parts).toEqual([]);
    expect(roomWalls(room)).toBe(40);
  });
});

describe("survey quantities follow the shape", () => {
  const room = (over: Partial<SurveyRoom>): SurveyRoom => ({
    id: "a", name: "غرفة", unit_label: null, length_m: 4.4, width_m: 3.9, height_m: 3, openings_m2: 0, gypsum_ceiling: true, ceiling_board: "normal",
    paint_walls: true, paint_ceiling: true, wall_zone: "normal", parts: [{ kind: "add", length: 1.3, width: 0.55, open: 1.3 }], open_m: 0, area_m2: null, perimeter_m: null, ...over,
  });
  it("paint: walls and ceilings of the whole shape", () => {
    const q = surveyQuantities("interior", "rooms", [room({})], {});
    expect(q.walls).toBe(53.1);
    expect(q.ceilings).toBe(17.88);
  });
  it("gypsum: the main rectangle and each part laid as their own grid, the edge angle along the outline", () => {
    const q = surveyQuantities("gypsum", "rooms", [room({})], {});
    expect(q.ceilNormal).toBe(17.88);
    expect(q.gypsumRooms).toHaveLength(2);
    const [main, part] = q.gypsumRooms!;
    expect(main).toMatchObject({ id: "a", L: 4.4, W: 3.9 });
    expect(part).toMatchObject({ id: "a~1", L: 1.3, W: 0.55 });
    const edges = [...(main.edges ?? []), ...(part.edges ?? [])].reduce((s, x) => s + x, 0);
    expect(r2(edges)).toBe(17.7);
  });
});

describe("review fixes (Dec 2026)", () => {
  const room = (over: Partial<SurveyRoom>): SurveyRoom => ({
    id: "a", name: "غرفة", unit_label: null, length_m: 5, width_m: 4, height_m: 3, openings_m2: 0, gypsum_ceiling: true, ceiling_board: "normal",
    paint_walls: true, paint_ceiling: true, wall_zone: "normal", parts: [], open_m: 0, area_m2: null, perimeter_m: null, ...over,
  });
  it("the framing drawing cuts the edge angle from the same outline as the bill of quantities", async () => {
    const { framingRuns } = await import("@/lib/engine/framing");
    const { computeGypsum, GYPSUM_CATALOGUE, GYPSUM_PARAMS } = await import("@/lib/engine");
    const q = surveyQuantities("gypsum", "rooms", [room({ parts: [{ kind: "add", length: 3, width: 2, open: 3 }] })], {});
    const r = computeGypsum({ rooms: q.gypsumRooms!.map((x) => ({ ...x, boardType: x.boardType })) }, GYPSUM_CATALOGUE, { ...GYPSUM_PARAMS, cSpacing: GYPSUM_PARAMS.omegaSpacing });
    const angle = framingRuns(r.framing!, "trough").angle.reduce((s, p) => s + p.length, 0);
    expect(r2(angle)).toBe(22); // 18 − 3 + 10 − 3
  });
  it("areas are added up unrounded per room (as before), rounded once", () => {
    const rooms = Array.from({ length: 10 }, (_, i) => room({ id: `r${i}`, length_m: 3.33, width_m: 4.45 }));
    expect(surveyQuantities("interior", "rooms", rooms, {}).ceilings).toBe(148.19);
  });
});

describe("a cut corner that doesn't fit the room is refused", () => {
  it("partsFit", async () => {
    const { partsFit } = await import("@/lib/survey/shape");
    expect(partsFit({ length_m: 4, width_m: 3, parts: [{ kind: "cut", length: 1.5, width: 1.5, open: 0 }] })).toBe(true);
    expect(partsFit({ length_m: 4, width_m: 3, parts: [{ kind: "cut", length: 15, width: 1.5, open: 0 }] })).toBe(false);
    expect(partsFit({ length_m: 4, width_m: 3, parts: [{ kind: "cut", length: 2, width: 3.5, open: 0 }] })).toBe(false);
    // two cuts can't take more than the room
    expect(partsFit({ length_m: 4, width_m: 3, parts: [{ kind: "cut", length: 3, width: 3, open: 0 }, { kind: "cut", length: 3, width: 3, open: 0 }] })).toBe(false);
  });
});
