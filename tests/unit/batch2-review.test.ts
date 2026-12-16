import { describe, expect, it } from "vitest";
import { cashStatutoryItems } from "@/lib/finance";
import { assistantLinks } from "@/lib/assistant/context";
import { issueBlockers } from "@/lib/quotes";
import { itemsToLink, markBought, mergeRows, type ListLine } from "@/lib/purchases";
import { deliveryDate, deliveryWithAddenda, portalLinkState } from "@/lib/contracts";
import { anyTeamFree, spanOf, suggestStart } from "@/lib/schedule";
import { autoSetupDue, pettyTag, pettyTransferBody, simpleBillBody, subcontractExpenseAccount, subcontractorBill, billJobBody, TAX, waitsForApproved } from "@/lib/qoyod/payloads";

/** Review of batch 2 (Nov 2026): fixes found by the second review. */

describe("#2 the cash-flow forecast pays only cash, not provisions", () => {
  const item = (code: string, basis: "percent" | "monthly" | "annual" | "one_time", is_provision = false) => ({ code, applies_to: "all" as const, basis, value: 10, amortize_months: null, is_active: true, is_provision });
  it("keeps monthly cash items (GOSI %, monthly fees) and drops provisions and annual/one-off items", () => {
    const items = [item("gosi_saudi", "percent"), item("housing", "monthly"), item("eos_accrual", "percent", true), item("annual_leave", "percent", true), item("medical_insurance", "annual"), item("recruitment", "one_time"), item("custom_reserve", "monthly", true)];
    expect(cashStatutoryItems(items).map((i) => i.code)).toEqual(["gosi_saudi", "housing"]);
  });
});

describe("#3 issuing a quote priced with our own team doesn't need hr.view", () => {
  const labour = { step: "labour", role: "labour", reason: "labour" as const };
  const paint = { step: "finish", role: "finish", reason: "no_price" as const };
  it("an issuer who can't see crew costs relies on the frozen version for labour (the database refuses unpriced versions)", () => {
    const inhouse = { labour: { source: "inhouse", crew: ["e1"] } } as never;
    expect(issueBlockers([labour], inhouse, false)).toEqual([]);
    expect(issueBlockers([labour, paint], inhouse, false)).toEqual([paint]);
    // with crew costs visible the re-check still counts
    expect(issueBlockers([labour], inhouse, true)).toEqual([labour]);
    // external / template labour is recomputable by anyone
    expect(issueBlockers([labour], { labour: { source: "external", externalId: "r1" } } as never, false)).toEqual([labour]);
  });
});

describe("#4 Qoyod subcontractor bills and the automatic setup", () => {
  it("a subcontractor bill uses the subcontracting account, else the expense account", () => {
    expect(subcontractExpenseAccount({ subcontract_account_id: 55, expense_account_id: 40 })).toBe(55);
    expect(subcontractExpenseAccount({ subcontract_account_id: null, expense_account_id: 40 })).toBe(40);
    expect(subcontractExpenseAccount({ subcontract_account_id: null, expense_account_id: null })).toBeNull();
  });

  const full = { inventory_id: 1, receive_account_id: 2, expense_account_id: 3, salary_account_id: 4, cash_account_id: 5, subcontract_account_id: 6, addendum_product_id: 7, service_products: { gypsum: 1, interior: 2, exterior: 3, items: 9 }, auto_setup_at: null as string | null, commission_setup_at: "2026-11-23T00:00:00Z" };
  it("runs when a required setting is missing, every time", () => {
    expect(autoSetupDue({ ...full, auto_setup_at: "2026-11-23T09:00:00Z" })).toBe(false);
    expect(autoSetupDue({ ...full, inventory_id: null, auto_setup_at: "2026-11-23T09:59:00Z" })).toBe(true);
    expect(autoSetupDue({ ...full, service_products: { gypsum: 1, interior: 2 }, auto_setup_at: "2026-11-23T09:00:00Z" })).toBe(true);
    // orders of services priced by items need their own product (invoices name it)
    expect(autoSetupDue({ ...full, service_products: { gypsum: 1, interior: 2, exterior: 3 }, auto_setup_at: "2026-11-23T09:00:00Z" })).toBe(true);
  });
  it("optional accounts (salary, cash, subcontracting) missing: only at the first setup (the owner's clearing sticks)", () => {
    const opt = { ...full, salary_account_id: null, subcontract_account_id: null };
    expect(autoSetupDue({ ...opt, auto_setup_at: null })).toBe(true);
    expect(autoSetupDue({ ...opt, auto_setup_at: "2026-11-23T01:00:00Z" })).toBe(false);
    expect(autoSetupDue({ ...opt, auto_setup_at: "2026-11-22T09:00:00Z" })).toBe(false);
  });
});

