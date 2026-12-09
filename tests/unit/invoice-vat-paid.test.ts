import { describe, expect, it } from "vitest";
import { invoiceFlags, invoicePayment, normalizeInvoice, purchaseTotals, type InvoiceDraft } from "@/lib/purchases";

// Owner, Dec 2026: a read invoice whose line prices already include VAT got VAT added again
// (the form showed more than the invoice), and whether it was paid wasn't read from it.
const base = (over: Partial<InvoiceDraft> = {}): InvoiceDraft => ({
  supplier_name: "مؤسسة التوريد",
  supplier_vat: "300000000000003",
  invoice_number: "55",
  invoice_date: "2026-12-04",
  lines: [
    { description: "لوح جبس", quantity: 100, unit: "pcs", unit_price: 25.3, amount: 2530 },
    { description: "مسامير", quantity: 2, unit: "box", unit_price: 40.25, amount: 80.5 },
  ],
  subtotal: 2270,
  vat: 340.5,
  total: 2610.5,
  unclear_fields: [],
  ...over,
});
const formTotal = (d: InvoiceDraft) =>
  purchaseTotals(d.lines.map((l) => ({ kind: "material" as const, quantity: l.quantity, unit_price: l.unit_price })), d.vat ?? 0);

describe("read invoice: line prices that include VAT", () => {
  it("brings VAT-inclusive lines back to before VAT, so the form's total = the invoice's", () => {
    const r = normalizeInvoice(base());
    expect(r.note).toBe("linesInclVat");
    expect(formTotal(r.draft).subtotal).toBeCloseTo(2270, 2);
    expect(formTotal(r.draft).total).toBeCloseTo(2610.5, 2);
    expect(r.draft.lines[0].unit_price).toBeCloseTo(22, 4);
    expect(invoiceFlags(r.draft)).not.toContain("linesVsSubtotal");
  });

  it("uses total − VAT when the subtotal wasn't read", () => {
    const r = normalizeInvoice(base({ subtotal: null }));
    expect(formTotal(r.draft).total).toBeCloseTo(2610.5, 2);
  });

  it("the owner's invoice SN26_0361_02564: prices before each line's discount, VAT 627.36, total 4,809.76", () => {
    // as printed: price, after-discount amount; Sub Total 4,832 is before the 649.60 discount
    const d = base({
      lines: [
        { description: "NEWTEX -LN-S.WHITE- 30.0KG", quantity: 40, unit: "pcs", unit_price: 113, amount: 3895.6, discount: 624.4 },
        { description: "BLUE BIRD 20 YARDS 2 IN TAPE", quantity: 24, unit: "pcs", unit_price: 2.5, amount: 60 },
        { description: "MAX PRIMER -WHITE BASE- 16.20L", quantity: 2, unit: "pcs", unit_price: 126, amount: 226.8, discount: 25.2 },
      ],
      subtotal: 4832,
      vat: 627.36,
      total: 4809.76,
    });
    const r = normalizeInvoice(d);
    expect(r.note).toBe("linesDiscount");
    expect(r.draft.lines.map((l) => l.unit_price)).toEqual([97.39, 2.5, 113.4]);
    expect(formTotal(r.draft).subtotal).toBeCloseTo(4182.4, 2);
    expect(formTotal(r.draft).total).toBeCloseTo(4809.76, 2);
    expect(invoiceFlags(r.draft)).toEqual([]);
  });

  it("a discount on the whole invoice only (no line columns) is shared over the lines", () => {
    const d = base({
      lines: [
        { description: "دهان", quantity: 10, unit: "pail", unit_price: 300, amount: 3000 },
        { description: "معجون", quantity: 20, unit: "bag", unit_price: 50, amount: 1000 },
      ],
      subtotal: 4000,
      vat: 540,
      total: 4140,
      invoice_discount: 400,
    });
    const r = normalizeInvoice(d);
    expect(r.note).toBe("linesScaled");
    expect(formTotal(r.draft).total).toBeCloseTo(4140, 2);
  });

  it("lines already before VAT are left as they are", () => {
    const d = base({ lines: [{ description: "لوح جبس", quantity: 100, unit: "pcs", unit_price: 22.7, amount: 2270 }] });
    const r = normalizeInvoice(d);
    expect(r.note).toBeNull();
    expect(r.draft).toEqual(d);
  });

  it("never scales up (a missed line) nor on nonsense ratios — the flag stays", () => {
    const missed = base({ lines: [{ description: "لوح جبس", quantity: 100, unit: "pcs", unit_price: 20, amount: 2000 }] });
    expect(normalizeInvoice(missed).note).toBeNull();
    expect(invoiceFlags(normalizeInvoice(missed).draft)).toContain("linesVsSubtotal");
    const wild = base({ lines: [{ description: "x", quantity: 1, unit: null, unit_price: 9000, amount: 9000 }] });
    expect(normalizeInvoice(wild).note).toBeNull();
  });

  it("VAT-inclusive lines with no totals: uses the VAT read when the invoice says prices include it", () => {
    const d = base({ subtotal: null, total: null, prices_include_vat: true });
    const r = normalizeInvoice(d);
    expect(formTotal(r.draft).subtotal).toBeCloseTo(2270, 2);
  });
});

