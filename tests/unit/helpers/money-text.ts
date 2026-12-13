/**
 * Any amount on a page, as the formatter writes it: «ر.س.» carries invisible word joiners (U+2060) around its dots
 * so it never breaks across lines (owner, Dec 2026), so a plain «ر.س» search finds nothing. Tests that prove an
 * amount is NOT shown (the field supervisor sees no price) must use this — `money-nowrap.test.ts` checks it still
 * matches every amount the formatter gives.
 */
export const MONEY_TEXT = /ر⁠?\.⁠?س|SAR|﷼/;
