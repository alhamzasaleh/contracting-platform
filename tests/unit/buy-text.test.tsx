import { describe, expect, it } from "vitest";
import { render } from "./helpers/render";
import { useBuyText } from "@/components/quotes/buy-text";
import type { BuyPart } from "@/lib/quotes/materials";

/** Counted units take their Arabic plural (Sara, Dec 2026: «2 عبوة», «5 عبوة»). */
function Show({ parts }: { parts: BuyPart[] }) {
  return <p>{useBuyText()(parts)}</p>;
}
const say = (parts: BuyPart[]) => render(<Show parts={parts} />).replace(/<\/?p>/g, "");

describe("useBuyText", () => {
  it("says عبوتين / 5 عبوات / 13 عود, and keeps a fraction as a number", () => {
    expect(say([{ count: 2, unit: "pack", size: 18, sizeUnit: "L" }, { count: 1, unit: "pack", size: 4, sizeUnit: "L" }])).toBe("عبوتين × 18 لتر + عبوة وحدة × 4 لتر");
    expect(say([{ count: 5, unit: "pack", size: null, sizeUnit: null }])).toBe("5 عبوات");
    expect(say([{ count: 13, unit: "bar", size: null, sizeUnit: null }])).toBe("13 عود");
    expect(say([{ count: 2.5, unit: "m2", size: null, sizeUnit: null }])).toBe("2.5 م²");
  });
});
