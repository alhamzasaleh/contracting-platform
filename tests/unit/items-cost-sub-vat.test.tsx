import { describe, expect, it } from "vitest";
import { ItemsCostTable } from "@/components/items/items-cost";
import { render } from "./helpers/render";

const line = { name: "كاميرا", model: null, brand: null, unit: "pcs", qty: 6, unitCost: 661.25, costTotal: 3967.5, price: 880, total: 5280 };

describe("the quote's internal cost table says when his VAT is in the cost (review, Dec 2026)", () => {
  it("a cost above his price before VAT → the line under the table", () => {
    expect(render(<ItemsCostTable lines={[{ ...line, costNet: 575 }]} />)).toContain("شاملة ضريبة المقاول");
  });
  it("no VAT added, or a version saved before → nothing said", () => {
    expect(render(<ItemsCostTable lines={[{ ...line, costNet: 661.25 }]} />)).not.toContain("شاملة ضريبة المقاول");
    expect(render(<ItemsCostTable lines={[line]} />)).not.toContain("شاملة ضريبة المقاول");
  });
});
