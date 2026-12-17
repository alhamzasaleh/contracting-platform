import { describe, expect, it } from "vitest";
import { portalAgreementValue, portalVatWords } from "@/lib/subcontractors/portal";
import { invoiceVatCap, invoiceVatMax, voucherVat } from "@/lib/subcontractors";

/**
 * His page (piece 2d, Abdulaziz's sheet): the agreement's value is the staff card's own — recorded work as
 * recorded + what is left at today's VAT (agreementTotal) — never rate × quantity; the words beside it say
 * whether the price is before / including VAT only for a registered subcontractor, and none while the owner's
 * question on a lump sum is open.
 */
const reg = { vat_number: "300000000000003", vat_since: "2026-10-01" };
const none = { vat_number: null, vat_since: null };
const today = "2026-12-16";

describe("the agreement's value on his page", () => {
  it("A: 400 m² × 15 before VAT, nothing recorded → 6,900 (was 6,000) (criterion 1)", () => {
    const g = { basis: "per_m2" as const, rate: 15, quantity_m2: 400, price_includes_vat: false, work: [] };
    expect(portalAgreementValue(g, reg, 15, today)).toBe(6900);
  });

  it("B: registered after 200 m² of work → 3,150 (criterion 8)", () => {
    const g = { basis: "per_m2" as const, rate: 10, quantity_m2: 300, price_includes_vat: false, work: [{ quantity_m2: 200, percent: null, amount: 2000 }] };
    expect(portalAgreementValue(g, { vat_number: reg.vat_number, vat_since: "2026-12-11" }, 15, today)).toBe(3150);
  });

  it("C: a stages order of 5,550 including VAT stays 5,550 (criterion 10)", () => {
    const g = { basis: "lump" as const, rate: 5550, quantity_m2: null, price_includes_vat: true, work: [{ quantity_m2: null, percent: 50, amount: 2775 }] };
    expect(portalAgreementValue(g, reg, 15, today)).toBe(5550);
  });

  it("D: a lump sum of 9,000 half done before his registration: 9,000 while open, 9,675 once «before VAT» (criteria 13–14)", () => {
    const open = { basis: "lump" as const, rate: 9000, quantity_m2: null, price_includes_vat: true, work: [{ quantity_m2: null, percent: 50, amount: 4500 }] };
    const since = { vat_number: reg.vat_number, vat_since: "2026-12-01" };
    expect(portalAgreementValue(open, since, 15, today)).toBe(9000);
    expect(portalAgreementValue({ ...open, price_includes_vat: false }, since, 15, today)).toBe(9675);
  });

  it("not registered: the price as agreed (criterion 15)", () => {
    const g = { basis: "per_m2" as const, rate: 15, quantity_m2: 400, price_includes_vat: false, work: [] };
    expect(portalAgreementValue(g, none, 15, today)).toBe(6000);
  });
});

describe("the words beside the price and the value", () => {
  const perM2 = { basis: "per_m2" as const, schedule: "weekly" as const, price_includes_vat: false, vat_review: false };
  it("not registered: no word on VAT", () => {
    expect(portalVatWords(perM2, none, today)).toEqual({ rate: null, value: null });
  });
  it("registered, per m² before VAT: «قبل الضريبة» + «شامل الضريبة»", () => {
    expect(portalVatWords(perM2, reg, today)).toEqual({ rate: "ex", value: "inc" });
    expect(portalVatWords({ ...perM2, price_includes_vat: true }, reg, today)).toEqual({ rate: "inc", value: "inc" });
  });
  it("a stages order: «شامل الضريبة»", () => {
    expect(portalVatWords({ basis: "lump", schedule: "stages", price_includes_vat: true, vat_review: false }, reg, today)).toEqual({ rate: "inc", value: "inc" });
  });
  it("a lump sum whose question is open: no word at all (criterion 13)", () => {
    expect(portalVatWords({ basis: "lump", schedule: "weekly", price_includes_vat: true, vat_review: true }, reg, today)).toEqual({ rate: null, value: null });
  });
  it("registered only after today (never happens) counts as not registered", () => {
    expect(portalVatWords(perM2, { vat_number: reg.vat_number, vat_since: "2026-12-20" }, today)).toEqual({ rate: null, value: null });
  });
});

import { portalVoucherVat, portalWorkVat } from "@/lib/subcontractors/portal";

