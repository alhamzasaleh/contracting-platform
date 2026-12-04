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
