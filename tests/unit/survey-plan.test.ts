import { describe, expect, it } from "vitest";
import {
  cleanPlanDraft,
  cropBox,
  isWet,
  joinServing,
  dimensionTokens,
  floorLabels,
  isFloorPlan,
  labelRegion,
  markRepeats,
  mergeInto,
  canMerge,
  mergeTargetIndex,
  metresPerPoint,
  planRoomName,
  planScale,
  planTitle,
  tileGrid,
  PLAN_MAX_TILES,
  type PlanDraft,
  type PlanToken,
} from "@/lib/survey/plan";
import sheets from "./fixtures/plan-sheets.json";

/**
 * Floor plan → survey rooms (owner, Nov 2026). Fixture = labels, dimensions and English words of
 * three sheets of a real villa set (ground floor plan, first floor plan, finishes schedule) — no
 * client data. The owner measured the villa on site: 561 m² of rooms; the plan reading gave 567.
 */
type Sheet = { width: number; height: number; tokens: PlanToken[] };
const S = sheets as unknown as Record<string, Sheet>;
const text = (s: Sheet) => s.tokens.map((t) => t.s).join(" ");

describe("which sheets are floor plans", () => {
  it("ground and first floor plans yes; the finishes schedule (every floor's labels) no", () => {
    expect(isFloorPlan(text(S["8"]), S["8"].tokens)).toBe(true);
    expect(isFloorPlan(text(S["9"]), S["9"].tokens)).toBe(true);
    expect(isFloorPlan(text(S["23"]), S["23"].tokens)).toBe(false);
  });
  it("an electrical / HVAC sheet with the same room tags is not a floor plan", () => {
    const t = S["8"].tokens;
    expect(isFloorPlan(`${text(S["8"])} GROUND FLOOR LIGHTING PLAN`, t)).toBe(false);
    expect(isFloorPlan("FIRST FLOOR HVAC PLAN", t)).toBe(false);
  });
  it("labels: the dominant prefix only (sheet refs like A-07 / A-18 dropped)", () => {
    const f = floorLabels(S["8"].tokens)!;
    expect(f.prefix).toBe("GF");
    expect(f.labels.every((l) => l.s.startsWith("GF-"))).toBe(true);
    expect(new Set(f.labels.map((l) => l.s))).toContain("GF-07");
    expect(floorLabels(S["9"].tokens)!.prefix).toBe("F1");
  });
  it("scale and title", () => {
    expect(planScale(text(S["8"]))).toBe(100);
    expect(planScale("SCALE : 1:50 detail 1/50")).toBe(50);
    expect(planScale("no scale here")).toBe(100);
    expect(planTitle(text(S["8"]), "GF")).toBe("GROUND FLOOR PLAN");
    expect(planTitle("nothing", "F1")).toBe("F1");
  });
});

describe("cropping the drawing", () => {
  it("the region holds every label with ~7 m around, inside the page", () => {
    const s = S["8"];
    const f = floorLabels(s.tokens)!;
    const r = labelRegion(f.labels, 100, s);
    for (const l of f.labels) expect(l.x > r.x0 && l.x < r.x1 && l.y > r.y0 && l.y < r.y1).toBe(true);
    expect(r.x0).toBeGreaterThanOrEqual(0);
    expect(r.x1).toBeLessThanOrEqual(s.width);
    expect((f.labels[0].x - r.x0) * metresPerPoint(100)).toBeLessThan(40);
  });
  it("tiles cover the whole region, overlap, and never exceed the limit", () => {
    const region = { x0: 100, y0: 100, x1: 760, y1: 720 };
    const { zoom, tiles } = tileGrid(region, 3.5);
    expect(tiles.length).toBeLessThanOrEqual(PLAN_MAX_TILES);
    for (const t of tiles) expect((t.x1 - t.x0) * zoom).toBeLessThanOrEqual(1400.001);
    // every point of the region is in some tile
    for (let x = region.x0; x <= region.x1; x += 20)
      for (let y = region.y0; y <= region.y1; y += 20) expect(tiles.some((t) => x >= t.x0 - 1e-6 && x <= t.x1 + 1e-6 && y >= t.y0 - 1e-6 && y <= t.y1 + 1e-6)).toBe(true);
    // a huge sheet lowers the zoom instead of sending more tiles
    const big = tileGrid({ x0: 0, y0: 0, x1: 1684, y1: 1191 }, 3.5);
    expect(big.tiles.length).toBeLessThanOrEqual(PLAN_MAX_TILES);
    expect(big.zoom).toBeLessThan(3.5);
  });
  it("dimension tokens read 4.50 and .80, ignore tags and text", () => {
    const d = dimensionTokens([{ s: "4.50", x: 1, y: 1 }, { s: ".80", x: 2, y: 2 }, { s: "GF-07", x: 3, y: 3 }, { s: "+0.50M", x: 4, y: 4 }, { s: "2026", x: 5, y: 5 }]);
    expect(d.map((x) => x.v)).toEqual([4.5, 0.8]);
  });
});