describe("read invoice: review cases (Dec 2026)", () => {
  it("amount read before the line's discount + its discount → the price after it (each line its own discount)", () => {
    const d = base({
      lines: [
        { description: "NEWTEX", quantity: 40, unit: "pcs", unit_price: 113, amount: 4520, discount: 624.4 },
        { description: "TAPE", quantity: 24, unit: "pcs", unit_price: 2.5, amount: 60 },
        { description: "MAX PRIMER", quantity: 2, unit: "pcs", unit_price: 126, amount: 252, discount: 25.2 },
      ],
      subtotal: 4832, vat: 627.36, total: 4809.76,
    });
    const r = normalizeInvoice(d);
    expect(r.draft.lines.map((l) => l.unit_price)).toEqual([97.39, 2.5, 113.4]);
    expect(formTotal(r.draft).total).toBeCloseTo(4809.76, 2);
  });

  it("a line read twice is never hidden by scaling — the flag stays", () => {
    const d = base({
      lines: [
        { description: "دهان", quantity: 10, unit: "pail", unit_price: 100, amount: 1000 },
        { description: "معجون", quantity: 10, unit: "bag", unit_price: 50, amount: 500 },
        { description: "معجون", quantity: 10, unit: "bag", unit_price: 50, amount: 500 },
      ],
      subtotal: 1500, vat: 225, total: 1725,
    });
    const r = normalizeInvoice(d);
    expect(r.note).toBeNull();
    expect(r.draft.lines[0].unit_price).toBe(100);
    expect(invoiceFlags(r.draft)).toContain("linesVsSubtotal");
  });

  it("a misread total doesn't shrink the lines — the mismatch flag stays", () => {
    const d = base({ lines: [{ description: "x", quantity: 10, unit: "pcs", unit_price: 100, amount: 1000 }], subtotal: 1000, vat: 150, total: 1000 });
    const r = normalizeInvoice(d);
    expect(r.draft.lines[0].unit_price).toBe(100);
    expect(invoiceFlags(r.draft)).toContain("totalMismatch");
  });

  it("a printed price rounded down: the line's amount decides (unit prices keep 4 decimals: within 0.15)", () => {
    const d = base({ lines: [{ description: "مسامير", quantity: 3000, unit: "pcs", unit_price: 0.33, amount: 1000 }], subtotal: 1000, vat: 150, total: 1150 });
    expect(Math.abs(formTotal(normalizeInvoice(d).draft).total - 1150)).toBeLessThanOrEqual(0.15);
    // with a line that can take the halalas exactly, the total is exact
    const two = base({
      lines: [
        { description: "مسامير", quantity: 3000, unit: "pcs", unit_price: 0.33, amount: 1000 },
        { description: "شريط", quantity: 2, unit: "pcs", unit_price: 5, amount: 10 },
      ],
      subtotal: 1010, vat: 151.5, total: 1161.5,
    });
    expect(formTotal(normalizeInvoice(two).draft).total).toBeCloseTo(1161.5, 2);
  });

  it("halalas lost to rounding after a discount go to the last line", () => {
    const d = base({ lines: [{ description: "مسامير", quantity: 3000, unit: "pcs", unit_price: 0.4, amount: 1000 }], subtotal: 1200, vat: 150, total: 1150 });
    expect(Math.abs(formTotal(normalizeInvoice(d).draft).total - 1150)).toBeLessThanOrEqual(0.15);
  });

  it("prices said to include VAT, VAT not read, a VAT-registered supplier → 15 % taken out, never added again", () => {
    const d = base({ lines: [{ description: "دهان", quantity: 10, unit: "pail", unit_price: 115, amount: 1150 }], subtotal: null, vat: null, total: 1150, prices_include_vat: true });
    const r = normalizeInvoice(d);
    expect(r.note).toBe("linesInclVat");
    expect(r.draft.vat).toBe(150);
    expect(formTotal(r.draft).total).toBeCloseTo(1150, 2);
  });

  it("a charge read with no quantity (transport) counts once, as one", () => {
    const d = base({
      lines: [
        { description: "دهان", quantity: 10, unit: "pail", unit_price: 100, amount: 1000 },
        { description: "نقل", quantity: 0, unit: null, unit_price: 0, amount: 50 },
      ],
      subtotal: 1050, vat: 157.5, total: 1207.5,
    });
    const r = normalizeInvoice(d);
    expect(r.draft.lines[1]).toMatchObject({ quantity: 1, unit_price: 50 });
    expect(r.draft.lines[0].unit_price).toBe(100);
    expect(formTotal(r.draft).total).toBeCloseTo(1207.5, 2);
  });

  it("a discount on the whole invoice is shared only when it was read", () => {
    const lines = [
      { description: "دهان", quantity: 10, unit: "pail", unit_price: 300, amount: 3000 },
      { description: "معجون", quantity: 20, unit: "bag", unit_price: 50, amount: 1000 },
    ];
    expect(normalizeInvoice(base({ lines, subtotal: 4000, vat: 540, total: 4140, invoice_discount: 400 })).note).toBe("linesScaled");
    expect(normalizeInvoice(base({ lines, subtotal: 4000, vat: 540, total: 4140 })).note).toBeNull();
  });
});

describe("read invoice: paid or not", () => {
  it("cash → paid from the box; card / transfer → bank; credit → not paid; unknown → nothing", () => {
    expect(invoicePayment(base({ payment_status: "paid", payment_method: "cash" }))).toEqual({ paid: true, from: "cash" });
    expect(invoicePayment(base({ payment_status: "paid", payment_method: "card" }))).toEqual({ paid: true, from: "bank" });
    expect(invoicePayment(base({ payment_status: "paid", payment_method: "transfer" }))).toEqual({ paid: true, from: "bank" });
    expect(invoicePayment(base({ payment_status: "paid", payment_method: null }))).toEqual({ paid: true, from: null });
    // a printed payment method with no «paid» word, and a payment term, are read by the AI — the status decides
    expect(invoicePayment(base({ payment_status: "credit" }))).toEqual({ paid: false });
    expect(invoicePayment(base({ payment_status: "unknown" }))).toBeNull();
    expect(invoicePayment(base())).toBeNull();
  });
});
