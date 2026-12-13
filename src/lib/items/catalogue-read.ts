/**
 * A subcontractor's quote read into a service's saved items (owner, Dec 2026: «ارفع عرض المقاول
 * مرة وحدة وتنضاف البنود»). Pure: which saved item each read line is (paused items count, so
 * nothing is doubled), what changes (the cost only; model / brand only where empty), and which
 * lines may be ticked by themselves. Also how a supplier quote tells it holds service items.
 */
import type { ItemLine, ItemUnit } from "@/lib/items";
import { itemKey, type CatalogueItem, type ReadItem } from "@/lib/items/read";

export type ItemsReadFlag =
  /** a lump sum read with a quantity other than 1 */
  | "lumpQty"
  /** no price read (or 0) — a 0 cost can't be priced to a client */
  | "noCost"
  /** a value of the line was hard to read */
  | "unclear"
  /** the same item twice in the document */
  | "twice"
  /** two saved items have that model / name */
  | "ambiguous"
  /** the saved item is counted in another unit */
  | "unitDiffers"
  /** matched by name, but the line names another maker than the saved item's */
  | "brandDiffers"
  /** a building material (gypsum, paint…), not a device of this service */
  | "material";

export type PlannedItem = {
  line: ReadItem;
  /** the saved item it updates (null = a new item) */
  item: CatalogueItem | null;
  /** new | cost changes | the same cost (nothing to do) */
  action: "new" | "update" | "same";
  flags: ItemsReadFlag[];
  /** ticked by itself: clear, no flag, something to do */
  auto: boolean;
  /** cost change in % of the saved one (update only) */
  changePercent: number | null;
};

const MODEL_MIN = 3;

function candidates(l: { name: string; model: string | null }, items: CatalogueItem[]): CatalogueItem[] {
  const m = itemKey(l.model);
  if (m.length >= MODEL_MIN) {
    const byModel = items.filter((i) => itemKey(i.model) === m);
    if (byModel.length) return byModel;
  }
  // by name only an item without another model: a Dahua line is never the saved Hikvision item of that name
  const n = itemKey(l.name);
  return n ? items.filter((i) => itemKey(i.name) === n && !(m.length >= MODEL_MIN && itemKey(i.model).length >= MODEL_MIN)) : [];
}

/** one key per read line: its model when it has one, else its name */
function lineKey(l: { name: string; model: string | null }): string {
  const m = itemKey(l.model);
  return m.length >= MODEL_MIN ? `m:${m}` : `n:${itemKey(l.name)}`;
}

/** Each read line → the saved item it is (paused ones included), what would change and whether it is ticked. */
export function planItemsRead(lines: ReadItem[], items: CatalogueItem[]): PlannedItem[] {
  const count = new Map<string, number>();
  const target = lines.map((l) => candidates(l, items));
  lines.forEach((line, i) => {
    const k = twinKey({ item: target[i].length === 1 ? target[i][0] : null, line });
    count.set(k, (count.get(k) ?? 0) + 1);
  });
  return lines.map((line, i) => {
    const c = target[i];
    const item = c.length === 1 ? c[0] : null;
    const flags: ItemsReadFlag[] = [];
    if (line.unclear) flags.push("unclear");
    if (!(line.cost > 0)) flags.push("noCost");
    if (line.unit === "lump" && line.qty !== 1) flags.push("lumpQty");
    if (c.length > 1) flags.push("ambiguous");
    if ((count.get(twinKey({ item, line })) ?? 0) > 1) flags.push("twice");
    if (item && item.unit !== line.unit) flags.push("unitDiffers");
    if (item && itemKey(line.brand) && itemKey(item.brand) && !sameMaker(line.brand, item.brand)) flags.push("brandDiffers");
    if (line.material) flags.push("material");
    const action: PlannedItem["action"] = !item ? "new" : Math.abs(item.cost - line.cost) < 0.005 && !!item.subVat === !!line.subVat ? "same" : "update";
    const changePercent = item && action === "update" && item.cost > 0 ? Math.round(((line.cost - item.cost) / item.cost) * 1000) / 10 : null;
    return { line, item, action, flags, auto: flags.length === 0 && action !== "same", changePercent };
  });
}