describe("cleaning the AI's reading", () => {
  // metres from the region corner (as the browser sends them)
  const sheet = {
    labels: [{ s: "GF-07", x: 5, y: 5 }, { s: "GF-11", x: 15, y: 10 }],
    words: [{ s: "4.50", x: 5, y: 8 }, { s: "6.20", x: 3, y: 5 }, { s: "6.10", x: 14, y: 13 }],
  };
  const draft = (rooms: Partial<PlanDraft["rooms"][number]>[]): PlanDraft => ({
    floor_name: "الدور الأرضي",
    rooms: rooms.map((r) => ({ label: "GF-07", name: "مجلس", length_m: 6.2, width_m: 4.5, parts: [], open_m: 0, printed_area_m2: null, wall_unclear: false, curved: false, finish: true, confidence: "high", note: null, serves: null, ...r })),
    conflicts: [],
  });

  it("a closed room whose two sides are printed near its label is confirmed", () => {
    const r = cleanPlanDraft(draft([{}]), sheet, "GF").rooms[0];
    expect(r).toMatchObject({ label: "GF-07", length_m: 6.2, width_m: 4.5, confirmed: true, unit_label: "الدور الأرضي" });
  });
  it("a side not printed near the label or an unknown label → not confirmed", () => {
    expect(cleanPlanDraft(draft([{ width_m: 4.3 }]), sheet, "GF").rooms[0].confirmed).toBe(false);
    expect(cleanPlanDraft(draft([{ label: "GF-99" }]), sheet, "GF").rooms[0].confirmed).toBe(false);
  });
  it("length is the longer side; implausible numbers become empty", () => {
    const r = cleanPlanDraft(draft([{ length_m: 4.5, width_m: 6.2 }, { length_m: -1, width_m: 400 }]), sheet, "GF").rooms;
    expect([r[0].length_m, r[0].width_m]).toEqual([6.2, 4.5]);
    expect([r[1].length_m, r[1].width_m]).toEqual([null, null]);
  });
  it("an empty floor name falls back to the sheet's", () => {
    expect(cleanPlanDraft({ ...draft([]), floor_name: " " }, sheet, "GROUND FLOOR PLAN").floor).toBe("GROUND FLOOR PLAN");
  });
  it("one row per tag: a recess is a part of its room, the shared side is no wall (owner, Dec 2026)", () => {
    const r = cleanPlanDraft(draft([{ parts: [{ kind: "add", length_m: 1.3, width_m: 0.55, open_m: 1.3 }] }]), sheet, "GF").rooms[0];
    expect(r.parts).toEqual([{ kind: "add", length: 1.3, width: 0.55, open: 1.3 }]);
    expect(r.doubts).toEqual([]);
  });
  it("implausible parts are dropped, an open stretch never longer than the part's side", () => {
    const r = cleanPlanDraft(
      draft([{ parts: [{ kind: "add", length_m: -1, width_m: 2, open_m: 0 }, { kind: "add", length_m: 2.8, width_m: 1, open_m: 9 }, { kind: "cut", length_m: 1, width_m: 1, open_m: 3 }] }]),
      sheet,
      "GF",
    ).rooms[0];
    expect(r.parts).toEqual([{ kind: "add", length: 2.8, width: 1, open: 2.8 }, { kind: "cut", length: 1, width: 1, open: 0 }]);
  });
  it("only what it isn't sure of is a doubt, with its reason", () => {
    const one = (r: Partial<PlanDraft["rooms"][number]>) => cleanPlanDraft(draft([r]), sheet, "GF").rooms[0].doubts;
    expect(one({})).toEqual([]);
    // measured from the wall lines and sure of it: not printed is no doubt (owner, Dec 2026: 24 of 41 flagged)
    expect(one({ width_m: 4.3 })).toEqual([]);
    expect(one({ width_m: 4.3, confidence: "medium" })).toEqual(["notPrinted"]);
    expect(one({ width_m: null })).toEqual(["missingSize"]);
    expect(one({ wall_unclear: true })).toEqual(["wallUnclear"]);
    expect(one({ curved: true })).toEqual(["curved"]);
    expect(one({ confidence: "low" })).toEqual(["lowConfidence"]);
    // the architect's printed area against the shape: 27.9 m² read, 6.2 × 4.5 = 27.9 → fine; 24 → more than 10 % off
    expect(one({ printed_area_m2: 27.9 })).toEqual([]);
    expect(one({ printed_area_m2: 24 })).toEqual(["areaDiffers"]);
  });
  it("two rooms of one tag with a wall between (wash + toilet) are no doubt; pieces of one space are", () => {
    const two = cleanPlanDraft(draft([{ name: "مغسلة" }, { name: "حمام", length_m: 2, width_m: 1.5 }]), sheet, "GF").rooms;
    expect(two.map((r) => r.doubts.includes("sameTag"))).toEqual([false, false]);
    const pieces = cleanPlanDraft(draft([{ name: "ردهة" }, { name: "ردهة (جزء 2)", length_m: 2, width_m: 1.5 }]), sheet, "GF").rooms;
    expect(pieces.map((r) => r.doubts.includes("sameTag"))).toEqual([true, true]);
    const recess = cleanPlanDraft(draft([{ name: "غرفة نوم" }, { name: "تجويف خزانة", length_m: 1.3, width_m: 0.55 }]), sheet, "GF").rooms;
    expect(recess.map((r) => r.doubts.includes("sameTag"))).toEqual([true, true]);
  });
  it("a lift shaft isn't painted: kept, not ticked, no doubt", () => {
    const r = cleanPlanDraft(draft([{ name: "مصعد", finish: false }]), sheet, "GF").rooms[0];
    expect(r.finish).toBe(false);
    expect(r.doubts).toEqual([]);
  });
  it("merging a row into its room makes it a part (the joined side to check)", () => {
    const [a, b] = cleanPlanDraft(draft([{ name: "غرفة نوم" }, { name: "تجويف خزانة", length_m: 1.3, width_m: 0.55 }]), sheet, "GF").rooms;
    const m = mergeInto(a, b);
    expect(m.parts).toEqual([{ kind: "add", length: 1.3, width: 0.55, open: 0.55 }]);
    expect(m.doubts).toContain("checkJoin");
    expect(m.doubts).not.toContain("sameTag");
  });
  it("a label read on two sheets is flagged on the second", () => {
    const [a, b] = markRepeats([[{ label: "GF-07" }, { label: "GF-03" }, { label: "GF-03" }], [{ label: "GF-07" }, { label: "F1-01" }]]);
    expect(a.map((r) => r.repeated)).toEqual([false, false, false]); // two rooms sharing a tag on one sheet (wash + toilet) are fine
    expect(b.map((r) => r.repeated)).toEqual([true, false]);
  });
  it("the saved name carries the tag once", () => {
    expect(planRoomName({ name: "مجلس", label: "GF-07" })).toBe("مجلس (GF-07)");
    expect(planRoomName({ name: "مجلس GF-07", label: "GF-07" })).toBe("مجلس GF-07");
  });
});

