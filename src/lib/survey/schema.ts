import { z } from "zod";
import { roomSize } from "@/lib/survey/plan";

const area = z.number().min(0).max(1_000_000);
const HATCH_SIZES = ["30x30", "40x40", "50x50", "60x60", "60x120"] as const;

/**
 * Totals of a survey entered as total areas. Every field is optional — the supervisor fills only what
 * the client needs. Hatches are counted per size and **any subset of sizes** may be given (Zod 4's
 * `z.record(z.enum(…))` demands every key, which silently refused a save with one hatch size).
 */
export const surveyTotalsSchema = z
  .object({
    ceilNormal: area, ceilMoisture: area, ceilFire: area, partitions: area, troughM: area, shadowM: area,
    // ceiling levels: total drop edge (m) + drop height (m); cornice / frames / curtain pockets (m) — owner, Dec 2026
    levelEdgeM: area, levelDrop: z.number().min(0).max(1.5), corniceM: area, frameM: area, curtainM: area,
    hatches: z.partialRecord(z.enum(HATCH_SIZES), z.number().int().min(0).max(1000)),
    walls: area, ceilings: area, wet: area, decorative: area,
    colours: z.number().int().min(1).max(30), ceilingColours: z.number().int().min(1).max(30), crackM: area,
    facade: area, extColours: z.number().int().min(1).max(30), scaffoldDays: z.number().min(0).max(1000),
  })
  .partial()
  .strict()
  // a drop edge without its height would price the metal and labour but no board
  .refine((t) => !(t.levelEdgeM && t.levelEdgeM > 0) || (t.levelDrop ?? 0) > 0, { path: ["levelDrop"], message: "levelDropNeeded" });

/** num() of the room form: Arabic digits, a comma decimal, the room form's limits */
const height = z.preprocess((v) => (typeof v === "string" ? roomSize(v, 30) ?? Number.NaN : v), z.number().min(0.01).max(30));

/**
 * «تطبيق على عدة غرف» (owner, Nov 2026): the same services for many rooms of one survey at once —
 * only the settings given change, every other field of each room stays as it is.
 */
export const bulkRoomsSchema = z
  .object({
    survey_id: z.uuid(),
    ids: z.array(z.uuid()).min(1).max(300),
    patch: z
      .object({
        gypsum_ceiling: z.boolean(),
        ceiling_board: z.enum(["normal", "moisture", "fire"]),
        paint_walls: z.boolean(),
        paint_ceiling: z.boolean(),
        wall_zone: z.enum(["normal", "wet", "decorative"]),
        c_along: z.enum(["length", "width"]).nullable(),
        height_m: height,
      })
      .partial()
      .strict()
      .refine((p) => Object.keys(p).length > 0, "empty"),
  })
  .strict();

export type BulkScope = { kind: "all" } | { kind: "floor"; floor: string | null } | { kind: "pick"; ids: string[] };

/** The rooms a bulk change applies to, in the survey's order. */
export function bulkTargets(rooms: { id: string; unit_label: string | null }[], scope: BulkScope): string[] {
  if (scope.kind === "all") return rooms.map((r) => r.id);
  if (scope.kind === "floor") return rooms.filter((r) => (r.unit_label ?? null) === scope.floor).map((r) => r.id);
  const picked = new Set(scope.ids);
  return rooms.filter((r) => picked.has(r.id)).map((r) => r.id);
}

export type BulkChoice = {
  gypsum: "keep" | "yes" | "no";
  board: "keep" | "normal" | "moisture" | "fire";
  walls: "keep" | "yes" | "no";
  zone: "keep" | "normal" | "wet" | "decorative";
  ceiling: "keep" | "yes" | "no";
  height: number | null;
  /** C channel direction: «بدون تغيير» / automatic / along the length / width */
  dir?: "keep" | "auto" | "length" | "width";
};

/** The settings to send: «بدون تغيير» and choices hidden on screen (board with gypsum «no», wall zone with wall paint «no») are left out. */
export function bulkPatch(c: BulkChoice): Record<string, string | boolean | null> {
  const dir = c.dir ?? "keep";
  return {
    ...(c.gypsum !== "keep" && { gypsum_ceiling: c.gypsum === "yes" }),
    // gypsum off clears the direction (as the room dialog does); else the chosen one
    ...(c.gypsum === "no" ? { c_along: null } : dir !== "keep" && { c_along: dir === "auto" ? null : dir }),
    ...(c.board !== "keep" && c.gypsum !== "no" && { ceiling_board: c.board }),
    ...(c.walls !== "keep" && { paint_walls: c.walls === "yes" }),
    ...(c.zone !== "keep" && c.walls !== "no" && { wall_zone: c.zone }),
    ...(c.ceiling !== "keep" && { paint_ceiling: c.ceiling === "yes" }),
    ...(c.height != null && { height_m: String(c.height) }),
  };
}

/**
 * A room's coffers (owner, Dec 2026: «مستويين / ثلاث مستويات»): each fits the room (either way round),
 * drops 5 cm – 1.5 m; at most 6 per room.
 */
export const cofferSchema = z.object({ l: z.number().min(0.1).max(200), w: z.number().min(0.1).max(200), drop: z.number().min(0.05).max(1.5), cornice: z.boolean() }).strict();
export function roomSchemaLevels(L: number, W: number) {
  const big = Math.max(L, W), small = Math.min(L, W);
  return z
    .array(cofferSchema)
    .max(6)
    .refine((list) => list.every((c) => Math.max(c.l, c.w) <= big + 1e-9 && Math.min(c.l, c.w) <= small + 1e-9), "cofferTooBig");
}
