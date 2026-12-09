/**
 * Pricing by steps — the owner's model (agreed Nov 2026):
 *
 *   MATERIALS  (product once → brands → packs & prices)       src/lib/catalogue
 *   TEMPLATE   (per service: default choices + rates)          this file: defaults
 *   PRICING    (per client: every step chosen — product, brand, coats; labour source)
 *
 * One rule: a step is priced exactly as chosen. If something chosen can't be
 * priced, it is shown with its reason — never dropped silently.
 *
 * Pure: no I/O. The engine (src/lib/engine) does the quantity maths.
 */
import {
  buildEngineConfig,
  computeExterior,
  computeGypsum,
  computeInterior,
  GENERIC_DEFAULT_BRAND,
  optimisePacks,
  priceProject,
  type CatalogueData,
  type CatalogueProduct,
  type EngineResult,
  type GypsumFraming,
  type Line,
  type PriceSummary,
} from "@/lib/engine";

import { unitKey } from "@/lib/purchases";

/** margin % + partner reward % at or above this can't be issued (the price would be ≥ 10 × the cost). */
export const MAX_MARGIN_AND_REWARD = 90;

export type ServiceKind = "gypsum" | "interior" | "exterior";
export const SERVICE_KINDS: ServiceKind[] = ["gypsum", "interior", "exterior"];

/** A coat count asked per surface (walls / ceilings / façades / wet…). */
export type CoatSlot = { key: string; rateKey?: string; fallback: number; max: number };

export type StepDef = {
  key: string;
  /** Roles a product for this step can fill (first = the one priced). */
  roles: string[];
  /** Brand-only step: one brand choice for several parts (e.g. all metal profiles). */
  brandOnly?: boolean;
  coats?: CoatSlot[];
  /** Optional step without coats (on / off). */
  toggle?: boolean;
  defaultOn?: boolean;
  /** Only shown when this returns true. */
  when?: (o: Options) => boolean;
  /**
   * A feature step (cornice, frames — owner, Dec 2026): its product is chosen on the pricing screen only
   * when the job has it; the client's quote names it with its length among the features, never as a step.
   */
  feature?: (q: Quantities) => boolean;
};

export type Options = {
  method: "roller" | "profile" | "spray";
  variant: "new" | "repaint";
  suspension: "rod" | "vertical_c";
  layers: number;
  hangingHeight: number; // m
  cSpacing: number; // m
  omegaSpacing: number; // m
  /** §3.5: labour + materials | labour only (client supplies materials) | materials supply only. */
  projectType?: "full" | "labour" | "supply";
};

export const EXTERIOR_FINISH_ROLE: Record<Options["method"], string> = { roller: "acrylic", profile: "profile", spray: "spray_acrylic" };

const METAL = ["c_channel", "omega", "rod", "vertical_hanger", "edge_angle", "trough_angle", "shadow", "stud", "track"];
const FIXINGS = ["washers", "anchors", "clips", "angle_screws", "board_screws"];

export const STEPS: Record<ServiceKind, StepDef[]> = {
  interior: [
    { key: "putty", roles: ["putty"], coats: [{ key: "walls", rateKey: "interior.coats.wallPutty", fallback: 2, max: 3 }, { key: "ceilings", rateKey: "interior.coats.ceilingPutty", fallback: 1, max: 3 }] },
    { key: "sealer", roles: ["sealer"], coats: [{ key: "walls", fallback: 0, max: 3 }] },
    { key: "primer", roles: ["primer"], coats: [{ key: "walls", rateKey: "interior.coats.primer", fallback: 1, max: 3 }, { key: "ceilings", rateKey: "interior.coats.primer", fallback: 1, max: 3 }] },
    { key: "wall_finish", roles: ["wall_finish"], coats: [{ key: "walls", rateKey: "interior.coats.wallFinish", fallback: 2, max: 3 }] },
    { key: "ceiling_paint", roles: ["ceiling_paint"], coats: [{ key: "ceilings", rateKey: "interior.coats.ceilingPaint", fallback: 2, max: 3 }] },
    { key: "moisture", roles: ["moisture"], coats: [{ key: "wet", rateKey: "interior.coats.moisture", fallback: 2, max: 3 }] },
    { key: "decorative", roles: ["decorative"], toggle: true, defaultOn: true },
    { key: "sandpaper", roles: ["sandpaper"], toggle: true, defaultOn: true },
    { key: "floor_nylon", roles: ["floor_nylon"], toggle: true, defaultOn: true },
    { key: "masking_tape", roles: ["masking_tape"], toggle: true, defaultOn: true },
  ],
  exterior: [
    { key: "sealer", roles: ["sealer"], coats: [{ key: "facades", fallback: 0, max: 3 }] },
    { key: "primer", roles: ["ext_primer"], coats: [{ key: "facades", rateKey: "exterior.coats.primer", fallback: 1, max: 3 }] },
    { key: "putty", roles: ["ext_putty"], coats: [{ key: "facades", rateKey: "exterior.coats.putty", fallback: 1, max: 3 }], when: (o) => o.method !== "profile" },
    { key: "finish_roller", roles: ["acrylic"], coats: [{ key: "facades", rateKey: "exterior.coats.finish", fallback: 2, max: 3 }], when: (o) => o.method === "roller" },
    // profile is applied as a single coat (owner) — not the acrylic finish rate (2)
    { key: "finish_profile", roles: ["profile"], coats: [{ key: "facades", fallback: 1, max: 3 }], when: (o) => o.method === "profile" },
    { key: "finish_spray", roles: ["spray_acrylic"], coats: [{ key: "facades", rateKey: "exterior.coats.finish", fallback: 2, max: 3 }], when: (o) => o.method === "spray" },
  ],
  gypsum: [
    { key: "board_normal", roles: ["board_normal"] },
    { key: "board_moisture", roles: ["board_moisture"] },
    { key: "board_fire", roles: ["board_fire"] },
    { key: "metal", roles: METAL, brandOnly: true },
    { key: "fixings", roles: FIXINGS, brandOnly: true },
    { key: "joint_tape", roles: ["joint_tape"] },
    { key: "joint_compound", roles: ["joint_compound"] },
    // owner, Dec 2026: priced only when the job has cornice / frames (no product → flagged, never dropped)
    { key: "cornice", roles: ["cornice"], feature: (q) => (q.corniceM ?? 0) > 0 },
    { key: "frame", roles: ["frame"], feature: (q) => (q.frameM ?? 0) > 0 },
    { key: "insulation", roles: ["insulation"], toggle: true, defaultOn: false },
  ],
};

