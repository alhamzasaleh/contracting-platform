import { describe, expect, it } from "vitest";
import ar from "../../messages/ar.json";

/**
 * An Arabic amount already ends with a dot («2,012.50 ر.س.»): a sentence that puts its own full
 * stop right after an amount reads «ر.س..» (Sara, Dec 2026 — the client page's payment line).
 * Money placeholders are never followed by «.» in the Arabic texts.
 */
const MONEY = /\{(amount|total|value|price|sub|money|left|paid|earned|due)\}\./;

function* walk(o: Record<string, unknown>, p = ""): Generator<[string, string]> {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === "object") yield* walk(v as Record<string, unknown>, `${p}${k}.`);
    else if (typeof v === "string") yield [`${p}${k}`, v];
  }
}

describe("no full stop right after an amount (Arabic)", () => {
  it("every Arabic text", () => {
    const bad = [...walk(ar as Record<string, unknown>)].filter(([, v]) => MONEY.test(v)).map(([k]) => k);
    expect(bad).toEqual([]);
  });
});
