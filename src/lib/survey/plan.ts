import { z } from "zod";
import { toNumber } from "@/lib/validation/numbers";
import { MAX_PARTS, roomArea, type RoomPart } from "@/lib/survey/shape";

/**
 * Reading an architect's floor plan (CAD PDF) into survey rooms (owner, Nov 2026).
 *
 * The browser opens the PDF (pdf.js), keeps only the floor-plan sheets, crops the drawing around
 * its room labels into a few image tiles and collects the printed text with its position. The AI
 * reads each sheet into a DRAFT (room label, name, interior length × width); these pure helpers pick
 * the sheets, plan the tiles, check every dimension against the numbers actually printed near the
 * room, and flag what needs the owner's eye (open spaces, unconfirmed sizes, a label on two sheets).
 * Nothing is saved until the owner reviews the rows and adds them.
 */

export const PLAN_MAX_BYTES = 60 * 1024 * 1024;
/** sheets read on the server at once (each takes a few minutes; one by one was very slow) */
export const PLAN_PARALLEL = 3;
/** tiles sent per sheet (server limit too) */
export const PLAN_MAX_TILES = 9;
export const PLAN_TILE_MAX_BYTES = 1_500_000;
/** all tiles of one sheet together — under the hosting limit for one request (≈ 4.5 MB) */
export const PLAN_SHEET_MAX_BYTES = 3_600_000;

/** A printed word with its centre on the sheet, in PDF points (top-left origin). */
export type PlanToken = { s: string; x: number; y: number };
export type Box = { x0: number; y0: number; x1: number; y1: number };

/** Room tags such as GF-07, F1-03, F2-11, B-02, RF-01 (sheet numbers like A-02 lose to the dominant prefix). */
const LABEL_RE = /^([A-Z]{1,3}\d?)-(\d{2,3})$/;
/** printed dimensions: 4.50, 12.30, .80 */
const DIM_RE = /^(\d{1,2})?\.(\d{2})$/;

/** metres on site per PDF point at a drawing scale of 1:scale */
export const metresPerPoint = (scale: number) => (25.4 / 72 / 1000) * scale;