describe("label prefixes", () => {
  const tags = (list: string[]) => list.map((s, i) => ({ s, x: i, y: i }));
  it("a floor code beats many one-letter drawing refs", () => {
    const f = floorLabels(tags(["A-01", "A-02", "A-03", "A-04", "A-05", "A-06", "A-07", "GF-01", "GF-02", "GF-03"]))!;
    expect(f.prefix).toBe("GF");
  });
  it("two floors' tags together (a schedule) is not a floor plan; a few tags of the floor above are fine", () => {
    const sched = tags(["GF-01", "GF-02", "GF-03", "GF-04", "F1-01", "F1-02", "F1-03"]);
    expect(isFloorPlan("SCHEDULE OF FINISHES", sched)).toBe(false);
    expect(isFloorPlan("", sched)).toBe(false);
    expect(isFloorPlan("GROUND FLOOR PLAN", tags(["GF-01", "GF-02", "GF-03", "GF-04", "F1-01"]))).toBe(true);
  });
});

describe("sheets that only mention a few tags", () => {
  const tags = (list: string[]) => list.map((s, i) => ({ s, x: i, y: i }));
  it("a site plan with three drawing refs, or an elevation with four room tags, is not a floor plan", () => {
    expect(isFloorPlan("SITE DEVELOPMENT PLAN", tags(["A-01", "A-02", "A-03"]))).toBe(false);
    expect(isFloorPlan("ELEVATION STREET", tags(["GF-01", "GF-02", "GF-03", "GF-04"]))).toBe(false);
    expect(isFloorPlan("ROOF FLOOR PLAN", tags(["RF-01", "RF-02", "RF-03"]))).toBe(true);
  });
});