describe("#5 petty-cash top-ups and returns reach Qoyod as bank ↔ cash journal entries", () => {
  const id = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
  it("a top-up moves money from the bank to the cash account, tagged for a retry to find it", () => {
    const b = pettyTransferBody({ entryId: id, kind: "topup", date: "2026-11-20", amount: 1000.005, holder: "عهدة المشرف", bankAccountId: 2, cashAccountId: 5 });
    expect(b.journal_entry.description.startsWith(pettyTag(id))).toBe(true);
    expect(pettyTag(id)).toBe(`[PETTY-${id}]`);
    expect(b.journal_entry.date).toBe("2026-11-20");
    expect(b.journal_entry.debit_amounts).toEqual([expect.objectContaining({ account_id: 5, amount: 1000.01 })]);
    expect(b.journal_entry.credit_amounts).toEqual([expect.objectContaining({ account_id: 2, amount: 1000.01 })]);
  });
  it("a return moves it back (cash → bank)", () => {
    const b = pettyTransferBody({ entryId: id, kind: "return", date: "2026-11-21", amount: 150, holder: "عهدة", bankAccountId: 2, cashAccountId: 5 });
    expect(b.journal_entry.debit_amounts[0].account_id).toBe(2);
    expect(b.journal_entry.credit_amounts[0].account_id).toBe(5);
  });
  it("waits for Approved sending like payroll", () => {
    expect(waitsForApproved("transfer", "Draft")).toBe(true);
    expect(waitsForApproved("transfer", "Approved")).toBe(false);
  });
});

describe("#6 VAT on subcontractor bills (now by the voucher's own taxable part — piece 2b)", () => {
  it("a voucher wholly taxable: net + 15 % VAT = the amount", () => {
    expect(subcontractorBill(1150, 1150, 15)).toMatchObject({ subtotal: 1000, vat: 150, total: 1150, exempt: 0 });
  });
  it("no taxable part (not registered): no VAT", () => {
    expect(subcontractorBill(1150, 0, 15)).toMatchObject({ vat: 0, total: 1150 });
  });
  it("the bill sends the net amount with 15 % VAT when there is VAT", () => {
    const a = subcontractorBill(1150, 1150, 15);
    const body = simpleBillBody({ contactId: 1, reference: "SUB-X", issueDate: "2026-11-20", status: "Draft", inventoryId: 1, expenseAccountId: 6, description: "x", ...a });
    expect(body.simple_bill.simple_bill_items_attributes[0]).toMatchObject({ total_amount: 1000, tax_id: TAX.vat15 });
  });
});

describe("#7 one delivery date everywhere", () => {
  it("the project page and the contract page use the same formula (start + days + accepted addenda days)", () => {
    expect(deliveryDate("2026-11-01", 10, 0)).toBe("2026-11-11");
    expect(deliveryDate("2026-11-25", 10, 5)).toBe("2026-12-10");
    const addenda = [{ status: "accepted" as const, extra_days: 3 }, { status: "sent" as const, extra_days: 9 }, { status: "accepted" as const, extra_days: 2 }];
    expect(deliveryWithAddenda("2026-11-25", 10, addenda)).toEqual({ date: deliveryDate("2026-11-25", 10, 5), extra: 5 });
  });
});

describe("#8 reissuing the client-page link", () => {
  it("before acceptance: the quote/contract message; after: follow the project; after the warranty: no reissue", () => {
    expect(portalLinkState("sent", null, "2026-11-23")).toEqual({ canIssue: true, message: "contractLink", warrantyEnded: false });
    expect(portalLinkState("accepted", null, "2026-11-23")).toEqual({ canIssue: true, message: "projectLink", warrantyEnded: false });
    expect(portalLinkState("accepted", "2026-11-23", "2026-11-23")).toEqual({ canIssue: true, message: "projectLink", warrantyEnded: false });
    expect(portalLinkState("accepted", "2026-11-22", "2026-11-23")).toEqual({ canIssue: false, message: "projectLink", warrantyEnded: true });
    expect(portalLinkState("cancelled", null, "2026-11-23").canIssue).toBe(false);
  });
});