/**
 * A selection saved before a step existed (cornice / frames, Dec 2026) gets that step from the defaults,
 * keeping every choice it has — screens read every step of the service.
 */
export function withDefaultSteps(saved: Selection, defaults: Selection): Selection {
  return { ...saved, steps: { ...defaults.steps, ...saved.steps } };
}

/** labour lines of the features added in Dec 2026 → the rate the owner sets on «المعدلات» */
const FEATURE_RATE: Record<string, string> = {
  labour_level: "labour.gypsum.level", labour_cornice: "labour.gypsum.cornice", labour_frame: "labour.gypsum.frame", labour_curtain: "labour.gypsum.curtain",
};

/** The cornice's straight runs: the rooms' sides when they add up to the length, else one run of the typed length. */
export function corniceRunsOf(q: Pick<Quantities, "corniceM" | "corniceRuns">): number[] {
  const total = q.corniceM ?? 0;
  if (total <= 0) return [];
  const runs = q.corniceRuns ?? [];
  return runs.length && Math.abs(runs.reduce((a, b) => a + b, 0) - total) < 0.01 ? runs : [total];
}

/** gaugeMm: the steel gauge for the metal step (lines of other gauges are left out; parts with no gauge stay);
 *  widthMm: the stud / track width (owner, Dec 2026 — chosen per client like the gauge) */
export type StepChoice = { lineId: string | null; brand: string | null; coats: Record<string, number>; on: boolean; gaugeMm?: number | null; widthMm?: number | null; thicknessMm?: number | null };

export type Labour =
  | { source: "rates" }
  | { source: "external"; externalId: string | null }
  /** teamId: the Schedule team picked with one tap (its members = the crew) → booked in the schedule */
  | { source: "inhouse"; crew: string[]; teamId?: string | null };

export type Selection = {
  kind: ServiceKind;
  options: Options;
  steps: Record<string, StepChoice>;
  /** Gypsum parts the client supplies or doesn't need (roles). */
  excluded: string[];
  labour: Labour;
  marginPercent: number | null;
  /** Risk reserve on cost (null = the template / A.6 default, 5 %). */
  contingencyPercent?: number | null;
  /**
   * Materials outside the steps, added from a purchase («أضفها لقالب الخدمة», owner, Dec 2026):
   * a catalogue product (brand row) and how much of it (in its own unit) per m² of the job.
   */
  extras?: TemplateExtra[];
};

export type TemplateExtra = { productId: string; perM2: number };

export type Quantities = {
  // gypsum
  ceilNormal: number;
  ceilMoisture: number;
  ceilFire: number;
  partitions: number;
  troughM: number;
  shadowM: number;
  /** ceiling levels (owner, Dec 2026): total length of the coffers' drop edges (m) and their average drop (m) */
  levelEdgeM?: number;
  levelDrop?: number;
  /** cornice along drops and walls (m); `corniceRuns` = its straight sides when the rooms give them */
  corniceM?: number;
  corniceRuns?: number[];
  /** frames (براويز) and curtain pockets (بيت ستارة), m */
  frameM?: number;
  curtainM?: number;
  hatches: Record<string, number>;
  // interior
  walls: number;
  ceilings: number;
  wet: number;
  decorative: number;
  colours: number;
  ceilingColours: number;
  crackM: number;
  /** Measured gypsum rooms (real dimensions) — used instead of total ceiling areas when present. */
  gypsumRooms?: { id: string; name: string; L: number; W: number; boardType: "normal" | "moisture" | "fire"; cAlong?: "length" | "width"; unit?: string; area?: number; edges?: number[] }[];
  /** frozen with a saved version: the framing the technician builds (rooms measured only) */
  framing?: GypsumFraming;
  // exterior
  facade: number;
  extColours: number;
  scaffoldDays: number;
};

export const EMPTY_QUANTITIES: Quantities = {
  ceilNormal: 0, ceilMoisture: 0, ceilFire: 0, partitions: 0, troughM: 0, shadowM: 0, hatches: {},
  walls: 0, ceilings: 0, wet: 0, decorative: 0, colours: 1, ceilingColours: 1, crackM: 0,
  facade: 0, extColours: 1, scaffoldDays: 0,
};

