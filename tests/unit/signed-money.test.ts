import { describe, expect, it } from "vitest";
import { createFormatter } from "@/lib/format";

/** Sara, Dec 2026: «-190.00 ر.س.» showed as «190.00 - ر.س.» — the sign stays on its figure. */
describe("amounts with a sign", () => {
  const ar = createFormatter("ar", "latn");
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
});
