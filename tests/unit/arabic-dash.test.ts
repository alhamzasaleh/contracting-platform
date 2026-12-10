import { describe, expect, it } from "vitest";
import ar from "../../messages/ar.json";

/**
 * Owner, Dec 2026 (review «no machine fingerprints»): Arabic texts never use the long dash «—» as a separator —
 * a comma, a colon or «·» instead. Only an empty value («—» alone) and the select placeholder keep it.
 */
const ALLOWED = new Set(["catalogue.sqNoPack", "engine.noSpec"]);
const flat = (o: Record<string, unknown>, at = ""): [string, string][] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[at + k, v] as [string, string]] : flat(v as Record<string, unknown>, `${at}${k}.`)));

describe("Arabic texts", () => {
  it("carry no long dash", () => {
    expect(flat(ar).filter(([k, v]) => v.includes("—") && !ALLOWED.has(k)).map(([k]) => k)).toEqual([]);
  });
  it("never leave a full stop before a comma", () => {
    expect(flat(ar).filter(([, v]) => v.includes(".،")).map(([k]) => k)).toEqual([]);
  });
});
