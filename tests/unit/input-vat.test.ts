import { describe, expect, it } from "vitest";
import { creditVatState, inputVatSummary, taxDay, vatQuarter, voucherVatState, type VatCredit, type VatPeriod, type VatPurchase, type VatVoucher } from "@/lib/finance/input-vat";

/**
 * Purchase VAT («ضريبة المشتريات», owner, Dec 2026): what each project is expected to get back, the
 * total per quarter, and a quarter closed as «حصّلتها» — its recovered tax lowers the cost of the
 * projects whose purchases carried it as cost (bought before the VAT number).
 */
const p = (o: Partial<VatPurchase>): VatPurchase => ({
  id: o.id ?? "p", number: o.number ?? "PO-2026-001", contract_id: "contract_id" in o ? (o.contract_id ?? null) : "c1", supplier_vat: o.supplier_vat === undefined ? "300000000000003" : o.supplier_vat,
  invoice_date: o.invoice_date === undefined ? "2026-11-10" : o.invoice_date, recorded_at: o.recorded_at ?? "2026-11-10T08:00:00Z", vat: o.vat ?? 150, vat_in_cost: o.vat_in_cost ?? true,
});

describe("dates", () => {
  it("the tax day is the invoice's date, else the Riyadh day it was recorded; quarters start on their first day", () => {
    expect(taxDay(p({ invoice_date: "2026-08-31" }))).toBe("2026-08-31");
    expect(taxDay(p({ invoice_date: null, recorded_at: "2026-09-30T22:30:00Z" }))).toBe("2026-10-01");
    expect(vatQuarter("2026-08-31")).toBe("2026-07-01");
    expect(vatQuarter("2026-10-01")).toBe("2026-10-01");
    expect(vatQuarter("2026-12-31")).toBe("2026-10-01");
  });
});

describe("the summary", () => {
  it("per project and per quarter; a purchase without the supplier's VAT number is counted apart (it can't be claimed)", () => {
    const s = inputVatSummary([p({ id: "a", vat: 150 }), p({ id: "b", vat: 300, contract_id: "c2", invoice_date: "2026-08-02" }), p({ id: "c", vat: 45, contract_id: null }), p({ id: "d", vat: 90, supplier_vat: null })], [], "2026-12-01");
    expect(s.open).toBe(495);
    expect(s.noNumber).toBe(90);
    expect(s.recovered).toBe(0);
    expect(s.periods.map((x) => [x.period, x.amount, x.closed ? "closed" : "open"])).toEqual([
      ["2026-10-01", 195, "open"],
      ["2026-07-01", 300, "open"],
    ]);
    expect(s.projects.get("c1")).toEqual({ open: 150, recovered: 0 });
    expect(s.projects.get("c2")).toEqual({ open: 300, recovered: 0 });
    expect(s.projects.get("")).toEqual({ open: 45, recovered: 0 });
  });

  it("only a quarter that has ended can be closed", () => {
    const s = inputVatSummary([p({ invoice_date: "2026-11-10" }), p({ id: "b", invoice_date: "2026-08-02" })], [], "2026-12-01");
    expect(s.periods.find((x) => x.period === "2026-10-01")!.canClose).toBe(false);
    expect(s.periods.find((x) => x.period === "2026-07-01")!.canClose).toBe(true);
  });

  it("a closed quarter: its recovered amount, shared on its purchases; one recorded after the closing stays open", () => {
    const closed: VatPeriod = { id: "q3", period: "2026-07-01", expected: 400, recovered: 300, recovered_on: "2026-11-20", closed_at: "2026-11-20T10:00:00Z", note: null };
    const rows = [p({ id: "a", vat: 100, invoice_date: "2026-08-02" }), p({ id: "b", vat: 300, contract_id: "c2", invoice_date: "2026-09-10" }), p({ id: "late", vat: 60, invoice_date: "2026-09-20", recorded_at: "2026-11-25T10:00:00Z" })];
    const s = inputVatSummary(rows, [closed], "2026-12-01");
    expect(s.recovered).toBe(300);
    expect(s.open).toBe(60);
    const q3 = s.periods.find((x) => x.period === "2026-07-01")!;
    expect(q3.closed?.recovered).toBe(300);
    expect(q3.late).toBe(60);
    // 300 of 400 back: each purchase gets 75 %
    expect(s.projects.get("c1")).toEqual({ open: 60, recovered: 75 });
    expect(s.projects.get("c2")).toEqual({ open: 0, recovered: 225 });
  });
});

