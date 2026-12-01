import { describe, expect, it } from "vitest";
import { inputVatSummary, taxDay, vatQuarter, type VatPeriod, type VatPurchase } from "@/lib/finance/input-vat";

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
    const csv = inputVatCsv([{ quarter: "الربع 3 — 2026", number: "PO-2026-001", day: "2026-08-02", supplier: "=HYPERLINK(1)", supplierVat: "300000000000003", invoice: "INV1", subtotal: 1000, vat: 150, project: "C-2026-001", state: "متوقعة" }], ["الربع", "رقم"]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(1)"`);
    expect(csv).toContain("1000.00,150.00");
  });
});