/** the same maker, however it is written (Hikvision / HIKVISION / Hikvision Digital) */
function sameMaker(a: string | null, b: string | null): boolean {
  const x = itemKey(a);
  const y = itemKey(b);
  return x === y || x.includes(y) || y.includes(x);
}

/** what saving a ticked line writes: the cost always; model / brand only where the saved item has none; the name stays the owner's */
export function itemUpdate(item: CatalogueItem, line: { model: string | null; brand: string | null; cost: number }): { cost: number; model?: string; brand?: string } {
  const out: { cost: number; model?: string; brand?: string } = { cost: line.cost };
  if (!item.model && line.model) out.model = line.model;
  if (!item.brand && line.brand) out.brand = line.brand;
  return out;
}

/** a line the review may tick: a price above 0, a lump sum of one, not two saved items, its own unit */
export function tickable(p: Pick<PlannedItem, "flags" | "action">, cost: number): boolean {
  if (p.action === "same" || !(cost > 0)) return false;
  return !p.flags.some((f) => f === "lumpQty" || f === "ambiguous" || f === "unitDiffers");
}

/**
 * A supplier quote's lines that are service items (cameras, recorders, network, installation)
 * rather than building materials: «items» when all are, «mixed» when some are.
 */
export function serviceItemsVerdict(flags: boolean[]): "none" | "mixed" | "items" {
  const n = flags.filter(Boolean).length;
  if (n === 0) return "none";
  // «items» only when every line is one: a few material lines are still reviewed here
  return n === flags.length ? "items" : "mixed";
}

export type ItemsServiceChoice = { code: string; name: string; active: boolean; subcontractor: string | null };

/** services priced by items to offer: active first, the one whose subcontractor issued the document first among them */
export function orderItemsServices(services: ItemsServiceChoice[], issuer: string | null): ItemsServiceChoice[] {
  const k = itemKey(issuer);
  const own = (s: ItemsServiceChoice) => (k.length >= 3 && s.subcontractor ? itemKey(s.subcontractor) === k || itemKey(s.subcontractor).includes(k) || k.includes(itemKey(s.subcontractor)) : false);
  return [...services].sort((a, b) => Number(b.active) - Number(a.active) || Number(own(b)) - Number(own(a)) || a.name.localeCompare(b.name, "ar"));
}

/** the document's issuer differs from the service's subcontractor (said, never blocking) */
export function otherIssuer(issuer: string | null, subcontractor: string | null): boolean {
  const a = itemKey(issuer);
  const b = itemKey(subcontractor);
  if (a.length < 3 || b.length < 3) return false;
  return !(a === b || a.includes(b) || b.includes(a));
}

export type ItemsSaveLine = { itemId: string | null; name: string; model: string | null; brand: string | null; unit: ItemUnit; cost: number };

/** lines that are the same item share this key (only one of them may be saved) */
export function twinKey(p: Pick<PlannedItem, "item" | "line">, name?: string): string {
  return p.item ? `id:${p.item.id}` : lineKey(name == null ? p.line : { ...p.line, name });
}

/**
 * The quote's typed / read lines that join the service's items («احفظ البنود»): the same rule as the
 * service page's reader — a line that is a saved item (by model, else by name; paused ones count) or
 * matches two is never added; once each; with whether the subcontractor adds VAT on it.
 */
export function newCatalogueItems(lines: ItemLine[], saved: CatalogueItem[]) {
  const plan = planItemsRead(lines.map((l) => ({ ...l, unclear: false })), saved);
  const seen = new Set<string>();
  const out: { name: string; model: string | null; brand: string | null; unit: ItemUnit; cost: number; sub_vat: boolean }[] = [];
  lines.forEach((l, i) => {
    if (l.itemId || plan[i].item != null || plan[i].flags.includes("ambiguous")) return;
    const k = `${itemKey(l.model)}|${itemKey(l.name)}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ name: l.name, model: l.model, brand: l.brand, unit: l.unit, cost: l.cost, sub_vat: !!l.subVat });
  });
  return out;
}