describe("review rows", () => {
  it("sizes typed with Arabic digits or a comma are read; out-of-range ones are empty", async () => {
    const { roomSize } = await import("@/lib/survey/plan");
    expect(roomSize("٤٫٥", 200)).toBe(4.5);
    expect(roomSize("4,5", 200)).toBe(4.5);
    expect(roomSize("6.20", 200)).toBe(6.2);
    expect(roomSize("35", 30)).toBeNull(); // a height the room form refuses
    expect(roomSize("0", 200)).toBeNull();
    expect(roomSize("abc", 200)).toBeNull();
  });
  it("a matching number printed by another room (far from the tag) doesn't make it «written on the plan»", () => {
    const sheet = { labels: [{ s: "GF-07", x: 5, y: 5 }], words: [{ s: "6.20", x: 3, y: 5 }, { s: "4.50", x: 5, y: 16 }] };
    const r = cleanPlanDraft({ floor_name: "x", conflicts: [], rooms: [{ label: "GF-07", name: "مجلس", length_m: 6.2, width_m: 4.5, parts: [], open_m: 0, printed_area_m2: null, wall_unclear: false, curved: false, finish: true, confidence: "high", note: null, serves: null }] }, sheet, "GF").rooms[0];
    expect(r.confirmed).toBe(false);
  });
});

describe("merging rows (review fixes)", () => {
  const sheet = { labels: [{ s: "GF-03", x: 1, y: 1 }], words: [] };
  const row = (r: Partial<PlanDraft["rooms"][number]>) => ({ label: "GF-03", name: "حمام", length_m: 4, width_m: 3, parts: [], open_m: 0, printed_area_m2: null, wall_unclear: false, curved: false, finish: true, confidence: "high" as const, note: null, serves: null, ...r });
  const rows = (...r: Partial<PlanDraft["rooms"][number]>[]) => cleanPlanDraft({ floor_name: "x", conflicts: [], rooms: r.map(row) }, sheet, "GF").rooms;
  it("keeps the merged row's open sides; refuses a row it can't take whole", () => {
    const [a, b] = rows({}, { name: "حمام (جزء 2)", length_m: 2, width_m: 1.5, open_m: 2 });
    expect(mergeInto(a, b).open_m).toBe(2);
    const [c, d] = rows({}, { name: "مغسلة", length_m: null });
    expect(canMerge(c, d)).toBe(false);
    const [e, f] = rows({}, { name: "مغسلة", length_m: 3, width_m: 2, parts: [{ kind: "cut", length_m: 1, width_m: 1, open_m: 0 }] });
    expect(canMerge(e, f)).toBe(false);
    const [g, h] = rows({ parts: Array.from({ length: 12 }, () => ({ kind: "add" as const, length_m: 1, width_m: 1, open_m: 1 })) }, { name: "مغسلة" });
    expect(canMerge(g, h)).toBe(false);
    expect(canMerge(a, b)).toBe(true);
  });
});

