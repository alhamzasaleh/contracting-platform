/**
 * A room's shape (owner, Dec 2026): one room per tag on the plan, drawn as its main rectangle plus
 * parts — an added rectangle (a recess, an L leg, an open dressing area, a corridor of an open-plan
 * space) or a corner cut at an angle. A boundary with no wall is never a wall: a part's side on the
 * room (`open`) and the room's sides open to another tagged space (`open_m`) leave the perimeter.
 * A curved room takes the owner's own area / perimeter. Pure — shared by the browser and the server.
 */
import { z } from "zod";

export type RoomPart = {
  /** add = a rectangle joined to the room; cut = a right-angled triangle cut off a corner (its legs) */
  kind: "add" | "cut";
  length: number;
  width: number;
  /** metres of the part's side on the room with no wall between (add only) */
  open: number;
};

export type RoomShape = {
  length_m: number;
  width_m: number;
  parts?: RoomPart[];
  /** metres of the room's own sides open to another tagged space */
  open_m?: number;
  /** the owner's own figures for a curved / unusual room — they win over the drawing */
  area_m2?: number | null;
  perimeter_m?: number | null;
};

export const MAX_PARTS = 12;

export const roomPartSchema = z
  .object({
    kind: z.enum(["add", "cut"]),
    length: z.number().gt(0).max(200),
    width: z.number().gt(0).max(200),
    open: z.number().min(0).max(200),
  })
  .strict();

const r2 = (x: number) => Math.round(x * 100) / 100;
const parts = (r: RoomShape) => r.parts ?? [];

/** Ceiling / floor area of the whole shape. */
export function roomArea(r: RoomShape): number {
  if (r.area_m2 != null && r.area_m2 > 0) return r.area_m2;
  let a = r.length_m * r.width_m;
  for (const p of parts(r)) a += p.kind === "add" ? p.length * p.width : -(p.length * p.width) / 2;
  // unrounded, as rooms always were: the survey rounds the sum once
  return Math.max(0, a);
}

/**
 * Cut corners must fit the room (a typo like 15 for 1.5 would otherwise save a 0.75 m² room):
 * each leg within its side, and together never more than half the rectangle.
 */
export function partsFit(r: RoomShape): boolean {
  const cuts = parts(r).filter((p) => p.kind === "cut");
  if (cuts.some((p) => p.length > r.length_m + 1e-9 || p.width > r.width_m + 1e-9)) return false;
  return cuts.reduce((s, p) => s + (p.length * p.width) / 2, 0) <= (r.length_m * r.width_m) / 2 + 1e-9;
}

/**
 * The wall segments around the shape: the main rectangle's sides (less what its parts and open sides
 * take) and each added part's own outer sides. Their sum is the perimeter; the gypsum edge angle is
 * cut from them.
 */
export function roomEdges(r: RoomShape): { main: number[]; parts: { edges: number[] }[] } {
  const L = r.length_m;
  const W = r.width_m;
  // sides as [L, L, W, W]; every reduction comes off the longest side still long enough
  const main = [L, L, W, W];
  const take = (list: number[], amount: number) => {
    let left = amount;
    while (left > 1e-9) {
      const i = list.reduce((best, x, j) => (x > list[best] ? j : best), 0);
      if (list[i] <= 1e-9) break;
      const d = Math.min(list[i], left);
      list[i] -= d;
      left -= d;
    }
  };
  const added: { edges: number[] }[] = [];
  for (const p of parts(r)) {
    if (p.kind === "cut") {
      // the two legs come off one length side and one width side; the slanted side replaces them
      const li = main[0] >= p.length ? 0 : 1;
      main[li] = Math.max(0, main[li] - p.length);
      const wi = main[2] >= p.width ? 2 : 3;
      main[wi] = Math.max(0, main[wi] - p.width);
      main.push(Math.hypot(p.length, p.width));
      continue;
    }
    const open = Math.min(p.open, Math.max(p.length, p.width));
    const own = [p.length, p.length, p.width, p.width];
    // the part's side on the room loses the open stretch, and so does the room's side
    // its side on the room = the shortest side that holds the open stretch
    const fits = own.map((x, j) => [x, j] as const).filter(([x]) => x >= open - 1e-9).sort((a, b) => a[0] - b[0]);
    if (fits.length) own[fits[0][1]] = Math.max(0, own[fits[0][1]] - open);
    else take(own, open);
    take(main, open);
    added.push({ edges: own.filter((x) => x > 0.005).map(r2) });
  }
  take(main, r.open_m ?? 0);
  let out = { main: main.filter((x) => x > 0.005).map(r2), parts: added };
  // the owner's own perimeter: the same segments, scaled to it
  if (r.perimeter_m != null && r.perimeter_m > 0) {
    const sum = [...out.main, ...out.parts.flatMap((p) => p.edges)].reduce((a, b) => a + b, 0);
    if (sum > 0) {
      const k = r.perimeter_m / sum;
      out = { main: out.main.map((x) => x * k), parts: out.parts.map((p) => ({ edges: p.edges.map((x) => x * k) })) };
    } else out = { main: [r.perimeter_m], parts: out.parts };
  }
  return out;
}