/** The drawing scale printed on the sheet («SCALE 1:100», «1/100»); 100 when none is found. */
export function planScale(text: string): number {
  const counts = new Map<number, number>();
  for (const m of text.matchAll(/\b1\s*[:/]\s*(20|25|50|75|100|125|150|200)\b/g)) {
    const v = Number(m[1]);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  let best = 100;
  let n = 0;
  for (const [v, c] of counts) if (c > n || (c === n && v === 100)) [best, n] = [v, c];
  return best;
}

/** Room labels of the sheet: the most common label prefix (GF, F1…) with at least 3 labels; others (sheet / detail refs) dropped. */
export function floorLabels(tokens: PlanToken[]): { prefix: string; labels: PlanToken[]; prefixes: Record<string, number> } | null {
  // prefixes counted by DISTINCT numbers: detail / sheet refs (A-07, A-18…) repeat a few numbers,
  // a floor's room tags are mostly all different
  const by = new Map<string, PlanToken[]>();
  for (const t of tokens) {
    const m = LABEL_RE.exec(t.s.trim());
    if (!m) continue;
    const list = by.get(m[1]) ?? [];
    list.push({ ...t, s: t.s.trim() });
    by.set(m[1], list);
  }
  const distinct = (v: PlanToken[]) => new Set(v.map((t) => t.s)).size;
  const prefixes = Object.fromEntries([...by].map(([k, v]) => [k, distinct(v)]));
  // one-letter prefixes (A-07, S-02, E-1…) are usually drawing / discipline references: a floor code
  // of two characters (GF, F1, RF…) wins when it has enough tags
  const floorish = (k: string) => k.length > 1;
  const ranked = [...by].sort((a, b) => Number(floorish(b[0]) && distinct(b[1]) >= 3) - Number(floorish(a[0]) && distinct(a[1]) >= 3) || distinct(b[1]) - distinct(a[1]));
  const top = ranked[0];
  if (!top || distinct(top[1]) < 3) return null;
  return { prefix: top[0], labels: top[1], prefixes };
}

/** an electrical / HVAC / plumbing / structural sheet title (a legend saying «COLUMN AXIS» is not one) */
const SERVICE_SHEET = /\b(LIGHTING|POWER|HVAC|LOW\s+CURRENT|FLOW\s+CURRENT|SEWER|GROUNDING|CABLE\s+ROUTING|AIR\s+CONDITION(?:ING)?|WATER\s+LINE|DRAINAGE|FIRE\s+ALARM|FOUNDATIONS?|COLUMNS?\s*&\s*AXIS|GRADE\s+BEAMS?|SLAB|REINFORCEMENT)\s+PLAN\b/i;

/**
 * A floor plan sheet: one floor's labels (≥ 3 of one prefix), not a schedule listing every floor
 * (two prefixes with ≥ 3 each), and not an electrical / HVAC / plumbing / structural sheet.
 */
export function isFloorPlan(text: string, tokens: PlanToken[]): boolean {
  const f = floorLabels(tokens);
  if (!f) return false;
  // a floor has several rooms: 5+ tags, or 3+ on a sheet titled «… FLOOR PLAN»; a one-letter
  // prefix (A-01…) is a drawing reference unless there are many of them
  const tags = f.prefixes[f.prefix];
  if (tags < (/FLOOR\s+PLAN|مسقط/i.test(text) ? 3 : 5)) return false;
  if (f.prefix.length === 1 && tags < 8) return false;
  // a schedule lists several floors: another prefix with nearly as many distinct tags
  const most = f.prefixes[f.prefix];
  if (Object.entries(f.prefixes).some(([k, n]) => k !== f.prefix && k.length > 1 && n >= 3 && n >= most * 0.5)) return false;
  if (/SCHEDULE/i.test(text) && !/FLOOR\s+PLAN/i.test(text)) return false;
  return !SERVICE_SHEET.test(text);
}

/** The sheet's title, e.g. «GROUND FLOOR PLAN» / «مسقط أفقي للدور الأرضي», else the label prefix. */
export function planTitle(text: string, prefix: string): string {
  const en = /\b((?:GROUND|FIRST|SECOND|THIRD|FOURTH|ROOF|BASEMENT|MEZZANINE|UPPER\s+ROOF|TYPICAL)\s+(?:FLOOR\s+)?PLAN)\b/i.exec(text);
  return en ? en[1].replace(/\s+/g, " ").toUpperCase() : prefix;
}

/** The drawing area: every room label plus a margin (in points) — rooms extend a few metres past their label. */
export function labelRegion(labels: PlanToken[], scale: number, page: { width: number; height: number }): Box {
  const margin = 7 / metresPerPoint(scale); // 7 m of building around the outermost labels
  const xs = labels.map((l) => l.x);
  const ys = labels.map((l) => l.y);
  return {
    x0: Math.max(0, Math.min(...xs) - margin),
    y0: Math.max(0, Math.min(...ys) - margin),
    x1: Math.min(page.width, Math.max(...xs) + margin),
    y1: Math.min(page.height, Math.max(...ys) + margin),
  };
}

/**
 * The part of the sheet to show around a room (points): its tags (the room's own and those folded
 * into it) ± `reachM` metres, kept inside the page. null when none of the tags is on the sheet.
 */
export function cropBox(sheet: { tokens: PlanToken[]; scale: number; width: number; height: number }, labels: string[], reachM: number): Box | null {
  const reach = Math.min(15, Math.max(3, reachM)) / metresPerPoint(sheet.scale);
  const of = (l: string) => sheet.tokens.filter((t) => t.s.trim() === l);
  const first = of(labels[0]);
  if (!first.length) return null;
  // a tag printed again elsewhere (a room schedule, a key plan): the copy among the floor's own tags
  const floor = floorLabels(sheet.tokens)?.labels ?? [];
  const mid = (v: number[]) => [...v].sort((p, q) => p - q)[Math.floor(v.length / 2)];
  const centre = floor.length ? { x: mid(floor.map((t) => t.x)), y: mid(floor.map((t) => t.y)) } : first[0];
  const nearest = (list: PlanToken[], p: { x: number; y: number }) => list.reduce((b, t) => (Math.hypot(t.x - p.x, t.y - p.y) < Math.hypot(b.x - p.x, b.y - p.y) ? t : b));
  const anchor = nearest(first, centre);
  const at = [anchor, ...labels.slice(1).flatMap((l) => {
    const c = of(l);
    if (!c.length) return [];
    const t = nearest(c, anchor);
    return Math.hypot(t.x - anchor.x, t.y - anchor.y) <= 3 * reach ? [t] : [];
  })];
  const xs = at.map((t) => t.x);
  const ys = at.map((t) => t.y);
  const box = { x0: Math.max(0, Math.min(...xs) - reach), y0: Math.max(0, Math.min(...ys) - reach), x1: Math.min(sheet.width, Math.max(...xs) + reach), y1: Math.min(sheet.height, Math.max(...ys) + reach) };
  return box.x1 > box.x0 && box.y1 > box.y0 ? box : null;
}

/**
 * Split the region into tiles of at most `maxPx` pixels a side at `pxPerPt`, overlapping by
 * `overlapPx` so a room cut by a tile edge is whole in its neighbour. Never more than PLAN_MAX_TILES
 * (the zoom is lowered instead).
 */
export function tileGrid(region: Box, pxPerPt: number, maxPx = 1400, overlapPx = 120): { zoom: number; tiles: Box[] } {
  let zoom = pxPerPt;
  const w = region.x1 - region.x0;
  const h = region.y1 - region.y0;
  for (;;) {
    const step = (maxPx - overlapPx) / zoom;
    const cols = Math.max(1, Math.ceil((w * zoom - overlapPx) / (maxPx - overlapPx)));
    const rows = Math.max(1, Math.ceil((h * zoom - overlapPx) / (maxPx - overlapPx)));
    if (cols * rows <= PLAN_MAX_TILES || zoom < 1) {
      const tiles: Box[] = [];
      const tw = Math.min(w, maxPx / zoom);
      const th = Math.min(h, maxPx / zoom);
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const x0 = Math.min(region.x0 + c * step, region.x1 - tw);
          const y0 = Math.min(region.y0 + r * step, region.y1 - th);
          tiles.push({ x0, y0, x1: x0 + tw, y1: y0 + th });
        }
      return { zoom, tiles: tiles.slice(0, PLAN_MAX_TILES) };
    }
    zoom *= 0.9;
  }
}

