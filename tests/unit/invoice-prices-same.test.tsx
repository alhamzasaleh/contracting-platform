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
  renew: null,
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

import { invoicePriceOffers } from "@/lib/catalogue/price-analysis";
import { packSizeUnit } from "@/lib/catalogue/product-kinds";

describe("an invoice at the same price still renews an old or wrong price (review, Dec 2026)", () => {
  const packs = { p1: [{ id: "k1", size: 16.2 }] };
  const line = [{ id: "l1", productId: "p1", description: "أساس", unitPrice: 100, unit: "pack" }];
  const cur = (o: Partial<{ gross: number; net: number; vatPercent: number; since: string; validUntil: string | null }>) => [
    { packId: "k1", supplierId: "s1", gross: 115, net: 100, vatPercent: 15, since: "2026-11-20", validUntil: null, ...o },
  ];
  const opts = { supplierId: "s1", vatOnInvoice: true, invoiceVatPercent: 15, packs, today: "2026-12-08", staleDays: 90 };
  it("fresh, same basis → nothing to renew", () => {
    const [o] = invoicePriceOffers(line, { ...opts, current: cur({}) });
    expect(o.changed).toBe(false);
    expect(o.renew).toBeNull();
  });
  it("the price on file is older than the limit → renew «old»", () => {
    const [o] = invoicePriceOffers(line, { ...opts, current: cur({ since: "2026-08-01" }) });
    expect(o.renew).toBe("old");
  });
  it("the price on file was a supplier quote past its validity → renew «expired»", () => {
    const [o] = invoicePriceOffers(line, { ...opts, current: cur({ validUntil: "2026-12-01" }) });
    expect(o.renew).toBe("expired");
  });
  it("same before VAT but filed at another VAT rate → renew «vat» (taking it changes the price with VAT)", () => {
    const [o] = invoicePriceOffers(line, { ...opts, current: cur({ gross: 100, net: 100, vatPercent: 0 }) });
    expect(o.renew).toBe("vat");
  });
});

describe("a pack's size reads in what it measures", () => {
  it("bar → m, board → m², box → pieces, roll → m, bag → kg, paint → its unit", () => {
    expect(packSizeUnit("c_channel", "bar")).toBe("m");
    expect(packSizeUnit("gypsum_board", "sheet")).toBe("m2");
    expect(packSizeUnit("screws", "box")).toBe("pcs");
    expect(packSizeUnit("tape", "roll")).toBe("m");
    expect(packSizeUnit("joint_compound", "bag")).toBe("kg");
    expect(packSizeUnit("primer", "L")).toBe("L");
    expect(packSizeUnit(null, "L")).toBe("L");
  });
  it("the card shows a renewable unchanged line with a checkbox, unticked", () => {
    const html = render(<InvoicePricesCard data={data([row({ renew: "old" })])} />);
    expect(html.match(/type="checkbox"/g)?.length).toBe(1);
    expect(html).not.toContain('checked=""');
    expect(html).toContain("يجدّد تاريخه");
  });
  it("the card writes a bar's size in metres", () => {
    const html = render(<InvoicePricesCard data={data([row({ packs: [{ id: "k1", size: 3, label: null, unit: "bar", sizeUnit: "m" }] })])} />);
    expect(html).toContain("3 م");
  });
});