describe("which row folds into which (review fixes)", () => {
  const sheet = { labels: [{ s: "F1-08", x: 1, y: 1 }], words: [] };
  const row = (r: Partial<PlanDraft["rooms"][number]>) => ({ label: "F1-08", name: "غرفة نوم", length_m: 4.2, width_m: 3.5, parts: [], open_m: 0, printed_area_m2: null, wall_unclear: false, curved: false, finish: true, confidence: "high" as const, note: null, serves: null, ...r });
  const rows = (...r: Partial<PlanDraft["rooms"][number]>[]) => cleanPlanDraft({ floor_name: "x", conflicts: [], rooms: r.map(row) }, sheet, "F1").rooms;
  it("the piece folds into the room whatever the order the AI read them in", () => {
    const list = rows({ name: "تجويف خزانة", length_m: 1.3, width_m: 0.55 }, {});
    expect(mergeTargetIndex(list, 0)).toBe(1);
    expect(mergeTargetIndex(list, 1)).toBe(-1);
  });
  it("without piece words the smaller folds into the larger", () => {
    const list = rows({ name: "صالة", length_m: 6, width_m: 5, open_m: 3 }, { name: "طعام", length_m: 3, width_m: 3, open_m: 3 });
    expect(mergeTargetIndex(list, 1)).toBe(0);
    expect(mergeTargetIndex(list, 0)).toBe(-1);
  });
  it("two rows of one tag open to each other are a doubt even with plain names", () => {
    const list = rows({ name: "صالة", length_m: 6, width_m: 5, open_m: 3 }, { name: "طعام", length_m: 3, width_m: 3, open_m: 3 });
    expect(list.map((r) => r.doubts.includes("sameTag"))).toEqual([true, true]);
  });
});