/** Printed dimension values with their position. */
export function dimensionTokens(tokens: PlanToken[]): { v: number; x: number; y: number }[] {
  const out: { v: number; x: number; y: number }[] = [];
  for (const t of tokens) {
    const m = DIM_RE.exec(t.s.trim());
    if (!m) continue;
    const v = Number(`${m[1] ?? "0"}.${m[2]}`);
    if (v > 0 && v <= 60) out.push({ v, x: t.x, y: t.y });
  }
  return out;
}

export const PLAN_MAX_LINES = 300;
const planLine = z.object({ at: z.number().min(-1).max(1000), from: z.number().min(-1).max(1000), to: z.number().min(-1).max(1000), length: z.number().min(0).max(1000) }).strict();

/** What the sheet sends to the server, in metres from the region's top-left corner. */
export const planSheetSchema = z
  .object({
    survey_id: z.uuid(),
    page: z.number().int().min(1).max(500),
    title: z.string().trim().max(80),
    scale: z.number().int().min(20).max(500),
    labels: z.array(z.object({ s: z.string().max(12), x: z.number().min(-1).max(1000), y: z.number().min(-1).max(1000) }).strict()).max(200),
    words: z.array(z.object({ s: z.string().max(40), x: z.number().min(-1).max(1000), y: z.number().min(-1).max(1000) }).strict()).max(3000),
    tiles: z.array(z.object({ x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() }).strict()).min(1).max(PLAN_MAX_TILES),
    // the drawing's own straight lines (walls are pairs of them), in the same metres: at = x (vertical) / y (horizontal), from–to along it
    lines: z
      .object({
        vertical: z.array(planLine).max(PLAN_MAX_LINES),
        horizontal: z.array(planLine).max(PLAN_MAX_LINES),
      })
      .strict()
      .optional(),
  })
  .strict();
export type PlanSheet = z.infer<typeof planSheetSchema>;