describe("#9 the priced team drives the earliest start", () => {
  const teams = [
    { id: "a", name: "A", kind: "inhouse" as const, services: ["gypsum" as const], is_active: true, color: null },
    { id: "b", name: "B", kind: "inhouse" as const, services: ["gypsum" as const], is_active: true, color: null },
  ];
  const entries = [{ id: "e1", team_id: "b", contract_id: "x", kind: "work" as const, start: "2026-12-01", end: "2026-12-20" }];
  it("suggests the priced team's earliest free day (not another team's) and warns on its own clashes", () => {
    expect(suggestStart(teams as never, entries as never, "gypsum", "2026-12-01", 5)?.team.id).toBe("a");
    const s = suggestStart(teams as never, entries as never, "gypsum", "2026-12-01", 5, undefined, "b");
    expect(s?.team.id).toBe("b");
    expect(s?.date).toBe("2026-12-21");
    expect(anyTeamFree(teams as never, entries as never, "gypsum", spanOf("2026-12-02", 3), undefined, "b")).toBe(false);
    expect(anyTeamFree(teams as never, entries as never, "gypsum", spanOf("2026-12-02", 3))).toBe(true);
    // unknown / inactive team → the usual pool
    expect(suggestStart(teams as never, entries as never, "gypsum", "2026-12-01", 5, undefined, "gone")?.team.id).toBe("a");
  });
});

describe("G2 purchases from the quote's purchase list", () => {
  const line = (o: Partial<ListLine>): ListLine => ({ description: "x", colour: "", quantity: 4, unit: "pack", unit_price: 10, item: "new", product_id: null, general: true, ...o });
  it("subtracts what was already bought for the project (by stock item, else by catalogue product of a single pack size, never twice)", () => {
    const lines = [line({ description: "معجون", item: "i1", quantity: 10 }), line({ description: "دهان 18", product_id: "p1", quantity: 3 }), line({ description: "دهان 4", product_id: "p1", quantity: 2 }), line({ description: "برايمر", product_id: "p2", quantity: 3 }), line({ description: "شريط", quantity: 5 })];
    const bought = [
      { item_id: "i1", product_id: null, colour: null, unit: "pack", quantity: 4 },
      { item_id: "i9", product_id: "p1", colour: null, unit: "pack", quantity: 4 },
      { item_id: "i8", product_id: "p2", colour: null, unit: "pack", quantity: 4 },
    ];
    // two pack sizes of p1: a bought line can't tell which size it is → counted for neither (sizes never mix)
    expect(markBought(lines, bought).map((l) => [l.description, l.bought, l.remaining])).toEqual([
      ["معجون", 4, 6],
      ["دهان 18", 0, 3],
      ["دهان 4", 0, 2],
      ["برايمر", 3, 0],
      ["شريط", 0, 5],
    ]);
  });
  it("adds lines to what is there (AI-read lines stay); only a single blank row is replaced", () => {
    const blank = (r: { d: string }) => !r.d;
    expect(mergeRows([{ d: "" }], [{ d: "a" }], blank)).toEqual([{ d: "a" }]);
    expect(mergeRows([{ d: "من الفاتورة" }], [{ d: "a" }], blank)).toEqual([{ d: "من الفاتورة" }, { d: "a" }]);
    expect(mergeRows([{ d: "x" }, { d: "" }], [{ d: "a" }], blank)).toEqual([{ d: "x" }, { d: "a" }]);
  });
});

describe("G3 stock items linked to catalogue products", () => {
  it("a purchase line on an existing unlinked item links it to the line's product (once per item, never re-links)", () => {
    const items = [{ id: "i1", product_id: null }, { id: "i2", product_id: "p9" }, { id: "i3", product_id: null }];
    const lines = [
      { kind: "material" as const, item_id: "i1", product_id: "p1" },
      { kind: "material" as const, item_id: "i1", product_id: "p1" },
      { kind: "material" as const, item_id: "i2", product_id: "p1" },
      { kind: "material" as const, item_id: "i3", product_id: null },
      { kind: "expense" as const, item_id: null, product_id: "p2" },
    ];
    expect(itemsToLink(lines, items)).toEqual([{ id: "i1", product_id: "p1" }]);
  });
});