describe("each line's VAT on his page (piece 2d-2)", () => {
  it("a work line with VAT: «منها ضريبة 337.50» (criterion 2)", () => {
    expect(portalWorkVat({ work_date: "2026-11-26", vat: 337.5 }, reg, today)).toEqual({ kind: "vat", vat: 337.5 });
  });
  it("work before his registration, registered today: «بدون ضريبة، قبل تسجيلك» (criterion 6)", () => {
    expect(portalWorkVat({ work_date: "2026-12-10", vat: 0 }, { vat_number: reg.vat_number, vat_since: "2026-12-11" }, today)).toEqual({ kind: "beforeReg" });
  });
  it("not registered, or a line on his registration day without VAT: nothing", () => {
    expect(portalWorkVat({ work_date: "2026-12-10", vat: 0 }, none, today)).toBeNull();
    expect(portalWorkVat({ work_date: "2026-12-11", vat: 0 }, { vat_number: reg.vat_number, vat_since: "2026-12-11" }, today)).toBeNull();
  });
  it("a voucher with his invoice: its VAT, number and date (criteria 3, 12)", () => {
    expect(portalVoucherVat({ vat: 391.3, invoice_number: "INV-7781", invoice_date: "2026-12-02", estimated: false })).toEqual({ kind: "invoice", vat: 391.3, number: "INV-7781", date: "2026-12-02", taxable: null });
  });
  it("VAT on it, his invoice not in yet: «(تقديرية) · بانتظار فاتورتك» (criteria 3, 7)", () => {
    expect(portalVoucherVat({ vat: 508.7, invoice_number: null, invoice_date: null, estimated: true })).toEqual({ kind: "estimated", vat: 508.7, taxable: null });
  });
  it("no VAT on it: nothing, even with an invoice number (criterion 18)", () => {
    expect(portalVoucherVat({ vat: 0, invoice_number: null, invoice_date: null, estimated: false })).toBeNull();
    expect(portalVoucherVat({ vat: 0, invoice_number: "X-1", invoice_date: "2026-12-01", estimated: false })).toBeNull();
  });
});

import { subStatement } from "@/lib/subcontractors/statement";

describe("his statement carries the stored VAT (piece 2d-3)", () => {
  const ag = [{ id: "g", contract: "C-2026-003", client: "x", scope: "أسقف" }];
  const work = [
    { agreement_id: "g", work_date: "2026-11-26", quantity_m2: 150, percent: null, amount: 2587.5, vat: 337.5, note: null },
    { agreement_id: "g", work_date: "2026-12-01", quantity_m2: 100, percent: null, amount: 1725, vat: 225, note: null },
    { agreement_id: "g", work_date: "2026-12-06", quantity_m2: 150, percent: null, amount: 2587.5, vat: 337.5, note: null },
  ];
  const pays = [
    { agreement_id: "g", number: "SP-2026-010", paid_on: "2026-12-02", amount: 3000, method: "transfer", vat: 391.3, estimated: false },
    { agreement_id: "g", number: "SP-2026-011", paid_on: "2026-12-11", amount: 3900, method: "transfer", vat: 508.7, estimated: true },
  ];
  it("A: earned 6,900 of which 900; paid 6,900 of which 900, 508.70 estimated; balance 0 (criterion 4)", () => {
    const s = subStatement(ag, work, pays);
    expect(s.totals).toEqual({ earned: 6900, paid: 6900, back: 0, taken: 0, balance: 0, earnedVat: 900, paidVat: 900, estimatedVat: 508.7, creditVat: 0, offsetSettled: 0, offsetVat: 0 });
  });
  it("A: the running balance and each row's VAT (criterion 5)", () => {
    const s = subStatement(ag, work, pays);
    expect(s.rows.map((r) => r.balance)).toEqual([2587.5, 4312.5, 1312.5, 3900, 0]);
    expect(s.rows.map((r) => [r.vat, r.estimated])).toEqual([[337.5, false], [225, false], [391.3, false], [337.5, false], [508.7, true]]);
  });
  it("work cut to 380 m² after the vouchers: paid ahead 345, its VAT as stored (criterion 17)", () => {
    const cut = [{ ...work[0] }, { ...work[1] }, { ...work[2], quantity_m2: 130, amount: 2242.5, vat: 292.5 }];
    const s = subStatement(ag, cut, pays);
    expect(s.totals).toMatchObject({ earned: 6555, earnedVat: 855, paid: 6900, paidVat: 900, balance: -345 });
  });
  it("older callers without VAT: zero VAT, nothing estimated", () => {
    const s = subStatement(ag, work.map(({ vat: _v, ...w }) => w), pays.map(({ vat: _v, estimated: _e, ...p }) => p));
    expect([s.totals.earnedVat, s.totals.paidVat, s.totals.estimatedVat]).toEqual([0, 0, 0]);
  });
});

import { awaitedInvoices, portalRegistered } from "@/lib/subcontractors/portal";

describe("the details his invoice needs and the vouchers awaiting it (piece 2d-4)", () => {
  const pay = (number: string, paid_on: string, vat: number, estimated: boolean) => ({ number, paid_on, amount: 1000, vat, estimated });
  it("lists only vouchers with VAT and no invoice, oldest first, across his projects", () => {
    const list = awaitedInvoices([
      { contract: "C-2026-003", payments: [pay("SP-2026-011", "2026-12-11", 508.7, true), pay("SP-2026-010", "2026-12-02", 391.3, false)] },
      { contract: "C-2026-005", payments: [pay("SP-2026-004", "2026-12-10", 130.43, true), pay("SP-2026-001", "2026-11-22", 0, false)] },
    ]);
    expect(list.map((p) => [p.number, p.contract])).toEqual([["SP-2026-004", "C-2026-005"], ["SP-2026-011", "C-2026-003"]]);
  });
  it("registered today only with a number and a day not after today", () => {
    expect(portalRegistered(reg, today)).toBe(true);
    expect(portalRegistered(none, today)).toBe(false);
    expect(portalRegistered({ vat_number: reg.vat_number, vat_since: "2026-12-17" }, today)).toBe(false);
  });
});