/** The AI's reading of one sheet. */
export const planDraftSchema = z.object({
  floor_name: z.string().describe("Arabic name of this floor, e.g. «الدور الأرضي», «الدور الأول», «دور السطح»"),
  rooms: z
    .array(
      z.object({
        label: z.string().describe("The room tag exactly as printed, e.g. GF-07 — ONE row per tag"),
        name: z.string().describe("Room name in Arabic, e.g. مجلس، غرفة نوم، حمام، ردهة"),
        length_m: z.number().nullable().describe("The room's main (largest) rectangle, interior length in metres wall face to wall face, the longer side; null if it can't be read"),
        width_m: z.number().nullable().describe("The main rectangle's interior width in metres, the shorter side; null if it can't be read"),
        parts: z
          .array(
            z.object({
              kind: z.enum(["add", "cut"]).describe("add = a rectangle joined to the main one (recess, niche, wardrobe / closet niche, L leg, open dressing area, buffet niche, a corridor of the same space); cut = a corner cut at an angle"),
              length_m: z.number().describe("add: the part's interior size along one side; cut: the first leg of the cut corner"),
              width_m: z.number().describe("add: the part's other side; cut: the second leg"),
              open_m: z.number().describe("add: metres of the part's side where it meets the main rectangle with NO wall between (usually that whole side); cut: 0"),
            }),
          )
          .describe("What makes the room more than its main rectangle; [] for a plain rectangle"),
        open_m: z.number().describe("Metres of this room's boundary open to ANOTHER tagged room with no wall (open-plan); 0 when walls close it"),
        printed_area_m2: z.number().nullable().describe("The room's area when the drawing prints it (e.g. «A=24.50 m²»), else null"),
        wall_unclear: z.boolean().describe("True when you can't tell whether some boundary of this room is a wall or open"),
        curved: z.boolean().describe("True when the room has curved / round walls (its sizes are then a bounding rectangle)"),
        finish: z.boolean().describe("False only for spaces never painted: lift shaft, service / duct shaft; true otherwise (stairs, closets and recesses ARE painted)"),
        confidence: z.enum(["high", "medium", "low"]).describe("high = the sizes are printed, or measured from the wall lines with no doubt; medium = measured but not certain; low = a guess"),
        note: z.string().nullable().describe("Short Arabic note for the reviewer when something is uncertain, else null"),
        serves: z
          .string()
          .nullable()
          .describe("The tag of the room this space belongs to when it only serves that room: an ensuite bathroom / toilet, a dressing room, a wash area of a bedroom, majlis, hall or living room (entered from it, or from its small lobby). null when it stands on its own (a shared bathroom off a corridor, a kitchen, a store)"),
      }),
    )
    .describe("Every indoor room on this floor plan, one row per tag; outdoor areas (parking, garden, terrace, pool, deck, roof) excluded"),
  conflicts: z.array(z.string()).describe("Short Arabic notes: labels printed twice, a dimension that disagrees with the walls, anything the reviewer must decide"),
});
export type PlanDraft = z.infer<typeof planDraftSchema>;

/** Names that say a row is a piece of a space rather than a room of its own. */
const PIECE_WORDS = /جزء|تجويف|ممر|امتداد|ركن|حنية|niche|recess|part|corridor/i;

/** Why the reviewer should look at a room (owner, Dec 2026: «only what it isn't sure of»). */
export type PlanDoubt = "missingSize" | "notPrinted" | "wallUnclear" | "areaDiffers" | "curved" | "lowConfidence" | "sameTag" | "repeated" | "checkJoin" | "notJoined";

export type PlanRoom = {
  label: string;
  name: string;
  unit_label: string;
  length_m: number | null;
  width_m: number | null;
  parts: RoomPart[];
  open_m: number;
  /** false = never painted (lift / service shaft): kept, not ticked */
  finish: boolean;
  curved: boolean;
  /** both sides found among the dimensions printed near the room's label */
  confirmed: boolean;
  doubts: PlanDoubt[];
  notes: string[];
  /** the spaces folded into this room (its ensuite bath, dressing room, wash area…), each behind a wall with a door */
  includes?: { label: string; name: string }[];
  /** the room it belongs to but couldn't be folded into (its size unknown, cut corners, too many parts) */
  belongs_to?: { label: string; name: string };
};

const num = (v: number | null | undefined, max: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v * 100) / 100 : null);

/**
 * Keep plausible numbers, mark a room «written on the plan» only when both sides of its main
 * rectangle appear among the printed dimensions within the room's reach of its label (same sheet,
 * metres), and say why a room needs a look — nothing else is shown to the reviewer.
 */