describe("a space that belongs to a room (owner, Dec 2026: «تندمج في غرفتها»)", () => {
  const sheet = { labels: [{ s: "F1-03", x: 5, y: 5 }, { s: "F1-01", x: 9, y: 5 }, { s: "F1-02", x: 9, y: 8 }], words: [] };
  const row = (r: Partial<PlanDraft["rooms"][number]>): PlanDraft["rooms"][number] => ({ label: "F1-03", name: "غرفة نوم ماستر", length_m: 5, width_m: 4.2, parts: [], open_m: 0, printed_area_m2: null, wall_unclear: false, curved: false, finish: true, confidence: "high", note: null, serves: null, ...r });
  const read = (rooms: PlanDraft["rooms"]) => cleanPlanDraft({ floor_name: "الدور الأول", rooms, conflicts: [] }, sheet, "F1").rooms;
  const dress = (r: Partial<PlanDraft["rooms"][number]> = {}) => row({ label: "F1-02", name: "غرفة ملابس", length_m: 2.4, width_m: 2, serves: "F1-03", ...r });
  const bath = (r: Partial<PlanDraft["rooms"][number]> = {}) => row({ label: "F1-01", name: "حمام", length_m: 2.6, width_m: 1.8, serves: "F1-03", ...r });

  it("a dressing room becomes a part of the bedroom, behind a wall (both faces painted)", () => {
    const rooms = read([row({}), dress()]);
    expect(rooms).toHaveLength(1);
    expect(rooms[0].parts).toEqual([{ kind: "add", length: 2.4, width: 2, open: 0 }]);
    expect(rooms[0].includes).toEqual([{ label: "F1-02", name: "غرفة ملابس" }]);
    expect(rooms[0].doubts).toEqual([]);
    expect(planRoomName(rooms[0])).toBe("غرفة نوم ماستر (F1-03 + F1-02)");
  });
  it("a wet space (bath, toilet, wash area) stays its own area — moisture board / paint are set per area — tied to its room and listed right after it", () => {
    const rooms = read([bath(), row({ label: "F1-09", name: "صالة" }), row({}), dress()]);
    expect(rooms.map((r) => r.label)).toEqual(["F1-09", "F1-03", "F1-01"]);
    const b = rooms[2];
    expect(b.belongs_to).toEqual({ label: "F1-03", name: "غرفة نوم ماستر" });
    expect(b.doubts).toEqual([]);
    expect(planRoomName(b)).toBe("حمام غرفة نوم ماستر (F1-01)");
  });
  it("whatever the order, and through a chain (closet → dressing → bedroom)", () => {
    const rooms = read([row({ label: "F1-05", name: "خزانة", length_m: 1.5, width_m: 0.6, serves: "F1-02" }), dress(), row({})]);
    expect(rooms.map((r) => r.label)).toEqual(["F1-03"]);
    expect(rooms[0].parts).toHaveLength(2);
  });
  it("its doubts and notes go with it; its own parts too", () => {
    const rooms = read([row({}), dress({ confidence: "low", note: "الجدار مو واضح", parts: [{ kind: "add", length_m: 1, width_m: 0.6, open_m: 1 }] })]);
    expect(rooms[0].doubts).toEqual(["lowConfidence"]);
    expect(rooms[0].notes).toEqual(["غرفة ملابس: الجدار مو واضح"]);
    expect(rooms[0].parts).toEqual([{ kind: "add", length: 2.4, width: 2, open: 0 }, { kind: "add", length: 1, width: 0.6, open: 1 }]);
  });
  it("can't be taken whole (no size), or its room has no size → stays, said", () => {
    const missing = read([row({}), dress({ length_m: null })]);
    expect(missing).toHaveLength(2);
    expect(missing[1].doubts).toContain("notJoined");
    expect(missing[1].belongs_to).toEqual({ label: "F1-03", name: "غرفة نوم ماستر" });
    const roomless = read([row({ width_m: null }), dress()]);
    expect(roomless).toHaveLength(2);
    expect(roomless[1].doubts).toContain("notJoined");
  });
  it("a room not on this sheet: stays, said (never added silently)", () => {
    const r = read([dress({ serves: "F1-99" })]);
    expect(r[0].doubts).toContain("notJoined");
    expect(r[0].belongs_to).toEqual({ label: "F1-99", name: "F1-99" });
  });
  it("a shaft, a loop or itself never folds", () => {
    const shaft = read([row({ name: "درج" }), row({ label: "F1-02", name: "مصعد", finish: false, serves: "F1-03" })]);
    expect(shaft).toHaveLength(2);
    expect(shaft[1].doubts).toEqual([]);
    expect(read([row({ serves: "F1-02" }), dress()])).toHaveLength(2);
    expect(read([row({ serves: "F1-03" })])[0].doubts).toEqual([]);
  });
  it("a broken link further up the chain still folds what it can", () => {
    const rooms = read([row({ label: "F1-05", name: "خزانة", length_m: 1.5, width_m: 0.6, serves: "F1-02" }), dress({ serves: "F1-99" })]);
    expect(rooms).toHaveLength(1);
    expect(rooms[0].includes).toEqual([{ label: "F1-05", name: "خزانة" }]);
    expect(rooms[0].doubts).toContain("notJoined");
  });
  it("the saved name never cuts a tag", () => {
    const long = "غ".repeat(60);
    const name = planRoomName({ name: long, label: "F1-17", includes: [{ label: "F1-18" }, { label: "F1-19" }] });
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.endsWith("(F1-17 + F1-18 + F1-19)")).toBe(true);
  });
});