import { portalVatShown } from "@/lib/subcontractors/portal";

describe("a lump sum whose question is open shows no VAT the owner hasn't settled (bug-hunter, 2d)", () => {
  const g = { vat_review: true };
  it("its work lines and its vouchers without his invoice carry no VAT on his page; an invoiced voucher keeps his invoice's", () => {
    expect(portalVatShown(g, { kind: "work", vat: 586.96 })).toEqual({ vat: 0, estimated: false });
    expect(portalVatShown(g, { kind: "payment", vat: 586.96, invoice_number: null })).toEqual({ vat: 0, estimated: false });
    expect(portalVatShown(g, { kind: "payment", vat: 586.96, invoice_number: "F-1" })).toEqual({ vat: 586.96, estimated: false });
  });
  it("answered: as stored", () => {
    expect(portalVatShown({ vat_review: false }, { kind: "work", vat: 675 })).toEqual({ vat: 675, estimated: false });
    expect(portalVatShown({ vat_review: false }, { kind: "payment", vat: 300, invoice_number: null })).toEqual({ vat: 300, estimated: true });
  });
});

describe("a voucher only part of which carries VAT (integration review, 2d)", () => {
  it("says the taxable part, so he never invoices the whole amount", () => {
    expect(portalVoucherVat({ vat: 130.43, invoice_number: null, invoice_date: null, estimated: true, amount: 3000, taxable: 1000 }))
      .toEqual({ kind: "estimated", vat: 130.43, taxable: 1000 });
    expect(portalVoucherVat({ vat: 391.3, invoice_number: "INV-7781", invoice_date: "2026-12-02", estimated: false, amount: 3000, taxable: 3000 }))
      .toEqual({ kind: "invoice", vat: 391.3, number: "INV-7781", date: "2026-12-02", taxable: null });
  });
});

import { invoiceToWrite } from "@/lib/subcontractors/portal";

describe("what he writes on his invoice — the voucher's own breakdown (Sara, 2d ح1–ح2)", () => {
  it("a fully taxable voucher: before VAT 3,391.30 + VAT 508.70 = 3,900", () => {
    expect(invoiceToWrite({ amount: 3900, taxable: 3900, vat: 508.7 })).toEqual({ untaxed: 0, net: 3391.3, vat: 508.7, total: 3900 });
  });
  it("partly taxable (example B): not taxable 2,000, before VAT 869.57, VAT 130.43, total 3,000", () => {
    expect(invoiceToWrite({ amount: 3000, taxable: 1000, vat: 130.43 })).toEqual({ untaxed: 2000, net: 869.57, vat: 130.43, total: 3000 });
  });
});

describe("the words under the value say «شامل الضريبة» unless part of the work was before his registration (Sara, 2d م6)", () => {
  const perM2 = { basis: "per_m2" as const, schedule: "weekly" as const, price_includes_vat: false, vat_review: false };
  it("all work after his registration: «شامل الضريبة»", () => {
    expect(portalVatWords({ ...perM2, work: [{ work_date: "2026-11-26" }] }, reg, today).value).toBe("inc");
  });
  it("part before it: «شامل الضريبة على أعمالك بعد تسجيلك»", () => {
    expect(portalVatWords({ ...perM2, work: [{ work_date: "2026-12-10" }] }, { vat_number: reg.vat_number, vat_since: "2026-12-11" }, today).value).toBe("mixed");
  });
});

describe("his invoice's VAT rounded upward is accepted (Munira, 2d round 4)", () => {
  const vat = { rate: 15, since: "2026-01-01", inclusive: false };
  it("allows 15% of the net we told him and the covered lines' own VAT, never more", () => {
    expect(invoiceVatCap(vat, "2026-12-16", 1000)).toBe(130.43);
    expect(invoiceVatMax(vat, "2026-12-16", 1000)).toBe(130.44);
    expect(invoiceVatMax(vat, "2026-12-16", 852.16, 111.16)).toBe(111.16);
    expect(invoiceVatMax(vat, "2025-12-31", 1000, 130.43)).toBe(0);
  });
  it("the estimate of a voucher covering only its own work carries its lines' VAT", () => {
    // two lines of 30 m² × 12.35 before VAT: 370.50 + 55.58 each
    const g = {
      vat,
      work: [
        { work_date: "2026-12-01", amount: 426.08, vat: 55.58 },
        { work_date: "2026-12-05", amount: 426.08, vat: 55.58 },
      ],
      payments: [],
    };
    expect(voucherVat(g, 852.16, "2026-12-16")).toBe(111.16);
    // an advance beyond the work stays within what its amount holds
    expect(voucherVat(g, 2000, "2026-12-16")).toBeLessThanOrEqual(260.87);
  });
});