export function cleanPlanDraft(d: PlanDraft, sheet: Pick<PlanSheet, "labels" | "words">, fallbackFloor: string): { floor: string; rooms: PlanRoom[]; conflicts: string[] } {
  const floor = d.floor_name.trim().slice(0, 60) || fallbackFloor;
  const dims = dimensionTokens(sheet.words);
  // a printed side counts only within the room's own reach of its tag (half its diagonal + 1 m):
  // the dimensions along its walls, not the dozens of numbers of the neighbouring rooms
  const near = (label: string, reach: number) => {
    const at = sheet.labels.filter((l) => l.s === label);
    return (v: number) => dims.some((dm) => Math.abs(dm.v - v) <= 0.025 && at.some((a) => Math.hypot(a.x - dm.x, a.y - dm.y) <= reach));
  };
  const known = new Set(sheet.labels.map((l) => l.s));
  const list = d.rooms.slice(0, 120);
  const base = list.map((r, i): PlanRoom => {
    const a = num(r.length_m, 60);
    const b = num(r.width_m, 60);
    const [length_m, width_m] = a != null && b != null && b > a ? [b, a] : [a, b];
    const label = r.label.trim().slice(0, 12);
    const parts: RoomPart[] = (r.parts ?? []).slice(0, MAX_PARTS).flatMap((p) => {
      const l = num(p.length_m, 60);
      const w = num(p.width_m, 60);
      if (l == null || w == null) return [];
      return [{ kind: p.kind, length: l, width: w, open: p.kind === "add" ? Math.min(Math.max(0, num(p.open_m, 60) ?? 0), Math.max(l, w)) : 0 }];
    });
    const confirmed = length_m != null && width_m != null && known.has(label) && ((printed) => printed(length_m) && printed(width_m))(near(label, Math.hypot(length_m, width_m) / 2 + 1));
    const doubts: PlanDoubt[] = [];
    if (length_m == null || width_m == null) doubts.push("missingSize");
    // measured from the wall lines and sure of it: a size not printed is no doubt (owner, Dec 2026)
    else if (!confirmed && r.confidence === "medium") doubts.push("notPrinted");
    if (r.wall_unclear) doubts.push("wallUnclear");
    if (r.curved) doubts.push("curved");
    const printed = num(r.printed_area_m2, 2000);
    if (printed != null && length_m != null && width_m != null) {
      const area = roomArea({ length_m, width_m, parts });
      if (Math.abs(area - printed) / printed > 0.1) doubts.push("areaDiffers");
    }
    if (r.confidence === "low") doubts.push("lowConfidence");
    const notes = [r.note?.trim().slice(0, 200)].filter((x): x is string => !!x);
    return {
      label, name: r.name.trim().slice(0, 60) || `${floor} ${i + 1}`, unit_label: floor, length_m, width_m, parts,
      open_m: Math.min(400, Math.max(0, num(r.open_m, 400) ?? 0)), finish: r.finish !== false, curved: !!r.curved, confirmed, doubts, notes,
    };
  });
  const serves = list.map((r, i) => {
    const to = r.serves?.trim().slice(0, 12) ?? "";
    return to && to !== base[i].label ? to : null;
  });
  const rooms = foldServing(base, serves);
  // rows sharing a tag are a doubt only when they look like pieces of one space (a part, a recess, a
  // corridor, the same name twice) — a wash area and its toilet behind a wall and a door are two rooms
  const byTag = new Map<string, PlanRoom[]>();
  for (const r of rooms) byTag.set(r.label, [...(byTag.get(r.label) ?? []), r]);
  const pieces = (group: PlanRoom[]) => {
    if (group.length < 2) return false;
    // open to another space with the same tag: one open-plan space read in pieces
    if (group.some((g) => g.open_m > 0)) return true;
    const names = group.map((g) => g.name);
    if (names.some((n) => PIECE_WORDS.test(n))) return true;
    const plain = names.map((n) => n.replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim());
    return new Set(plain).size < plain.length;
  };
  for (const r of rooms) if (pieces(byTag.get(r.label) ?? [])) r.doubts.push("sameTag");
  return { floor, rooms, conflicts: d.conflicts.slice(0, 20).map((c) => c.slice(0, 200)) };
}