/** Standard choices offered as buttons (owner: "خيارات متعارف عليها"). */
export const PRESETS = {
  hatches: ["30x30", "40x40", "50x50", "60x60", "60x120"],
  hangingHeight: [0.2, 0.4, 0.6, 0.8, 1.0],
  /** ceiling grid: C channels and omegas at the same spacing — a square grid (owner, Nov 2026) */
  grid: [0.4, 0.5, 0.6],
  layers: [1, 2],
};

export type ExternalLabour = { id: string; name: string; service: ServiceKind | null; basis: "external_per_unit" | "external_lump"; rate: number };
export type CrewMember = { id: string; name: string; job: string | null; perDay: number | null };

export type PricingContext = {
  catalogue: CatalogueData;
  external: ExternalLabour[];
  crew: CrewMember[];
  /** in-house teams (Schedule) → one tap picks their members as the crew */
  teams?: { id: string; name: string; members: string[] }[];
  vatPercent: number;
};

/**
 * Whether a step is part of the job as chosen: switched on / has coats, and at least one of its
 * parts isn't supplied by the client (sel.excluded) — what the client's quote lists as included.
 */
export function stepIncluded(step: StepDef, choice: StepChoice | undefined, excluded: readonly string[]): boolean {
  const c = choice ?? { lineId: null, brand: null, coats: {}, on: true };
  const on = step.toggle ? c.on : step.coats ? step.coats.some((k) => (c.coats[k.key] ?? 0) > 0) : true;
  return on && step.roles.some((r) => !excluded.includes(r));
}

const productsFor = (c: CatalogueData, role: string) => c.products.filter((p) => p.role === role);
const priced = (p: CatalogueProduct) => p.packs.some((k) => k.price != null && k.price > 0);

/** Product lines a step can use (for the "which product" choice). */
export function stepLines(c: CatalogueData, step: StepDef): { lineId: string; name: string }[] {
  const seen = new Map<string, string>();
  // a board row's name carries its own thickness: the material (holding several) is named without it
  for (const p of productsFor(c, step.roles[0]))
    if (p.lineId && !seen.has(p.lineId)) seen.set(p.lineId, p.specs?.thicknessMm != null ? p.name.replace(/\s*[0-9]+(\.[0-9]+)?\s*(مم|mm)/gi, "").trim() : p.name);
  return [...seen].map(([lineId, name]) => ({ lineId, name }));
}

/** Steel gauges the catalogue offers for a step's parts (the metal step), smallest first. */
export function stepGauges(c: CatalogueData, step: StepDef): number[] {
  const set = new Set<number>();
  for (const role of step.roles) for (const p of productsFor(c, role)) if (p.specs?.gaugeMm != null) set.add(p.specs.gaugeMm);
  return [...set].sort((a, b) => a - b);
}

/** Board thicknesses under a step's chosen material (owner, Dec 2026: one material, its
 *  thicknesses underneath — 12.5 / 15 mm rows of «لوح جبس عادي»), smallest first. */
export function stepThicknesses(c: CatalogueData, step: StepDef, lineId: string | null): number[] {
  if (step.brandOnly) return [];
  const set = new Set<number>();
  for (const p of productsFor(c, step.roles[0])) if ((!lineId || p.lineId === lineId) && p.specs?.thicknessMm != null) set.add(p.specs.thicknessMm);
  return [...set].sort((a, b) => a - b);
}

/** The rows a non-brand-only step chooses among: its material, and its brand's rows when it has any. */
function thicknessPool(list: CatalogueProduct[], brand: string | null): CatalogueProduct[] {
  const own = list.filter((p) => p.brand === brand);
  return own.length ? own : list;
}
const severalThicknesses = (list: CatalogueProduct[]) => new Set(list.map((p) => p.specs?.thicknessMm ?? null)).size > 1 && list.some((p) => p.specs?.thicknessMm != null);

/** «بدون عرض مسجّل»: the width choice for a stud / track line with no width on file */
export const WIDTH_UNSET = 0;

/** Stud / track widths the catalogue offers for a step's parts (the metal step), smallest first;
 *  `unset` adds WIDTH_UNSET first when a part has a line without a width next to lines with one. */
export function stepWidths(c: CatalogueData, step: StepDef, opts?: { unset?: boolean }): number[] {
  const set = new Set<number>();
  for (const role of step.roles) for (const p of productsFor(c, role)) if (p.specs?.widthMm != null) set.add(p.specs.widthMm);
  const list = [...set].sort((a, b) => a - b);
  const unset = opts?.unset && step.roles.some((role) => severalWidths(c, role) && productsFor(c, role).some((p) => p.specs?.widthMm == null));
  return unset ? [WIDTH_UNSET, ...list] : list;
}

/** A part that comes in more than one width (an unspecced line next to a 75 one counts as two). */
function severalWidths(c: CatalogueData, role: string): boolean {
  const list = productsFor(c, role);
  return list.some((p) => p.specs?.widthMm != null) && new Set(list.map((p) => p.specs?.widthMm ?? null)).size > 1;
}

/** Gypsum roles this job really uses (its engine lines): no studs without partitions… */
export function gypsumRolesUsed(result: { lines: readonly { key: string }[] }): Set<string> {
  const LINE_ROLE: Record<string, string> = { studs: "stud", tracks: "track", vertical_c: "vertical_hanger" };
  return new Set(result.lines.map((l) => LINE_ROLE[l.key] ?? l.key));
}

