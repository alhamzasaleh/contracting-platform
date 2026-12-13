import { describe, expect, it } from "vitest";
import { itemUpdate, orderItemsServices, otherIssuer, planItemsRead, serviceItemsVerdict, tickable } from "@/lib/items/catalogue-read";
import type { CatalogueItem, ReadItem } from "@/lib/items/read";

const line = (p: Partial<ReadItem>): ReadItem => ({ itemId: null, name: "كاميرا", model: null, brand: null, unit: "pcs", qty: 1, cost: 100, unclear: false, ...p });
const saved: CatalogueItem[] = [
  { id: "cam", name: "كاميرا داخلية 4MP", model: "DS-2CD2143G2", brand: "Hikvision", unit: "pcs", cost: 200, active: true },
  { id: "nvr", name: "جهاز تسجيل 8 قنوات", model: null, brand: null, unit: "pcs", cost: 650, active: true },
  { id: "old", name: "هارديسك 2TB", model: "WD20PURZ", brand: null, unit: "pcs", cost: 300, active: false },
  { id: "cab", name: "كيبل شبكة", model: null, brand: null, unit: "m", cost: 3, active: true },
];

describe("planItemsRead", () => {
  it("matches by model, then by name; updates only a changed cost", () => {
    const p = planItemsRead(
      [line({ name: "Camera 4MP dome", model: "ds-2cd2143g2", cost: 220 }), line({ name: "جهاز تسجيل 8 قنوات", cost: 650 }), line({ name: "راوتر", cost: 400 })],
      saved,
    );
    expect(p.map((x) => [x.item?.id ?? null, x.action, x.auto])).toEqual([
      ["cam", "update", true],
      ["nvr", "same", false],
      [null, "new", true],
    ]);
    expect(p[0].changePercent).toBe(10);
  });

  it("a paused item is still found (its cost updates, never doubled)", () => {
    const [p] = planItemsRead([line({ name: "Hard disk", model: "WD20PURZ", cost: 320 })], saved);
    expect(p.item?.id).toBe("old");
    expect(p.action).toBe("update");
  });

  it("flags: no cost, lump ≠ 1, unit differs, unclear, the same item twice — never ticked", () => {
    const p = planItemsRead(
      [
        line({ name: "راوتر", cost: 0 }),
        line({ name: "تركيب", unit: "lump", qty: 3, cost: 500 }),
        line({ name: "كيبل شبكة", unit: "pcs", cost: 250 }),
        line({ name: "سويتش", unclear: true, cost: 300 }),
        line({ name: "Cam A", model: "DS-2CD2143G2", cost: 210 }),
        line({ name: "Cam B", model: "DS-2CD2143G2", cost: 230 }),
      ],
      saved,
    );
    expect(p.map((x) => x.flags)).toEqual([["noCost"], ["lumpQty"], ["unitDiffers"], ["unclear"], ["twice"], ["twice"]]);
    expect(p.every((x) => !x.auto)).toBe(true);
  });

  it("two saved items with that name → a new line flagged ambiguous", () => {
    const dup = [...saved, { ...saved[1], id: "nvr2" }];
    const [p] = planItemsRead([line({ name: "جهاز تسجيل 8 قنوات", cost: 700 })], dup);
    expect(p.item).toBeNull();
    expect(p.flags).toContain("ambiguous");
    expect(tickable(p, 700)).toBe(false);
  });

  it("an unclear line may still be ticked by hand; a flagged one may not", () => {
    const [u, z, s] = planItemsRead([line({ name: "سويتش", unclear: true }), line({ name: "x1", cost: 0 }), line({ name: "جهاز تسجيل 8 قنوات", cost: 650 })], saved);
    expect(tickable(u, 300)).toBe(true);
    expect(tickable(z, 0)).toBe(false);
    expect(tickable(z, 50)).toBe(true);
    expect(tickable(s, 650)).toBe(false);
  });
});

describe("itemUpdate", () => {
  it("cost always; model / brand only where empty; never the name", () => {
    expect(itemUpdate(saved[1], { model: "DS-7608", brand: "Hikvision", cost: 700 })).toEqual({ cost: 700, sub_vat: false, model: "DS-7608", brand: "Hikvision" });
    expect(itemUpdate(saved[0], { model: "OTHER", brand: "Dahua", cost: 1 })).toEqual({ cost: 1, sub_vat: false });
  });
});

describe("supplier quote holding service items", () => {
  it("verdict", () => {
    expect(serviceItemsVerdict([false, false])).toBe("none");
    expect(serviceItemsVerdict([true, false, false])).toBe("mixed");
    expect(serviceItemsVerdict([true, false])).toBe("mixed");
    // a few material lines keep the review: «items» only when every line is one
    expect(serviceItemsVerdict([true, true, false])).toBe("mixed");
    expect(serviceItemsVerdict([true, true])).toBe("items");
    expect(serviceItemsVerdict([])).toBe("none");
  });

  it("active services first, the issuer's own first among them", () => {
    const out = orderItemsServices(
      [
        { code: "a", name: "إنتركم", active: true, subcontractor: null },
        { code: "b", name: "كاميرات", active: true, subcontractor: "مؤسسة الأمان للأنظمة" },
        { code: "c", name: "ستلايت", active: false, subcontractor: "مؤسسة الأمان للأنظمة" },
      ],
      "مؤسسة الأمان للأنظمة",
    );
    expect(out.map((s) => s.code)).toEqual(["b", "a", "c"]);
  });

  it("issuer mismatch is said only when both names are known", () => {
    expect(otherIssuer("شركة النور", "مؤسسة الأمان")).toBe(true);
    expect(otherIssuer("مؤسسة الأمان للأنظمة", "مؤسسة الأمان")).toBe(false);
    expect(otherIssuer(null, "مؤسسة الأمان")).toBe(false);
  });
});