/** Length of wall around the room (the owner's figure when he gave one). */
export function roomPerimeter(r: RoomShape): number {
  if (r.perimeter_m != null && r.perimeter_m > 0) return r.perimeter_m;
  const e = roomEdges(r);
  return Math.max(0, [...e.main, ...e.parts.flatMap((p) => p.edges)].reduce((a, b) => a + b, 0));
}

/** Area of the main rectangle alone, less its cut corners (the gypsum grid of the main rectangle). */
export function mainArea(r: RoomShape): number {
  let a = r.length_m * r.width_m;
  for (const p of parts(r)) if (p.kind === "cut") a -= (p.length * p.width) / 2;
  return Math.max(0, a);
}

/** A shape's parts read from the database: only well-formed ones (a bad part never breaks a room). */
export function cleanParts(raw: unknown): RoomPart[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p) => {
    const ok = roomPartSchema.safeParse(p);
    return ok.success ? [ok.data] : [];
  }).slice(0, MAX_PARTS);
}

const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
const n0 = (v: unknown) => num(v) ?? 0;

/** One survey room row (any loader) → the room the survey and pricing use. */
export function roomFromRow<T extends Record<string, unknown>>(r: T) {
  const area = num(r.area_m2);
  const perimeter = num(r.perimeter_m);
  return {
    id: String(r.id),
    name: String(r.name),
    unit_label: (r.unit_label as string | null) ?? null,
    length_m: n0(r.length_m),
    width_m: n0(r.width_m),
    height_m: n0(r.height_m),
    openings_m2: n0(r.openings_m2),
    gypsum_ceiling: !!r.gypsum_ceiling,
    ceiling_board: (r.ceiling_board as "normal" | "moisture" | "fire") ?? "normal",
    paint_walls: !!r.paint_walls,
    paint_ceiling: !!r.paint_ceiling,
    wall_zone: (r.wall_zone as "normal" | "wet" | "decorative") ?? "normal",
    c_along: (r.c_along as "length" | "width" | null | undefined) ?? null,
    parts: cleanParts(r.parts),
    open_m: n0(r.open_m),
    area_m2: area && area > 0 ? area : null,
    perimeter_m: perimeter && perimeter > 0 ? perimeter : null,
    // ceiling levels, cornice, frames, curtain pocket (owner, Dec 2026)
    levels: cleanLevels(r.levels),
    wall_cornice: !!r.wall_cornice,
    frames_m: n0(r.frames_m),
    curtain_m: n0(r.curtain_m),
  };
}

/** A room's stored coffers: only well-formed ones (size, drop, cornice), at most 6. */
export function cleanLevels(raw: unknown): { l: number; w: number; drop: number; cornice: boolean }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
    .map((c) => ({ l: Number(c.l), w: Number(c.w), drop: Number(c.drop), cornice: c.cornice === true }))
    .filter((c) => c.l > 0 && c.w > 0 && c.drop > 0 && Number.isFinite(c.l + c.w + c.drop))
    .slice(0, 6);
}

/** Whether the room isn't a plain rectangle (its shape is shown / reviewed). */
export const isShaped = (r: RoomShape) => parts(r).length > 0 || (r.open_m ?? 0) > 0 || r.area_m2 != null || r.perimeter_m != null;