/** Brands available for a step (in its chosen product line). */
export function stepBrands(c: CatalogueData, step: StepDef, lineId: string | null): (string | null)[] {
  const roles = step.brandOnly ? step.roles : [step.roles[0]];
  const set = new Set<string | null>();
  for (const role of roles) for (const p of productsFor(c, role)) if (!lineId || step.brandOnly || p.lineId === lineId) set.add(p.brand);
  return [...set];
}

/** The maker's own name of a step's brand in its chosen line (Al-Jazeera's profile = «NEWTEX»), null = none entered. */
export function stepTradeName(c: CatalogueData, step: StepDef, lineId: string | null, brand: string | null): string | null {
  const roles = step.brandOnly ? step.roles : [step.roles[0]];
  for (const role of roles) for (const p of productsFor(c, role)) if ((!lineId || step.brandOnly || p.lineId === lineId) && p.brand === brand && p.tradeName) return p.tradeName;
  return null;
}

/** The template's default choices, falling back to the first complete product of each step. */
export function defaultSelection(kind: ServiceKind, c: CatalogueData, template?: Partial<Selection> | null): Selection {
  const options: Options = {
    method: "roller", variant: "new", suspension: "rod", layers: 1, projectType: "full",
    hangingHeight: c.rates["gypsum.hangingHeight"] ?? 0.4,
    cSpacing: c.rates["gypsum.omegaSpacing"] ?? 0.4,
    omegaSpacing: c.rates["gypsum.omegaSpacing"] ?? 0.4,
    ...(template?.options ?? {}),
  };
  // square grid: one spacing for C and omega (older templates may carry another C spacing)
  options.cSpacing = options.omegaSpacing;
  const steps: Record<string, StepChoice> = {};
  for (const s of STEPS[kind]) {
    const saved = template?.steps?.[s.key];
    const best = productsFor(c, s.roles[0]).find(priced) ?? productsFor(c, s.roles[0])[0];
    steps[s.key] = {
      lineId: saved?.lineId ?? best?.lineId ?? null,
      brand: saved?.brand !== undefined ? saved.brand : (best?.brand ?? null),
      coats: Object.fromEntries((s.coats ?? []).map((k) => [k.key, saved?.coats?.[k.key] ?? (k.rateKey ? (c.rates[k.rateKey] ?? k.fallback) : k.fallback)])),
      on: saved?.on ?? (s.toggle ? (s.defaultOn ?? true) : true),
      ...(s.brandOnly && saved?.gaugeMm != null ? { gaugeMm: saved.gaugeMm } : {}),
      ...(s.brandOnly && saved?.widthMm != null ? { widthMm: saved.widthMm } : {}),
      ...(!s.brandOnly && saved?.thicknessMm != null ? { thicknessMm: saved.thicknessMm } : {}),
    };
  }
  return {
    kind,
    options,
    steps,
    excluded: template?.excluded ?? [],
    labour: template?.labour ?? { source: "rates" },
    marginPercent: template?.marginPercent ?? null,
    contingencyPercent: template?.contingencyPercent ?? null,
    extras: template?.extras ?? [],
  };
}

/** The product actually used for a role, given the step choice. */
function choose(c: CatalogueData, role: string, step: StepDef, choice: StepChoice): CatalogueProduct | undefined {
  let list = productsFor(c, role);
  if (!step.brandOnly && choice.lineId) list = list.filter((p) => p.lineId === choice.lineId);
  // the chosen board thickness: that thickness's row only (none → a problem, never another one);
  // «any thickness» while the material has several: the thinnest, and pricing asks ("thickness")
  if (!step.brandOnly && list.some((p) => p.specs?.thicknessMm != null)) {
    if (choice.thicknessMm != null) {
      list = list.filter((p) => p.specs?.thicknessMm === choice.thicknessMm);
      if (!list.length) return undefined;
    } else if (severalThicknesses(thicknessPool(list, choice.brand))) {
      const pool = thicknessPool(list, choice.brand);
      const thin = Math.min(...pool.flatMap((p) => (p.specs?.thicknessMm != null ? [p.specs.thicknessMm] : [])));
      list = list.filter((p) => p.specs?.thicknessMm == null || p.specs.thicknessMm === thin);
    }
  }
  // the chosen steel gauge: parts that come in gauges must be that gauge (none → a problem,
  // never silently another gauge); parts without a gauge (rods, hangers…) stay as they are
  if (step.brandOnly && choice.gaugeMm != null) {
    list = list.filter((p) => p.specs?.gaugeMm == null || p.specs.gaugeMm === choice.gaugeMm);
    if (!list.length) return undefined;
  }
  // the chosen stud / track width (owner, Dec 2026): a part that comes in widths takes that width's
  // line (WIDTH_UNSET = the line with no width on file)
  if (step.brandOnly && choice.widthMm != null && list.some((p) => p.specs?.widthMm != null)) {
    // a width the part isn't sold in → no product (a problem), never another line silently
    list = choice.widthMm === WIDTH_UNSET ? list.filter((p) => p.specs?.widthMm == null) : list.filter((p) => p.specs?.widthMm === choice.widthMm);
    if (!list.length) return undefined;
  }
  // «any width»: a width added later (a supplier's 75 next to ours) never takes over by itself —
  // the lines without a width come first (and pricing asks for the width: problem "width")
  if (step.brandOnly && list.some((p) => p.specs?.widthMm == null) && list.some((p) => p.specs?.widthMm != null)) list = list.filter((p) => p.specs?.widthMm == null);
  return (
    list.find((p) => p.brand === choice.brand && priced(p)) ??
    list.find((p) => p.brand === choice.brand) ??
    list.find(priced) ??
    list[0]
  );
}