describe("withoutServiceItems", () => {
  it("drops service lines and renumbers their unclear marks", async () => {
    const { withoutServiceItems } = await import("@/lib/catalogue/supplier-quote");
    const l = (description: string, service_item: boolean) => ({ description, unit: null, price: 10, service_item });
    const d = withoutServiceItems({
      supplier_name: null, supplier_vat: null, quote_date: null, valid_until: null, prices_include_vat: null,
      lines: [l("Camera", true), l("Gypsum board", false), l("NVR", true), l("Screws", false)],
      unclear_fields: ["lines[0].price", "lines[3].price", "valid_until"],
    });
    expect(d.lines.map((x) => x.description)).toEqual(["Gypsum board", "Screws"]);
    expect(d.unclear_fields).toEqual(["lines[1].price", "valid_until"]);
  });
});

describe("another maker's item of the same name (review)", () => {
  const hik: CatalogueItem = { id: "A", name: "كاميرا 4MP", model: "DS-2CD1043", brand: "Hikvision", unit: "pcs", cost: 200, active: true };
  it("a line with another model is a new item, never the saved one by name", () => {
    const [p] = planItemsRead([line({ name: "كاميرا 4MP", model: "IPC-HFW1430", cost: 150 })], [hik]);
    expect(p.item).toBeNull();
    expect(p.action).toBe("new");
  });
  it("saving again after the first of two such lines was saved adds the second", () => {
    const lines = [line({ name: "كاميرا 4MP", model: "DS-2CD1043", cost: 200 }), line({ name: "كاميرا 4MP", model: "IPC-HFW1430", cost: 150 })];
    const p = planItemsRead(lines, [hik]);
    expect(p.map((x) => [x.item?.id ?? null, x.action, x.flags])).toEqual([["A", "same", []], [null, "new", []]]);
  });
  it("a line without a model still matches by name", () => {
    expect(planItemsRead([line({ name: "كاميرا 4MP", cost: 210 })], [hik])[0].item?.id).toBe("A");
  });
  it("the quote editor's matching follows the same rule", async () => {
    const { matchItems } = await import("@/lib/items/read");
    expect(matchItems([{ name: "كاميرا 4MP", model: "IPC-HFW1430" }], [hik])).toEqual([null]);
  });
});

describe("Munira's cases", () => {
  it("a building material in a devices quote is never ticked by itself", () => {
    const [p] = planItemsRead([line({ name: "لوح جبس 12.5", cost: 22, material: true })], saved);
    expect(p.flags).toEqual(["material"]);
    expect(p.auto).toBe(false);
    expect(tickable(p, 22)).toBe(true);
  });
  it("matched by name with another maker: said, never ticked by itself", () => {
    const [p] = planItemsRead([line({ name: "كاميرا داخلية 4MP", brand: "Dahua", cost: 150 })], saved);
    expect(p.item?.id).toBe("cam");
    expect(p.flags).toEqual(["brandDiffers"]);
    expect(p.auto).toBe(false);
    // the same maker written otherwise is no difference
    expect(planItemsRead([line({ name: "كاميرا داخلية 4MP", brand: "HIKVISION Digital", cost: 150 })], saved)[0].flags).toEqual([]);
  });
});

describe("his VAT kept per item (merged with the per-line VAT model, Dec 2026)", () => {
  it("costs before VAT and every line marked «he adds VAT» when the document adds it", async () => {
    const { cleanItemsQuote } = await import("@/lib/items/read");
    const w = { is_quote: true, supplier_name: "", quote_date: "", prices_include_vat: "no" as const, subtotal: 100, vat_amount: 15, total: 115,
      lines: [{ name: "كاميرا", model: "", brand: "", unit: "pcs" as const, qty: 1, unit_price: 100, amount: 100, unclear: false, material: false }] };
    expect(cleanItemsQuote(w, 15)).toMatchObject({ chargesVat: true, lines: [{ cost: 100, subVat: true }] });
    expect(cleanItemsQuote({ ...w, vat_amount: -1, total: 100 }, 15)).toMatchObject({ chargesVat: false, lines: [{ cost: 100, subVat: false }] });
  });
  it("the same cost with «he adds VAT» changed is an update that writes it", () => {
    const [p] = planItemsRead([line({ name: "كاميرا داخلية 4MP", cost: saved[0].cost, subVat: true })], saved.map((i) => ({ ...i, subVat: false })));
    expect(p.action).toBe("update");
    expect(itemUpdate(p.item!, p.line)).toMatchObject({ cost: saved[0].cost, sub_vat: true });
    const [q] = planItemsRead([line({ name: "كاميرا داخلية 4MP", cost: saved[0].cost, subVat: true })], saved.map((i) => ({ ...i, subVat: true })));
    expect(q.action).toBe("same");
  });
});
