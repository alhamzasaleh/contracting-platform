import { describe, expect, it } from "vitest";
import { createFormatter } from "@/lib/format";

/** Sara, Dec 2026: «-190.00 ر.س.» showed as «190.00 - ر.س.» — the sign stays on its figure. */
describe("amounts with a sign", () => {
  const f = createFormatter("ar", "latn");
  // the word joiner that keeps a sign on its figure (money-nowrap.test.ts) is invisible: read without it
  const plain = (s: string) => s.replace(/\u2060/g, "");
  const ar = { money: (n: number) => plain(f.money(n)), signedMoney: (n: number) => plain(f.signedMoney(n)), signedNumber: (n: number, d: number) => f.signedNumber(n, d) };
  const LRI = "⁦", PDI = "⁩";
  it("a negative Arabic amount keeps its minus inside the figure's own isolate", () => {
    expect(ar.money(-190)).toContain(`${LRI}-190.00${PDI}`);
    expect(ar.money(190)).not.toContain(LRI);
  });
  it("a difference always shows its sign on the figure", () => {
    expect(ar.signedMoney(450)).toContain(`${LRI}+450.00${PDI}`);
    expect(ar.signedMoney(-28.5)).toContain(`${LRI}-28.50${PDI}`);
    expect(ar.signedMoney(0)).toContain(`${LRI}0.00${PDI}`);
  });
  it("English is left as the browser writes it", () => {
    const en = createFormatter("en", "latn");
    expect(en.money(-190)).not.toContain(LRI);
    expect(en.signedMoney(450).startsWith("+")).toBe(true);
  });
  it("a difference in metres reads like a difference in money (Sara, Dec 2026: «+12.50» beside «- 4.00»)", () => {
    expect(ar.signedNumber(12.5, 2)).toBe(`${LRI}+12.50${PDI}`);
    expect(ar.signedNumber(-4, 2)).toBe(`${LRI}-4.00${PDI}`);
    expect(createFormatter("en", "latn").signedNumber(-4, 2)).toBe("-4.00");
  });
});
