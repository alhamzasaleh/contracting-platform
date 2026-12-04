/**
 * Survey → quantities (Appendix A.3). One survey serves every service:
 * rooms are entered once (L × W × H, openings), each room says what applies
 * (gypsum ceiling and its board type; wall paint and its zone; ceiling paint).
 * Things rooms can't give (façade area, partitions, troughs, hatches…) are
 * entered as totals. In "total" mode every area is a total.
 */
import { EMPTY_QUANTITIES, type Quantities, type ServiceKind } from "@/lib/pricing";
import { mainArea, roomArea, roomEdges, roomPerimeter as shapePerimeter, type RoomPart } from "@/lib/survey/shape";

export type BoardType = "normal" | "moisture" | "fire";
export type WallZone = "normal" | "wet" | "decorative";

export type SurveyRoom = {
  id: string;
  name: string;
  unit_label: string | null;
  length_m: number;
  width_m: number;
  height_m: number;
  openings_m2: number;
  gypsum_ceiling: boolean;
  ceiling_board: BoardType;
  paint_walls: boolean;
  paint_ceiling: boolean;
  wall_zone: WallZone;
  /** C channels along the length / width; null / missing = automatic (cheaper way) */
  c_along?: "length" | "width" | null;
  /** the room's shape beyond its main rectangle (owner, Dec 2026 — `src/lib/survey/shape.ts`) */
  parts?: RoomPart[];
  open_m?: number;
  area_m2?: number | null;
  perimeter_m?: number | null;
  /** coffers recessed into this room's ceiling (owner, Dec 2026): size, drop (m), cornice along the drop */
  levels?: Coffer[];
  /** cornice along the walls (room perimeter) */
  wall_cornice?: boolean;
  /** frames (براويز) and curtain pocket (بيت ستارة), m */
  frames_m?: number;
  curtain_m?: number;
};

export type Coffer = { l: number; w: number; drop: number; cornice: boolean };

/** Totals entered directly (always used for what rooms don't cover). */
export type SurveyTotals = Partial<Omit<Quantities, "gypsumRooms" | "framing">>;

export type SurveyMode = "total" | "rooms";

/** Ceiling / floor area of the room's whole shape. */
export const roomCeiling = (r: SurveyRoom) => roomArea(r);
/** Wall length around the room: open sides and the sides its parts join on are no walls. */
export const roomPerimeter = (r: SurveyRoom) => shapePerimeter(r);
/** Wall area = perimeter × height − openings (never below zero). */
export const roomWalls = (r: SurveyRoom) => Math.max(0, roomPerimeter(r) * r.height_m - r.openings_m2);

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Quantities for one service from a survey. */
export function surveyQuantities(kind: ServiceKind, mode: SurveyMode, rooms: SurveyRoom[], totals: SurveyTotals): Quantities {
  const q: Quantities = { ...EMPTY_QUANTITIES, ...totals, hatches: { ...(totals.hatches ?? {}) } };
  if (mode === "total" || rooms.length === 0) return q;

  if (kind === "gypsum") {
    const g = rooms.filter((r) => r.gypsum_ceiling);
    q.ceilNormal = round2(g.filter((r) => r.ceiling_board === "normal").reduce((s, r) => s + roomCeiling(r), 0));
    q.ceilMoisture = round2(g.filter((r) => r.ceiling_board === "moisture").reduce((s, r) => s + roomCeiling(r), 0));
    q.ceilFire = round2(g.filter((r) => r.ceiling_board === "fire").reduce((s, r) => s + roomCeiling(r), 0));
    // real dimensions → metal runs per room, real perimeters (A.4)
    // levels, cornices, frames and curtain pockets (owner, Dec 2026) — only rooms with a gypsum ceiling
    let edge = 0;
    let dropArea = 0;
    const runs: number[] = [];
    for (const r of g) {
      for (const c of r.levels ?? []) {
        const e = 2 * (c.l + c.w);
        edge += e;
        dropArea += e * c.drop;
        if (c.cornice) runs.push(c.l, c.l, c.w, c.w);
      }
      // along the walls: the room's outline (its parts and cut corners; open sides have no wall)
      if (r.wall_cornice) {
        const e = roomEdges(r);
        runs.push(...[...e.main, ...e.parts.flatMap((x) => x.edges)].filter((x) => x > 1e-6).map(round2));
      }
    }
    // lengths typed among the survey's extras are added to the rooms' (never lost)
    const typedEdge = totals.levelEdgeM ?? 0;
    if (typedEdge > 0) {
      edge += typedEdge;
      dropArea += typedEdge * (totals.levelDrop ?? 0);
    }
    if ((totals.corniceM ?? 0) > 0) runs.push(totals.corniceM!);
    q.levelEdgeM = round2(edge);
    q.levelDrop = edge > 0 ? Math.round((dropArea / edge) * 10000) / 10000 : 0;
    q.corniceRuns = runs;
    q.corniceM = round2(runs.reduce((a, b) => a + b, 0));
    q.frameM = round2(g.reduce((s, r) => s + (r.frames_m ?? 0), 0) + (totals.frameM ?? 0));
    q.curtainM = round2(g.reduce((s, r) => s + (r.curtain_m ?? 0), 0) + (totals.curtainM ?? 0));
    // each added part is laid as its own grid; the edge angle follows the room's outline
    q.gypsumRooms = g.flatMap((r) => {
      const edges = roomEdges(r);
      const unit = r.unit_label ? { unit: r.unit_label } : {};
      const adds = (r.parts ?? []).filter((p) => p.kind === "add");
      const shaped = adds.length > 0 || (r.parts ?? []).length > 0 || (r.open_m ?? 0) > 0 || r.area_m2 != null || r.perimeter_m != null;
      // the owner's own area: the main rectangle takes what the parts don't
      const area = r.area_m2 != null ? Math.max(0, r.area_m2 - adds.reduce((s, p) => s + p.length * p.width, 0)) : mainArea(r);
      return [
        { id: r.id, name: r.name, L: r.length_m, W: r.width_m, boardType: r.ceiling_board, ...(r.c_along ? { cAlong: r.c_along } : {}), ...unit, ...(shaped ? { area, edges: edges.main } : {}) },
        ...adds.map((p, i) => ({ id: `${r.id}~${i + 1}`, name: `${r.name} +${i + 1}`, L: Math.max(p.length, p.width), W: Math.min(p.length, p.width), boardType: r.ceiling_board, ...unit, edges: edges.parts[i]?.edges ?? [] })),
      ];
    });
  }
  if (kind === "interior") {
    const walls = rooms.filter((r) => r.paint_walls);
    q.walls = round2(walls.reduce((s, r) => s + roomWalls(r), 0));
    q.wet = round2(walls.filter((r) => r.wall_zone === "wet").reduce((s, r) => s + roomWalls(r), 0));
    q.decorative = round2(walls.filter((r) => r.wall_zone === "decorative").reduce((s, r) => s + roomWalls(r), 0));
    q.ceilings = round2(rooms.filter((r) => r.paint_ceiling).reduce((s, r) => s + roomCeiling(r), 0));
  }
  return q;
}

/** Simple readiness of a survey for a service (what's still missing). */
export function surveyGaps(kind: ServiceKind, q: Quantities): string[] {
  const gaps: string[] = [];
  if (kind === "gypsum" && q.ceilNormal + q.ceilMoisture + q.ceilFire + q.partitions <= 0) gaps.push("no_gypsum_area");
  if (kind === "interior" && q.walls + q.ceilings <= 0) gaps.push("no_paint_area");
  if (kind === "exterior" && q.facade <= 0) gaps.push("no_facade_area");
  return gaps;
}