export type StepResult = {
  key: string;
  /** What is used — or why nothing can be priced. */
  used: { role: string; product: CatalogueProduct | null }[];
  included: boolean;
};

export type PricingOutcome = {
  result: EngineResult;
  price: PriceSummary;
  steps: StepResult[];
  /** Included roles with no usable product (shown as red lines). */
  /** Included roles with no usable product (shown as red lines), and labour that couldn't be priced as chosen ("labour"). */
  problems: { step: string; role: string; reason: "no_product" | "incomplete" | "no_price" | "labour" | "margin" | "gauge" | "width" | "thickness" | "no_rate"; product?: string }[];
  labourNote: string | null;
};

const MAIN_LABOUR: Record<ServiceKind, string[]> = {
  gypsum: ["labour_ceilings", "labour_partitions"],
  interior: ["labour_walls", "labour_ceilings"],
  exterior: ["labour_application", "labour_spray", "labour_sanding_putty"],
};

/**
 * Prices one service for one client, exactly as chosen. `commissionPercent` = the success
 * partner's reward on this quote (owner, Nov 2026): the price carries it (see priceProject).
 */
export function priceSelection(sel: Selection, q: Quantities, ctx: PricingContext, extra?: { commissionPercent?: number }): PricingOutcome {
  const c = ctx.catalogue;
  const defs = STEPS[sel.kind].filter((s) => !s.when || s.when(sel.options));
  const chosen: CatalogueProduct[] = [];
  const steps: StepResult[] = [];
  const problems: PricingOutcome["problems"] = [];
  const scope: Record<string, boolean> = {};
  const gaugeAsk: PricingOutcome["problems"] = [];

  for (const s of defs) {
    const choice = sel.steps[s.key] ?? { lineId: null, brand: null, coats: {}, on: true };
    const coatsTotal = s.coats ? s.coats.reduce((a, k) => a + (choice.coats[k.key] ?? 0), 0) : 1;
    const included = choice.on && coatsTotal > 0;
    const used: StepResult["used"] = [];
    for (const role of s.brandOnly ? s.roles : [s.roles[0]]) {
      const excluded = sel.excluded.includes(role);
      scope[role] = included && !excluded;
      if (!scope[role]) continue;
      const p = choose(c, role, s, choice) ?? null;
      // «any gauge» while this part comes in several: the client's gauge must be chosen (owner, Dec 2026)
      if (s.brandOnly && choice.gaugeMm == null && new Set(productsFor(c, role).flatMap((x) => (x.specs?.gaugeMm != null ? [x.specs.gaugeMm] : []))).size > 1)
        gaugeAsk.push({ step: s.key, role, reason: "gauge", product: p?.name });
      // «any width» while studs / tracks come in several widths: the client's width must be chosen
      if (s.brandOnly && choice.widthMm == null && severalWidths(c, role)) gaugeAsk.push({ step: s.key, role, reason: "width", product: p?.name });
      // «any thickness» while the chosen material (and brand) comes in several board thicknesses
      if (!s.brandOnly && choice.thicknessMm == null) {
        const mine = productsFor(c, role).filter((x) => !choice.lineId || x.lineId === choice.lineId);
        if (severalThicknesses(thicknessPool(mine, choice.brand))) gaugeAsk.push({ step: s.key, role, reason: "thickness", product: p?.name });
      }
      used.push({ role, product: p });
      if (p) chosen.push(p);
    }
    steps.push({ key: s.key, used, included });
  }

  // Steps hidden for these options (e.g. exterior putty with the profile method) are not priced.
  for (const s of STEPS[sel.kind]) if (!defs.includes(s)) for (const role of s.roles) if (!(role in scope)) scope[role] = false;

  // Products not covered by any step (e.g. hatches, crack material) keep the catalogue's choice.
  const coveredRoles = new Set(defs.flatMap((s) => s.roles));
  for (const p of c.products) if (p.role && !coveredRoles.has(p.role)) chosen.push(p);

  const cfg = buildEngineConfig({ products: chosen, rates: c.rates });
  const coat = (step: string, slot: string, fallback = 0) => sel.steps[step]?.coats?.[slot] ?? fallback;

  // Report every included part the engine can't price, with the reason.
  problems.push(...gaugeAsk);
  for (const s of steps) {
    for (const u of s.used) {
      const w = cfg.warnings.find((x) => (x.kind === "missing_data" || x.kind === "missing_price" || x.kind === "missing_product") && x.role === u.role);
      if (!u.product) problems.push({ step: s.key, role: u.role, reason: "no_product" });
      else if (w?.kind === "missing_data") problems.push({ step: s.key, role: u.role, reason: w.fields.includes("coverage") || w.fields.includes("pack") ? "incomplete" : "no_price", product: u.product.name });
      else if (w?.kind === "missing_price" || !priced(u.product)) problems.push({ step: s.key, role: u.role, reason: "no_price", product: u.product.name });
    }
  }

  let result: EngineResult;
  const o = sel.options;
  if (sel.kind === "interior") {
    const zones = [
      ...(q.wet > 0 ? [{ id: "wet", kind: "wet" as const, wallArea: q.wet, coats: coat("moisture", "wet", 2) }] : []),
      ...(q.decorative > 0 ? [{ id: "decorative", kind: "decorative" as const, wallArea: q.decorative }] : []),
    ];
    result = computeInterior(
      {
        wallArea: q.walls, ceilingArea: q.ceilings, zones, colours: Math.max(1, q.colours), ceilingColours: Math.max(1, q.ceilingColours),
        variant: o.variant, executeOnly: o.projectType === "labour", brand: chosen.find((p) => p.role === "wall_finish")?.brand ?? "", crackM: q.crackM, scope,
      },
      cfg.paintProducts,
      {
        ...cfg.interior,
        coats: {
          ...cfg.interior.coats,
          wallPutty: coat("putty", "walls"), ceilingPutty: coat("putty", "ceilings"),
          primer: coat("primer", "walls"), primerCeilings: coat("primer", "ceilings"),
          wallFinish: coat("wall_finish", "walls"), ceilingPaint: coat("ceiling_paint", "ceilings"),
          moisture: coat("moisture", "wet", 2), sealer: coat("sealer", "walls"),
        },
      },
    );
  } else if (sel.kind === "exterior") {
    const finishStep = `finish_${o.method}`;
    result = computeExterior(
      {
        area: q.facade, method: o.method, executeOnly: o.projectType === "labour", colours: Math.max(1, q.extColours), brand: chosen.find((p) => p.role === EXTERIOR_FINISH_ROLE[o.method])?.brand ?? "",
        scaffoldDays: q.scaffoldDays, scope: { ...scope, sealer: coat("sealer", "facades") > 0 },
      },
      cfg.paintProducts,
      { ...cfg.exterior, coats: { primer: coat("primer", "facades"), putty: coat("putty", "facades"), finish: coat(finishStep, "facades") } },
    );
  } else {
    result = computeGypsum(
      {
        ...(q.gypsumRooms?.length ? { rooms: q.gypsumRooms } : { quickAreas: { normal: q.ceilNormal, moisture: q.ceilMoisture, fire: q.ceilFire } }),
        partitions: q.partitions > 0 ? [{ id: "p", area: q.partitions, boardType: "normal", layersPerFace: 1, insulation: !!sel.steps.insulation?.on }] : [],
        troughM: q.troughM, shadowM: q.shadowM, hatches: q.hatches, scope, executeOnly: o.projectType === "labour",
        levels: { edgeM: q.levelEdgeM ?? 0, drop: q.levelDrop ?? 0 },
        corniceRuns: corniceRunsOf(q),
        frameM: q.frameM ?? 0,
        curtainM: q.curtainM ?? 0,
      },
      cfg.gypsum.catalogue,
      { ...cfg.gypsum.params, suspension: o.suspension, layers: Math.max(1, o.layers), hangingHeight: o.hangingHeight, cSpacing: o.omegaSpacing, omegaSpacing: o.omegaSpacing },
    );
  }

  // Gypsum parts are only a problem when this job actually needs them
  // (no vertical hangers with rod suspension, no studs without partitions…).
  if (sel.kind === "gypsum") {
    const needed = gypsumRolesUsed(result);
    for (let i = problems.length - 1; i >= 0; i--) if (!needed.has(problems[i].role)) problems.splice(i, 1);
  }

  // Labour only: the client supplies the materials — nothing to price or report for them.
  if (o.projectType === "labour") problems.length = 0;

  // We chose every product explicitly — brand "fallback" notes don't apply.
  result = { ...result, warnings: result.warnings.filter((w) => !w.startsWith("brand_fallback_")) };

  // Labour: our own team, an external contractor, or the template rates.
  const applied = applyLabour(sel, result, ctx, c.rates);
  const note = o.projectType === "supply" ? null : applied.note;
  // labour priced with template rates instead of what was chosen can't be issued (it would be a guess)
  if (note) problems.push({ step: "labour", role: "labour", reason: "labour" });
  // Supply only: no labour.
  const withLabour = o.projectType === "supply" ? { ...applied.result, lines: applied.result.lines.filter((l) => l.group !== "labour") } : { ...applied.result };

  // template extras: bought on the whole job area in their own packs (labour only: the client supplies)
  if (o.projectType !== "labour" && sel.extras?.length) withLabour.lines = [...withLabour.lines, ...extraLines(sel.extras, withLabour, c, problems)];
  // a feature whose labour rate was never set (levels, cornice, frames, curtain pockets — owner, Dec 2026) would be
  // priced free: the quote can't be issued until the rate is on «المعدلات»
  for (const l of withLabour.lines) {
    const key = FEATURE_RATE[l.key];
    if (key && l.group === "labour" && l.qty > 0 && !(l.unitPrice > 0)) problems.push({ step: "labour_rates", role: key, reason: "no_rate" });
  }

  const marginPercent = Math.min(95, sel.marginPercent ?? cfg.commercial.targetMarginPercent);
  const commissionPercent = extra?.commissionPercent ?? 0;
  // margin + the partner's reward take this share of the price: at 90 % the cost would be a tenth of
  // the price (×10) — refuse to issue instead of inflating the price silently
  if (marginPercent + commissionPercent >= MAX_MARGIN_AND_REWARD) problems.push({ step: "commercial", role: "margin", reason: "margin" });
  const price = priceProject([withLabour], {
    contingencyPercent: sel.contingencyPercent ?? cfg.commercial.contingencyPercent,
    marginPercent,
    roundingStep: cfg.commercial.roundingStep,
    method: "unit",
    vatPercent: ctx.vatPercent,
    commissionPercent,
  });
  return { result: withLabour, price, steps, problems, labourNote: note };
}