describe("project cost", () => {
  it("expense lines carry VAT as recorded (not the company's status today); recovered VAT comes off", async () => {
    const { projectCostRows } = await import("@/lib/purchases");
    const base = {
      contracts: [{ id: "c1", number: "C-2026-001", client_id: "k", status: "accepted" }], clients: [{ id: "k", name: "أبو فهد" }], moves: [],
      purchases: [{ id: "a", contract_id: "c1", status: "recorded", total: 115, subtotal: 100, vat_in_cost: true }, { id: "b", contract_id: "c1", status: "recorded", total: 230, subtotal: 200, vat_in_cost: false }],
      subWork: [], agreements: [], petty: [], repairs: [], labour: null, expenseLines: [{ purchase_id: "a", amount: 100 }, { purchase_id: "b", amount: 200 }], estimates: new Map<string, number>(),
      vatRegistered: true,
    };
    expect(projectCostRows(base)[0].actual).toBe(315);
    const row = projectCostRows({ ...base, vatRecovered: new Map([["c1", 15]]) })[0];
    expect(row.actual).toBe(300);
    expect(row.materialsActual).toBe(300);
    expect(row.vatRecovered).toBe(15);
  });
});

describe("the accountant's file", () => {
  it("UTF-8 with BOM, quoted text, formulas neutralised", async () => {
    const { inputVatCsv } = await import("@/lib/finance/input-vat");
    const csv = inputVatCsv([{ quarter: "الربع 3 — 2026", kind: "سند مقاول", number: "PO-2026-001", day: "2026-08-02", supplier: "=HYPERLINK(1)", supplierVat: "300000000000003", invoice: "INV1", subtotal: 1000, vat: 150, project: "C-2026-001", state: "متوقعة" }], ["الربع", "رقم"]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(1)"`);
    expect(csv).toContain("1000.00,150.00");
    expect(csv).toContain(`"الربع 3 — 2026","سند مقاول","PO-2026-001"`);
  });
});

/**
 * Piece 2c-1: a subcontractor's voucher counts with his tax invoice (its `vat` follows his invoice), in the
 * quarter of his invoice's date, from the company's VAT registration; without his invoice it is said
 * apart, never counted (Abdulaziz's sheet, Dec 2026).
 */
const v = (o: Partial<VatVoucher>): VatVoucher => ({
  id: o.id ?? "v", number: o.number ?? "SP-2026-010", contract_id: "contract_id" in o ? (o.contract_id ?? null) : "c1",
  sub: o.sub ?? { number: "SC-2026-002", name: "مؤسسة الإتقان للجبس" },
  invoice_number: o.invoice_number === undefined ? "INV-778" : o.invoice_number, invoice_date: o.invoice_date === undefined ? "2026-11-20" : o.invoice_date,
  paid_on: o.paid_on ?? "2026-11-20", invoice_set_at: o.invoice_set_at === undefined ? "2026-11-20T09:00:00Z" : o.invoice_set_at,
  vat: o.vat ?? 900, invoice_review: o.invoice_review ?? false,
});

describe("subcontractors' vouchers (2c-1)", () => {
  const since = "2026-09-01";
  it("a voucher with his invoice joins the supplier's tax: the quarter expects 4,350, of which 900 subcontractors", () => {
    const s = inputVatSummary([p({ vat: 3450, invoice_date: "2026-11-05" })], [], "2026-12-16", [v({})], since);
    expect(s.open).toBe(4350);
    expect(s.periods).toMatchObject([{ period: "2026-10-01", amount: 4350, subs: 900 }]);
    expect(s.projects.get("c1")).toEqual({ open: 4350, recovered: 0 });
  });
  it("without his invoice: said apart with its subcontractor, never counted", () => {
    const s = inputVatSummary([], [], "2026-12-16", [v({}), v({ id: "b", number: "SP-2026-011", invoice_number: null, invoice_date: null, invoice_set_at: null, vat: 450, paid_on: "2026-12-10" })], since);
    expect(s.open).toBe(900);
    expect(s.noInvoice).toEqual({ amount: 450, count: 1, subs: [{ number: "SC-2026-002", name: "مؤسسة الإتقان للجبس" }] });
  });
  it("his invoice's date decides the quarter, not the voucher's", () => {
    const s = inputVatSummary([], [], "2027-01-10", [v({ paid_on: "2026-12-28", invoice_date: "2027-01-05", vat: 300 })], since);
    expect(s.periods.map((x) => [x.period, x.amount])).toEqual([["2027-01-01", 300]]);
  });
  it("before the company's registration (or not registered at all): said apart, never counted", () => {
    const s = inputVatSummary([], [], "2026-12-16", [v({ invoice_date: "2026-08-20", vat: 300 }), v({ id: "b", invoice_number: null, invoice_date: null, paid_on: "2026-08-25", vat: 150 })], since);
    expect(s.open).toBe(0);
    expect(s.beforeReg).toBe(450);
    expect(s.noInvoice.amount).toBe(0);
    const none = inputVatSummary([], [], "2026-12-16", [v({})], null);
    expect([none.open, none.beforeReg]).toEqual([0, 900]);
  });
  it("a voucher with VAT 0 shows nowhere", () => {
    const s = inputVatSummary([], [], "2026-12-16", [v({ vat: 0 }), v({ id: "b", invoice_number: null, vat: 0 })], since);
    expect([s.open, s.noInvoice.count, s.beforeReg, s.periods.length]).toEqual([0, 0, 0, 0]);
  });
  it("«راجع فاتورته» is counted as his invoice and said under its quarter", () => {
    const s = inputVatSummary([], [], "2026-12-16", [v({ invoice_review: true })], since);
    expect(s.periods[0]).toMatchObject({ amount: 900, review: 1 });
  });
  it("a closed quarter keeps its saved parts; a voucher whose invoice was written after the closing is late", () => {
    const q: VatPeriod = { id: "q", period: "2026-10-01", expected: 4350, expected_subs: 900, vat_since: "2026-09-01", recovered: 4350, recovered_on: "2027-01-20", closed_at: "2027-01-20T09:00:00Z", note: null };
    const s = inputVatSummary([p({ vat: 3450, invoice_date: "2026-11-05", recorded_at: "2026-11-05T09:00:00Z" })], [q], "2027-01-25",
      [v({}), v({ id: "b", vat: 150, invoice_date: "2026-12-15", invoice_set_at: "2027-01-22T09:00:00Z" })], since);
    expect(s.periods[0]).toMatchObject({ amount: 4350, subs: 900, late: 150 });
    expect(s.open).toBe(150);
    expect(s.projects.get("c1")).toEqual({ open: 150, recovered: 4350 });
  });
  it("the voucher's state for the accountant's file", () => {
    const q: VatPeriod = { id: "q", period: "2026-10-01", expected: 900, vat_since: "2026-09-01", recovered: 900, recovered_on: "2027-01-20", closed_at: "2027-01-20T09:00:00Z", note: null };
    expect(voucherVatState(v({}), [q], since)).toBe("closed");
    expect(voucherVatState(v({}), [], since)).toBe("open");
    expect(voucherVatState(v({ invoice_number: null }), [], since)).toBe("noInvoice");
    expect(voucherVatState(v({ invoice_date: "2026-08-01" }), [], since)).toBe("beforeReg");
  });
});

describe("2c-1 review fixes", () => {
  const q: VatPeriod = { id: "q", period: "2026-10-01", expected: 4350, expected_subs: 900, vat_since: "2026-09-01", recovered: 4350, recovered_on: "2027-01-20", closed_at: "2027-01-20T09:00:00Z", note: null };
  it("a voucher a closed quarter covers stays recovered even once the company has no VAT number", () => {
    const s = inputVatSummary([], [q], "2027-01-25", [v({})], null);
    expect([s.beforeReg, s.projects.get("c1")?.recovered]).toEqual([0, 900]);
    expect(voucherVatState(v({}), [q], null)).toBe("closed");
  });
  it("a quarter names the subcontractors whose invoice needs a review", () => {
    const s = inputVatSummary([], [], "2026-12-16", [v({ invoice_review: true }), v({ id: "b", invoice_review: true })], "2026-09-01");
    expect(s.periods[0].reviewSubs).toEqual([{ number: "SC-2026-002", name: "مؤسسة الإتقان للجبس" }]);
  });
});

describe("2c-1 Munira: a closing covers only what it counted", () => {
  it("an invoice before the registration saved with the closing stays «before registration», never recovered", () => {
    const q: VatPeriod = { id: "q", period: "2026-04-01", expected: 3450, expected_subs: 0, vat_since: "2026-06-01", recovered: 3450, recovered_on: "2026-07-20", closed_at: "2026-07-20T09:00:00Z", note: null };
    const voucher = v({ invoice_date: "2026-05-17", paid_on: "2026-05-17", invoice_set_at: "2026-05-17T09:00:00Z", vat: 150 });
    const s = inputVatSummary([], [q], "2026-12-16", [voucher], "2026-06-01");
    expect([s.beforeReg, s.projects.get("c1")?.recovered ?? 0]).toEqual([150, 0]);
    expect(voucherVatState(voucher, [q], "2026-06-01")).toBe("beforeReg");
    // the company's VAT number removed later: what the closing counted stays covered
    const counted = v({ invoice_date: "2026-06-10", paid_on: "2026-06-10", invoice_set_at: "2026-06-10T09:00:00Z", vat: 150 });
    expect(voucherVatState(counted, [q], null)).toBe("closed");
  });
});

describe("5ج-2 Munira: his credit notes in the quarters", () => {
  const n = (x: Partial<VatCredit>): VatCredit => ({
    id: "n1", note_number: "CN-0042", note_date: "2026-12-30", recorded_at: "2027-01-20T09:00:00Z", net: 300, vat: 45, contract_id: "c1",
    sub: { number: "SC-2026-014", name: "مؤسسة الجبس الحديث" }, sub_vat: "300000000000003", invoice_number: "F-1207", payment_number: "SP-2026-012", ...x,
  });
  const q4: VatPeriod = { id: "q4", period: "2026-10-01", expected: 900, expected_subs: 900, vat_since: "2026-01-01", recovered: 900, recovered_on: "2027-01-15", closed_at: "2027-01-15T09:00:00Z", note: null };
  it("criterion 26: a note dated in a closed quarter and recorded after the closing is late there; the closed figure stays", () => {
    const s = inputVatSummary([], [q4], "2027-01-25", [], "2026-01-01", [n({})]);
    const row = s.periods.find((x) => x.period === "2026-10-01")!;
    expect(row.late).toBe(-45);
    expect(row.closed?.recovered).toBe(900);
    expect(s.open).toBe(-45);
    expect(creditVatState(n({}), [q4], "2026-01-01")).toBe("open");
    // recorded before the closing: covered by it
    expect(creditVatState(n({ recorded_at: "2027-01-10T09:00:00Z" }), [q4], "2026-01-01")).toBe("closed");
  });
  it("criterion 30: a note before the company's registration is said apart, never counted", () => {
    const s = inputVatSummary([], [], "2027-02-10", [], "2027-02-01", [n({ note_date: "2027-01-10", recorded_at: "2027-01-10T09:00:00Z" })]);
    expect(s.beforeReg).toBe(-45);
    expect(s.open).toBe(0);
    expect(s.periods.every((x) => x.credits === 0)).toBe(true);
  });
});
