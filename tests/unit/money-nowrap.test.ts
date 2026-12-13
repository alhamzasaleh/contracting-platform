import { describe, expect, it } from "vitest";
import { createFormatter, glueAmounts } from "@/lib/format";
import { MONEY_TEXT } from "./helpers/money-text";

/**
 * An amount never breaks across lines (owner, Dec 2026: on his phone with a large font «ر.س.» split after «ر.»,
 * and «+» stayed at the end of a line without its amount): every amount the formatter gives has no break
 * opportunity — spaces are no-break, a dot outside the figure and a sign are glued with a word joiner.
 */
const BREAKABLE = /[   ​ ]|[^⁠\d]\.|\.[^⁠\d]|[+\-−](?!⁠)/;

describe("amounts are one unbreakable piece", () => {
  for (const [locale, numerals] of [["ar", "latn"], ["ar", "arab"], ["en", "latn"]] as const) {
    const fmt = createFormatter(locale, numerals);
    it(`${locale} / ${numerals}`, () => {
      for (const n of [28470, 21840.5, -190, 0, 1234567.89]) {
        expect(fmt.money(n), `money ${n}`).not.toMatch(BREAKABLE);
        expect(fmt.signedMoney(n), `signed ${n}`).not.toMatch(BREAKABLE);
        expect(fmt.compactMoney(n), `compact ${n}`).not.toMatch(BREAKABLE);
      }
    });
  }
  it("still reads the same once the invisible glue is taken out", () => {
    const fmt = createFormatter("ar", "latn");
    expect(fmt.money(28470).replace(/[⁠‎‏]/g, "").replace(/ /g, " ")).toMatch(/^28,470\.00 ر\.س\.$/);
  });
  it("an amount inside free text (the assistant's answer) is glued, the rest of the text is not", () => {
    const out = glueAmounts("الربح 14,900 ر.س لأن مشروع المجلس، والباقي SAR 2,500");
    expect(out).toContain("14,900\u00a0ر\u2060.\u2060س");
    expect(out).toContain("SAR\u00a02,500");
    expect(out).toContain("لأن مشروع المجلس");
    expect(out.replace(/[\u2060]/g, "").replace(/\u00a0/g, " ")).toBe("الربح 14,900 ر.س لأن مشروع المجلس، والباقي SAR 2,500");
  });
  it("the tests' «no amount here» pattern still finds every amount the formatter writes", () => {
    for (const [locale, numerals] of [["ar", "latn"], ["ar", "arab"], ["en", "latn"]] as const) {
      const fmt = createFormatter(locale, numerals);
      for (const s of [fmt.money(2500), fmt.money(-190), fmt.signedMoney(450), fmt.compactMoney(12000)]) expect(s, `${locale}/${numerals}`).toMatch(MONEY_TEXT);
    }
  });
  it("a document number in free text doesn't break at its dashes; a headline amount has no halalas", () => {
    expect(glueAmounts("مشروع C-2026-004 متأخر")).toContain("C-\u20602026-\u2060004");
    const fmt = createFormatter("ar", "latn");
    expect(fmt.wholeMoney(12000.4).replace(/[\u2060\u200f]/g, "").replace(/\u00a0/g, " ")).toBe("12,000 ر.س.");
    expect(fmt.wholeMoney(12000)).not.toMatch(BREAKABLE);
  });
});