describe("#13 assistant links: only pages the asker can open, only numbers from the facts", () => {
  const facts = { projects: [{ contract: "C-2026-001" }], latePayments: [{ contract: "C-2026-002" }], pendingApprovals: [{ number: "Q-2026-010" }] };
  const links = ["/reports", "/purchases/costs", "/quotations/Q-2026-010", "/contracts/C-2026-001", "/projects/C-2026-002", "/projects/C-2026-999", "/invoices/INV-2026-001", "/team/payroll", "/maintenance", "/schedule", "/settings/qoyod"].map((href) => ({ label: href, href }));
  it("a finance user without costs/quotes/hr/projects sees only finance pages", () => {
    expect(assistantLinks(links, ["finance.view"], facts).map((l) => l.href)).toEqual(["/reports"]);
  });
  it("the owner sees every allowed page whose number is in the facts", () => {
    const all = ["finance.view", "costs.view", "quotes.view", "projects.view", "hr.view", "schedule.view", "purchases.view", "clients.view"];
    expect(assistantLinks(links, all, facts).map((l) => l.href)).toEqual(["/reports", "/purchases/costs", "/quotations/Q-2026-010", "/contracts/C-2026-001", "/projects/C-2026-002", "/team/payroll", "/maintenance", "/schedule"]);
  });
});

describe("a subcontractor's bill from his frozen voucher (piece 2b, Abdulaziz's C3)", () => {
  it("2,000 of which 560 carries VAT: 1,440 without VAT + 486.96 with 15 % = 2,000.00 exactly", async () => {
    const { subcontractorBill } = await import("@/lib/qoyod/payloads");
    const b = subcontractorBill(2000, 560, 15);
    expect(b).toEqual({ subtotal: 486.96, vat: 73.04, total: 2000, exempt: 1440 });
    const body = simpleBillBody({ contactId: 1, reference: "SUB-X", issueDate: "2026-12-10", status: "Draft", inventoryId: 1, expenseAccountId: 6, description: "x", ...b });
    expect(body.simple_bill.simple_bill_items_attributes).toEqual([
      expect.objectContaining({ total_amount: 486.96, tax_id: TAX.vat15 }),
      expect.objectContaining({ total_amount: 1440, tax_id: TAX.zero }),
    ]);
  });
  it("Qoyod's own 15 % on the net line + the rest without VAT = the voucher, whatever the amount", async () => {
    const { subcontractorBill } = await import("@/lib/qoyod/payloads");
    const halfUp = (x: number) => Math.round(Number((x * 100).toFixed(6))) / 100;
    for (const t of [1, 3000, 3900, 999.99, 1234.56, 6900, 0.07, 573.43, 100.01]) {
      const b = subcontractorBill(t, t, 15);
      // Qoyod's own VAT on the net line + the line without VAT = the voucher, to the halala
      expect(b.vat).toBe(halfUp(b.subtotal * 0.15));
      expect(halfUp(b.subtotal + b.vat + b.exempt)).toBe(t);
      // at most two halalas without VAT
      expect(b.exempt).toBeLessThanOrEqual(0.02);
    }
  });
  it("no VAT in the voucher, or the company not registered: one line without VAT", async () => {
    const { subcontractorBill } = await import("@/lib/qoyod/payloads");
    expect(subcontractorBill(750, 0, 15)).toEqual({ subtotal: 750, vat: 0, total: 750, exempt: 0 });
    expect(subcontractorBill(1150, 1150, 0)).toEqual({ subtotal: 1150, vat: 0, total: 1150, exempt: 0 });
  });
});

describe("a subcontractor voucher's bill keeps its part without VAT (Munira, round 2)", () => {
  it("2,000 with 560 taxable: two lines adding up to the payment", () => {
    const b = { reference: "sb:x", contactId: 1, issueDate: "2026-12-10", expenseAccountId: 6, description: "SP-1", ...subcontractorBill(2000, 560, 15) };
    const lines = billJobBody(b, { invoice_status: "Draft", inventoryId: 1 }).simple_bill.simple_bill_items_attributes;
    expect(lines).toHaveLength(2);
    const total = lines.reduce((a, l) => a + l.total_amount * (l.tax_id === TAX.vat15 ? 1.15 : 1), 0);
    expect(Math.round(total * 100) / 100).toBeCloseTo(2000, 1);
    expect(lines[1]).toMatchObject({ total_amount: 1440, tax_id: TAX.zero });
  });
});

