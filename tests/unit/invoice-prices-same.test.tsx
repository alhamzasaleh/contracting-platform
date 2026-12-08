import { describe, expect, it, vi } from "vitest";
import { InvoicePricesCard } from "@/components/purchases/invoice-prices";
import type { InvoicePricesData, InvoicePriceRow } from "@/lib/data/supplier-prices";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }) }));

const row = (o: Partial<InvoicePriceRow>): InvoicePriceRow => ({
  lineId: "l1",
  productId: "p1",
  packId: "k1",
  choices: ["k1"],
  price: 113.4,
  vatIncluded: false,
  old: 113.4,
  diff: 0,
  changed: false,
  description: "أساس خارجي",
  packs: [{ id: "k1", size: 16.2, label: null, unit: "L" }],
  unit: "pack",
  applied: false,
  lineNumber: null,
  ...o,
});
const data = (rows: InvoicePriceRow[]): InvoicePricesData => ({ purchaseId: "pu", supplier: "الجزيرة", supplierNumber: null, vatOnInvoice: true, date: "2026-12-01", rows });

describe("invoice prices card (owner, Dec 2026: «ليه يعطيني خيار بتحديث الاسعار وما فيه فرق؟»)", () => {
  it("a line at the recorded price has nothing to tick, and no approve button when nothing changed", () => {
    const html = render(<InvoicePricesCard data={data([row({})])} />);
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("اعتماد الأسعار المختارة");
    expect(html).toContain("نفس السعر المسجّل");
    expect(html).toContain("أسعار هذه الفاتورة مثل المسجّلة");
  });
  it("a changed line is still offered next to an unchanged one", () => {
    const html = render(<InvoicePricesCard data={data([row({}), row({ lineId: "l2", price: 120, diff: 6.6, changed: true })])} />);
    expect(html.match(/type="checkbox"/g)?.length).toBe(1);
    expect(html).toContain("اعتماد الأسعار المختارة");
  });
  it("the pack size reads in the material's own unit (16.2 L), not the invoice line's «عبوة»", () => {
    const html = render(<InvoicePricesCard data={data([row({})])} />);
    expect(html).toContain("16.20 لتر");
    expect(html).not.toContain("16.20 عبوة");
  });
});