/** The template's extra materials as material lines (shared between the work types by area). */
function extraLines(extras: TemplateExtra[], r: EngineResult, c: CatalogueData, problems: PricingOutcome["problems"]): Line[] {
  const areas = Object.entries(r.areas).filter(([, a]) => a > 0);
  const total = areas.reduce((s, [, a]) => s + a, 0);
  if (total <= 0) return [];
  const workType = [...areas].sort((a, b) => b[1] - a[1])[0][0];
  const allocation = areas.length > 1 ? Object.fromEntries(areas.map(([k, a]) => [k, a / total])) : undefined;
  const out: Line[] = [];
  extras.forEach((x, i) => {
    const p = c.products.find((k) => k.id === x.productId);
    if (!p) return void problems.push({ step: "extras", role: `extra_${i}`, reason: "no_product" });
    const packs = p.packs.flatMap((k) => (k.price != null && k.size > 0 ? [{ size: k.size, price: k.price }] : []));
    if (!packs.length) return void problems.push({ step: "extras", role: `extra_${i}`, reason: "no_price", product: p.name });
    const need = total * x.perM2;
    // containers (bars, boards, boxes…): whole containers of the cheapest pack, bought as units
    if (isContainerUnit(p.unit)) {
      const cheapest = [...packs].sort((a, b) => a.price - b.price)[0];
      const count = Math.ceil(need - 1e-9);
      out.push({
        key: `extra_${p.id}`, group: "material",
        label: p.brand && p.brand !== GENERIC_DEFAULT_BRAND ? `${p.name} — ${p.brand}` : p.name,
        productId: p.id, need: Math.round(need * 1000) / 1000, needUnit: p.unit,
        purchase: { kind: "units", count }, qty: count, unit: p.unit, unitPrice: cheapest.price, cost: count * cheapest.price,
        formula: "area × quantity per m² → cheapest packs", inputs: { area: Math.round(total * 100) / 100, perM2: x.perM2 },
        workType, allocation,
      });
      return;
    }
    const best = optimisePacks(need, packs);
    out.push({
      key: `extra_${p.id}`, group: "material",
      label: p.brand && p.brand !== GENERIC_DEFAULT_BRAND ? `${p.name} — ${p.brand}` : p.name,
      productId: p.id, need: Math.round(need * 1000) / 1000, needUnit: p.unit,
      purchase: { kind: "packs", packs: best.packs, volume: best.volume, leftover: best.leftover },
      qty: best.packs.reduce((s, k) => s + k.count, 0), unit: "pack", unitPrice: best.packs.length === 1 ? best.packs[0].price : 0, cost: best.cost,
      formula: "area × quantity per m² → cheapest packs", inputs: { area: Math.round(total * 100) / 100, perM2: x.perM2 },
      workType, allocation,
    });
  });
  return out;
}