/** A wet space: its walls / ceiling are priced as wet (moisture board / paint), set per area — never folded into a dry room. */
export const isWet = (name: string) => /حمام|دورة\s*مياه|مرحاض|مغسل|toilet|bath|\bw\.?c\b|wash|lav/i.test(name);

/**
 * A space that only serves one room (owner, Dec 2026: «تندمج في غرفتها»): a dressing room, closet or
 * lobby becomes a part of that room behind a wall with a door (open 0 — both faces painted). A WET
 * space (bath, toilet, wash area) stays its own area, since moisture board and paint are chosen per
 * area (review: folding it would price it as the bedroom), tied to its room by name and listed
 * right after it. Followed through chains; a loop, itself or a shaft never folds; a space that
 * can't be taken whole, whose room has no size or isn't on the sheet stays a row, said.
 */
function foldServing(rows: PlanRoom[], serves: (string | null)[]): PlanRoom[] {
  const piece = (x: PlanRoom) => PIECE_WORDS.test(x.name);
  // the row a tag points at: its room (painted, not a piece, serving nothing), else any painted row of it
  const rowOf = (to: string, seen: Set<number>) => {
    const c = rows.flatMap((r, j) => (r.label === to && !seen.has(j) ? [j] : []));
    return c.find((j) => rows[j].finish && !piece(rows[j]) && serves[j] == null) ?? c.find((j) => rows[j].finish) ?? -1;
  };
  type Root = { at: number } | { missing: string; at: number } | null;
  const root = (i: number): Root => {
    const seen = new Set<number>([i]);
    let at = i;
    for (;;) {
      const to = serves[at];
      const next = rowOf(to!, seen);
      if (next < 0) {
        // the tag isn't on this sheet: what was reached so far (said on the last row); a loop / a shaft: nothing
        if (!rows.some((r) => r.label === to)) return at === i ? { missing: to!, at: -1 } : { at };
        return null;
      }
      if (serves[next] == null || isWet(rows[next].name)) return { at: next };
      seen.add(next);
      at = next;
    }
  };
  const out = rows.map((r) => ({ ...r, parts: [...r.parts], doubts: [...r.doubts], notes: [...r.notes] }));
  const gone = new Set<number>();
  const under = new Map<number, number[]>();
  rows.forEach((r, i) => {
    if (serves[i] == null || !r.finish) return;
    const to = root(i);
    if (!to) return;
    if ("missing" in to) {
      out[i].doubts.push("notJoined");
      out[i].belongs_to = { label: to.missing, name: to.missing };
      return;
    }
    const room = out[to.at];
    if (isWet(r.name)) {
      out[i].belongs_to = { label: room.label, name: room.name };
      under.set(to.at, [...(under.get(to.at) ?? []), i]);
      return;
    }
    if (room.length_m == null || room.width_m == null || !canMerge(room, out[i])) {
      out[i].doubts.push("notJoined");
      out[i].belongs_to = { label: room.label, name: room.name };
      return;
    }
    out[to.at] = joinServing(room, out[i]);
    gone.add(i);
  });
  const placed = new Set([...under.values()].flat());
  return out.flatMap((r, i) => (gone.has(i) || placed.has(i) ? [] : [r, ...(under.get(i) ?? []).map((j) => out[j])]));
}

/** A serving space joined to its room: a part behind a wall with a door, its own parts, doubts and notes with it. */
export function joinServing<T extends PlanRoom>(room: T, row: PlanRoom): T {
  const doubts = [...room.doubts];
  const sized = row.length_m != null && row.width_m != null;
  for (const x of row.doubts) if (x !== "notJoined" && x !== "sameTag" && !(sized && x === "missingSize") && !doubts.includes(x)) doubts.push(x);
  return {
    ...room,
    parts: [...room.parts, { kind: "add" as const, length: row.length_m!, width: row.width_m!, open: 0 }, ...row.parts],
    open_m: Math.min(400, room.open_m + row.open_m),
    doubts,
    notes: [...room.notes, ...row.notes.map((n) => `${row.name}: ${n}`)],
    includes: [...(room.includes ?? []), { label: row.label, name: row.name }, ...(row.includes ?? [])],
  };
}

/**
 * The reviewer joins a row into its room (owner: «زر دمج»): the row becomes an added part. Where it
 * joins is unknown, so its shorter side is taken as the open one and the room is marked to check it.
 */