describe("folded spaces (review fixes)", () => {
  const sheet = { labels: [], words: [] };
  const row = (r: Partial<PlanDraft["rooms"][number]>): PlanDraft["rooms"][number] => ({ label: "F1-03", name: "غرفة نوم ماستر", length_m: 5, width_m: 4.2, parts: [], open_m: 0, printed_area_m2: null, wall_unclear: false, curved: false, finish: true, confidence: "high", note: null, serves: null, ...r });
  const read = (rooms: PlanDraft["rooms"]) => cleanPlanDraft({ floor_name: "الدور الأول", rooms, conflicts: [] }, sheet, "F1").rooms;
  const dress = { label: "F1-02", name: "غرفة ملابس", length_m: 2.4, width_m: 2, serves: "F1-03" };

  it("wet names", () => {
    expect(["حمام", "دورة مياه", "مغسلة", "WC", "Toilet"].every(isWet)).toBe(true);
    expect(["غرفة ملابس", "غرفة نوم", "مجلس"].some(isWet)).toBe(false);
  });
  it("folds into the room of that tag, not into its piece or a shaft listed first", () => {
    const rooms = read([row({ name: "تجويف", length_m: 1.2, width_m: 0.6 }), row({}), row(dress)]);
    expect(rooms.find((r) => r.name === "غرفة نوم ماستر")!.includes).toEqual([{ label: "F1-02", name: "غرفة ملابس" }]);
  });
  it("merging by hand keeps what each row had folded in, its notes and doubts", () => {
    const [a, b] = read([row({}), row({ name: "غرفة نوم ماستر (جزء)", length_m: 2, width_m: 1.5, confidence: "low", note: "x" }), row(dress)]);
    const m = mergeInto(b, a);
    expect(m.includes).toEqual([{ label: "F1-02", name: "غرفة ملابس" }]);
    expect(m.doubts).toContain("lowConfidence");
    expect(m.notes).toContain("x");
  });
  it("joining a space that couldn't fold (its size typed now): a part behind a wall, said in «includes»", () => {
    const [hall, wash] = read([row({ label: "F1-04", name: "صالة" }), row({ label: "F1-06", name: "ممر", length_m: null, width_m: 1.4, serves: "F1-04" })]);
    const j = joinServing(hall, { ...wash, length_m: 1.6 });
    expect(j.doubts).toEqual([]);
    expect(j.parts).toEqual([{ kind: "add", length: 1.6, width: 1.4, open: 0 }]);
    expect(j.includes).toEqual([{ label: "F1-06", name: "ممر" }]);
  });
  it("a tag folded on one sheet and read alone on another is a repeat — either order", () => {
    const [, b] = markRepeats([[{ label: "F1-03", includes: [{ label: "F1-01", name: "حمام" }] }], [{ label: "F1-01" }, { label: "F1-09" }]]);
    expect(b.map((r) => r.repeated)).toEqual([true, false]);
    const [, d] = markRepeats([[{ label: "F1-01" }], [{ label: "F1-03", includes: [{ label: "F1-01", name: "حمام" }] }]]);
    expect(d.map((r) => r.repeated)).toEqual([true]);
  });
  it("the crop keeps to the room: a tag printed again far away (a room schedule) is left out", () => {
    const s = { scale: 100, width: 3000, height: 2000, tokens: [{ s: "F1-03", x: 500, y: 500 }, { s: "F1-01", x: 520, y: 510 }, { s: "F1-03", x: 2800, y: 1900 }, { s: "F1-05", x: 600, y: 600 }, { s: "F1-07", x: 700, y: 400 }] };
    const b = cropBox(s, ["F1-03", "F1-01"], 5)!;
    expect(b.x1).toBeLessThan(700);
    expect(b.y1).toBeLessThan(700);
  });
});

describe("the plan around a room (owner, Dec 2026: «I see squares»)", () => {
  // scale 1:100 → 1 m ≈ 2.835 pt
  const sheet = { scale: 100, width: 1000, height: 700, tokens: [{ s: "F1-03", x: 300, y: 300 }, { s: "F1-01 ", x: 330, y: 290 }, { s: "4.50", x: 310, y: 310 }] };
  it("around every tag of the room, the reach in metres, inside the page", () => {
    const b = cropBox(sheet, ["F1-03", "F1-01"], 5)!;
    const m = 5 / metresPerPoint(100);
    expect(b.x0).toBeCloseTo(300 - m);
    expect(b.x1).toBeCloseTo(330 + m);
    expect(b.y0).toBeCloseTo(290 - m);
    expect(cropBox({ ...sheet, tokens: [{ s: "F1-03", x: 5, y: 5 }] }, ["F1-03"], 5)).toMatchObject({ x0: 0, y0: 0 });
  });
  it("no tag on the sheet → nothing to show", () => {
    expect(cropBox(sheet, ["F2-01"], 5)).toBeNull();
  });
});