/**
 * Products bought by the container (bars, boards, boxes, rolls, bags, packs): their pack "size" is a
 * length / area / count inside, so a template extra counts them in containers per m² — never divided
 * by the size again. Other products (L, kg, m², pieces) are counted in their own unit.
 */
const CONTAINER_UNITS = new Set(["bar", "sheet", "box", "roll", "bag", "pack"]);
export const isContainerUnit = (unit: string) => CONTAINER_UNITS.has(unit);

/**
 * Quantity per m² of a material bought for a project (its purchase lines), in containers for a
 * container product, else in the product's own unit — null when it can't be told (a pack of a
 * product sold in several sizes, another unit).
 */
export function extraPerM2(p: { quantity: number; unit: string; packs: number[]; productUnit: string; area: number }): number | null {
  const units = extraUnits(p);
  if (units == null || !(p.area > 0)) return null;
  return Math.round((units / p.area) * 10000) / 10000;
}

/** A purchase line's quantity in the extra's unit (containers, or the product's own unit). */
export function extraUnits(p: { quantity: number; unit: string; packs: number[]; productUnit: string }): number | null {
  if (!(p.quantity > 0)) return null;
  const u = unitKey(p.unit);
  const own = unitKey(p.productUnit);
  const single = p.packs.length === 1 && p.packs[0] > 0 ? p.packs[0] : null;
  const containerish = ["pack", "box", "roll", "bag", "bar", "sheet"].includes(u);
  if (isContainerUnit(p.productUnit)) {
    // the container itself (also «حبة» for one bar / one board)
    if (u === own || containerish || (u === "pcs" && (own === "bar" || own === "sheet"))) return p.quantity;
    // what is inside it: loose screws (box of 1000), metres of tape (roll of 90 m), m² of boards
    const inside: Record<string, string> = { box: "pcs", bag: "kg", bar: "m", roll: "m", sheet: "m2" };
    return single && inside[own] === u ? p.quantity / single : null;
  }
  if (u === own) return p.quantity;
  if (containerish && single) return p.quantity * single;
  return null;
}

/** The roles a service's steps price: such a product is chosen in its step, never added as an extra. */
export function stepRoles(kind: ServiceKind): Set<string> {
  return new Set(STEPS[kind].flatMap((s) => s.roles));
}

