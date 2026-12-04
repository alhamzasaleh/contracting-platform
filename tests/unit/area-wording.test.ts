import { describe, expect, it } from "vitest";
import ar from "../../messages/ar.json";

/**
 * Owner, Dec 2026: «منطقة» instead of «غرفة» — more professional (a corridor, a recess or an open hall
 * is a measured space, not a room). Every UI text says «منطقة / مناطق»; a room's own name (غرفة نوم…)
 * is the client's and stays as typed.
 */
function strings(o: unknown, path = ""): [string, string][] {
  if (typeof o === "string") return [[path, o]];
  if (o && typeof o === "object") return Object.entries(o).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
  return [];
}

describe("area wording", () => {
  it("no Arabic text calls a measured space «غرفة»", () => {
    const found = strings(ar).filter(([, v]) => /غرف/.test(v)).map(([p]) => p);
    expect(found).toEqual([]);
  });

});

describe("area counts read as Arabic", async () => {
  const { IntlMessageFormat } = await import("intl-messageformat");
  const fmt = (key: keyof typeof ar.survey, v: Record<string, number>) => new IntlMessageFormat(ar.survey[key] as string, "ar-SA-u-nu-latn").format(v);
  it("one / two / few / many", () => {
    expect(fmt("planSummarySure", { n: 1 })).toBe("منطقة وحدة — كلها واضحة");
    expect(fmt("planSummary", { n: 2, m: 1 })).toBe("منطقتين — 1 تحتاج نظرة منك");
    expect(fmt("planSummary", { n: 10, m: 5 })).toBe("10 مناطق — 5 تحتاج نظرة منك");
    expect(fmt("planSummary", { n: 41, m: 18 })).toBe("41 منطقة — 18 تحتاج نظرة منك");
    expect(fmt("aiAdd", { n: 2 })).toBe("إضافة منطقتين");
    expect(fmt("bulkApply", { n: 5 })).toBe("طبّق على 5 مناطق");
  });
});