describe("a subcontractor's bill carries his invoice's VAT to the halala (Munira, 2d round 5)", () => {
  const halfUp = (x: number) => Math.round(Number((x * 100).toFixed(6))) / 100;
  // [amount, taxable, his VAT]: lines rounded one by one (111.16, 204.14) and his system's 15% of the net (130.44)
  for (const [amount, taxable, vat] of [[852.16, 852.16, 111.16], [1000, 1000, 130.44], [1565.12, 1565.12, 204.14], [2800.12, 1565.12, 204.15], [3000, 3000, 391.3]] as const) {
    it(`${amount} (taxable ${taxable}) with ${vat}: Qoyod's own 15 % on each taxed line gives ${vat}, the total stays ${amount}`, async () => {
      const { subcontractorBill, simpleBillBody, TAX } = await import("@/lib/qoyod/payloads");
      const b = subcontractorBill(amount, taxable, 15, vat);
      const items = simpleBillBody({ contactId: 1, reference: "SUB-X", issueDate: "2026-12-10", status: "Draft", inventoryId: 1, expenseAccountId: 6, description: "x", ...b }).simple_bill.simple_bill_items_attributes;
      const taxed = items.filter((i) => i.tax_id === TAX.vat15).map((i) => i.total_amount);
      const zero = items.filter((i) => i.tax_id === TAX.zero).map((i) => i.total_amount);
      expect(halfUp(taxed.reduce((a, n) => a + halfUp(n * 0.15), 0))).toBe(vat);
      expect(halfUp(taxed.reduce((a, n) => a + n, 0) + vat + zero.reduce((a, n) => a + n, 0))).toBe(amount);
      expect(halfUp(zero.reduce((a, n) => a + n, 0))).toBe(halfUp(amount - taxable));
      expect(b.vat).toBe(vat);
    });
  }
});

describe("the bill's split covers any VAT the vouchers may carry (Munira, 2d round 6)", () => {
  const halfUp = (x: number) => Math.round(Number((x * 100).toFixed(6))) / 100;
  const check = async (amount: number, vat: number) => {
    const { subcontractorBill, simpleBillBody, TAX } = await import("@/lib/qoyod/payloads");
    const b = subcontractorBill(amount, amount, 15, vat);
    const items = simpleBillBody({ contactId: 1, reference: "SUB-X", issueDate: "2026-12-10", status: "Draft", inventoryId: 1, expenseAccountId: 6, description: "x", ...b }).simple_bill.simple_bill_items_attributes;
    const taxed = items.filter((i) => i.tax_id === TAX.vat15).map((i) => i.total_amount);
    expect(halfUp(taxed.reduce((a, n) => a + halfUp(n * 0.15), 0))).toBe(vat);
    expect(halfUp(taxed.reduce((a, n) => a + n, 0) + vat)).toBe(amount);
    expect(items.filter((i) => i.tax_id === TAX.zero)).toEqual([]);
  };
  it("ten work lines: 7,000.46 carries its lines' 913.13 (the whole figure is 913.10)", () => check(7000.46, 913.13));
  it("random vouchers of 1–60 work lines carry their lines' own VAT, whatever its rounding", async () => {
    let seed = 7;
    let checked = 0;
    const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let k = 0; k < 400; k++) {
      const n = 1 + Math.floor(rnd() * 60);
      let amount = 0;
      let vat = 0;
      for (let i = 0; i < n; i++) {
        const net = halfUp(12.35 * Math.round(rnd() * 900) / 10);
        const v = halfUp(net * 0.15);
        amount = halfUp(amount + net + v);
        vat = halfUp(vat + v);
      }
      // the database lets a voucher carry its lines' VAT up to 0.05 above the whole figure, any amount below it
      if (!(amount > 0) || vat - halfUp((amount * 15) / 115) > 0.05) continue;
      await check(amount, vat);
      checked++;
    }
    expect(checked).toBeGreaterThan(300);
  });
  it("a VAT no split can give is never sent as another figure: the bill refuses", async () => {
    const { subcontractorBill } = await import("@/lib/qoyod/payloads");
    expect(() => subcontractorBill(1000, 1000, 15, 140)).toThrow(/vat_split/);
  });
});