export function mergeInto<T extends PlanRoom>(room: T, row: PlanRoom): T {
  const part = { kind: "add" as const, length: row.length_m!, width: row.width_m!, open: Math.min(row.length_m!, row.width_m!) };
  const rest = room.doubts.filter((x) => x !== "sameTag");
  for (const x of row.doubts) if (x !== "sameTag" && !rest.includes(x)) rest.push(x);
  const includes = [...(room.includes ?? []), ...(row.includes ?? [])];
  return {
    ...room,
    parts: [...room.parts, part, ...row.parts],
    // its sides open to another space stay open
    open_m: Math.min(400, room.open_m + row.open_m),
    doubts: rest.includes("checkJoin") ? rest : [...rest, "checkJoin"],
    notes: [...room.notes, ...row.notes],
    ...(includes.length ? { includes } : {}),
  };
}

/**
 * The row a row folds into (owner: «زر دمج»), whatever order the AI listed them in: a piece (named
 * part / recess / corridor…) folds into a row of its tag that isn't one, else the smaller into the
 * larger — never the main room into its own piece. -1 = this row is the one others fold into.
 */
export function mergeTargetIndex<T extends PlanRoom & { saved?: boolean }>(rows: T[], ri: number): number {
  const r = rows[ri];
  const area = (x: PlanRoom) => (x.length_m ?? 0) * (x.width_m ?? 0);
  const piece = (x: PlanRoom) => PIECE_WORDS.test(x.name);
  let best = -1;
  rows.forEach((x, j) => {
    if (j === ri || x.label !== r.label || x.saved || !canMerge(x, r)) return;
    const bigger = piece(r) !== piece(x) ? piece(r) && !piece(x) : area(x) > area(r) || (area(x) === area(r) && j < ri);
    if (bigger && (best < 0 || area(x) > area(rows[best]))) best = j;
  });
  return best;
}

/** A row can be merged only whole: its size known, no cut corners of its own (they'd lose their corner), within the part limit. */
export function canMerge(room: PlanRoom, row: PlanRoom): boolean {
  if (row.length_m == null || row.width_m == null) return false;
  if (row.parts.some((p) => p.kind === "cut")) return false;
  return room.parts.length + 1 + row.parts.length <= MAX_PARTS;
}

/** A label read on two sheets (the same room drawn twice) — its own tag or a tag folded into it: every copy after the first is flagged and left unticked. */
export function markRepeats<T extends { label: string; doubts?: PlanDoubt[]; includes?: { label: string }[] }>(sheets: T[][]): (T & { repeated: boolean })[][] {
  const seen = new Set<string>();
  const tags = (r: T) => [r.label, ...(r.includes ?? []).map((x) => x.label)];
  return sheets.map((rooms) => {
    const out = rooms.map((r) => (tags(r).some((l) => seen.has(l)) ? { ...r, repeated: true, ...(r.doubts ? { doubts: [...r.doubts, "repeated" as const] } : {}) } : { ...r, repeated: false }));
    for (const r of rooms) for (const l of tags(r)) seen.add(l);
    return out;
  });
}

/** The room name saved in the survey: «مجلس (GF-07)». */
export const planRoomName = (r: { name: string; label: string; includes?: { label: string }[]; belongs_to?: { label: string; name: string } }) => {
  const tags = [r.label, ...(r.includes ?? []).map((x) => x.label)].filter((x, i, a) => x && a.indexOf(x) === i && !r.name.includes(x));
  // a wet space tied to its room: «حمام غرفة نوم ماستر»
  const of = r.belongs_to && r.belongs_to.name !== r.belongs_to.label && !r.name.includes(r.belongs_to.name) ? ` ${r.belongs_to.name}` : "";
  const suffix = tags.length ? ` (${tags.join(" + ")})` : "";
  // the tags are never cut: the name gives way
  return `${`${r.name}${of}`.slice(0, Math.max(1, 80 - suffix.length)).trim()}${suffix}`.slice(0, 80);
};

/**
 * A size typed in a review row: Arabic digits («٤٫٥») and a comma decimal («4,5») accepted; only
 * what the room form accepts (0 < v ≤ max: 200 m for length / width, 30 m for height), else empty.
 */
export function roomSize(text: string, max: number): number | null {
  const v = toNumber(text.replace(/,/g, "."));
  return typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v * 100) / 100 : null;
}