function applyLabour(sel: Selection, r: EngineResult, ctx: PricingContext, rates: Record<string, number>): { result: EngineResult; note: string | null } {
  if (sel.labour.source === "rates") return { result: r, note: null };
  const main = new Set(MAIN_LABOUR[sel.kind]);
  const areas = Object.entries(r.areas).filter(([, a]) => a > 0);
  const total = areas.reduce((s, [, a]) => s + a, 0);
  if (total <= 0) return { result: r, note: null };
  const keep = r.lines.filter((l) => !(l.group === "labour" && main.has(l.key)));
  const add: Line[] = [];

  if (sel.labour.source === "external") {
    const ext = ctx.external.find((e) => e.id === (sel.labour as { externalId: string | null }).externalId);
    if (!ext) return { result: r, note: "external_missing" };
    for (const [wt, a] of areas) {
      const cost = ext.basis === "external_per_unit" ? a * ext.rate : (ext.rate * a) / total;
      add.push({
        key: `labour_ext_${wt}`, group: "labour", label: `مصنعية — ${ext.name}`, need: a, needUnit: "m2",
        purchase: { kind: "units", count: a }, qty: ext.basis === "external_per_unit" ? a : 1, unit: ext.basis === "external_per_unit" ? "m2" : "lump",
        unitPrice: ext.basis === "external_per_unit" ? ext.rate : (ext.rate * a) / total, cost,
        formula: ext.basis === "external_per_unit" ? "area × contractor rate per m²" : "contractor lump sum split by area",
        inputs: { area: a, rate: ext.rate }, workType: wt,
      });
    }
    return { result: { ...r, lines: [...keep, ...add] }, note: null };
  }

  // In-house: days = area ÷ team productivity; cost = days × the crew's fully loaded daily cost.
  const crew = ctx.crew.filter((m) => (sel.labour as { crew: string[] }).crew.includes(m.id));
  if (!crew.length) return { result: r, note: "crew_empty" };
  if (crew.some((m) => m.perDay == null)) return { result: r, note: "crew_no_cost" };
  const daily = crew.reduce((s, m) => s + (m.perDay ?? 0), 0);
  const productivity = rates[`${sel.kind}.productivity`] ?? (sel.kind === "gypsum" ? 40 : sel.kind === "interior" ? 120 : 100);
  const days = total / productivity;
  for (const [wt, a] of areas) {
    const share = a / total;
    add.push({
      key: `labour_team_${wt}`, group: "labour", label: `مصنعية فريقنا (${crew.length} × ${Math.round(days * 10) / 10} يوم)`, need: days * share, needUnit: "day",
      purchase: { kind: "units", count: days * share }, qty: Math.round(days * share * 100) / 100, unit: "day", unitPrice: daily, cost: days * share * daily,
      formula: "area ÷ team productivity (m²/day) × crew daily cost", inputs: { area: a, productivity, crew: crew.length, dailyCost: Math.round(daily * 100) / 100 }, workType: wt,
    });
  }
  return { result: { ...r, lines: [...keep, ...add] }, note: null };
}

/**
 * Quantities as frozen with a saved gypsum version: the framing the technician builds and each
 * room's direction as priced, so re-pricing the version (issue) lays exactly the same metal.
 */
export function freezeFraming(q: Quantities, outcome: PricingOutcome): Quantities {
  const framing = (outcome.result as EngineResult & { framing?: GypsumFraming }).framing;
  if (!framing || !q.gypsumRooms?.length) return q;
  const dir = new Map(framing.rooms.map((r) => [r.id, r.cAlong]));
  return { ...q, framing, gypsumRooms: q.gypsumRooms.map((r) => ({ ...r, cAlong: dir.get(r.id) ?? r.cAlong })) };
}

/** Service codes → pricing kinds (the three priced services). */
export const SERVICE_KIND_OF: Record<string, ServiceKind> = { gypsum: "gypsum", "interior-paint": "interior", "exterior-paint": "exterior" };

export type TemplateMaterial = {
  key: string;
  /** the product line's name (null for a brand-only step: metal, fixings) */
  product: string | null;
  brand: string | null;
  coats: Record<string, number>;
  /** part of the price (a toggle switched off, or every coat at 0, = not used) */
  on: boolean;
  /** a material added from a purchase: its quantity per m² in its own unit */
  extra?: { perM2: number; unit: string };
};

/**
 * The materials a service is priced with: each step of its pricing template (the saved one, else
 * the defaults the pricing screen starts from) — the service page shows them (owner, Dec 2026).
 */
export function templateMaterials(kind: ServiceKind, c: CatalogueData, template?: Partial<Selection> | null): TemplateMaterial[] {
  const sel = defaultSelection(kind, c, template);
  return STEPS[kind]
    .filter((s) => !s.when || s.when(sel.options))
    .map((s) => {
      const ch = sel.steps[s.key];
      const coats = ch?.coats ?? {};
      const coated = !s.coats?.length || Object.values(coats).some((n) => n > 0);
      return {
        key: s.key,
        product: s.brandOnly ? null : (stepLines(c, s).find((l) => l.lineId === ch?.lineId)?.name ?? null),
        brand: ch?.brand ?? null,
        coats,
        on: !!ch?.on && coated && (s.brandOnly || !!ch?.lineId),
      };
    })
    .concat(
      (sel.extras ?? []).map((x, i) => {
        const p = c.products.find((k) => k.id === x.productId);
        return { key: `extra_${i}`, product: p?.name ?? null, brand: p?.brand ?? null, coats: {}, on: !!p, extra: { perM2: x.perM2, unit: p?.unit ?? "" } };
      }),
    );
}
