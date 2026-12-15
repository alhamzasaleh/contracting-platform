import { describe, expect, it } from "vitest";
import { contractPaymentRows } from "@/lib/contracts";

/** The contract page's payments card (owner, Nov 2026): every payment with its state, what was received and what's left. */
const P = (o: Partial<Parameters<typeof contractPaymentRows>[0][number]>) => ({ seq: 1, id: "p1", label: "عند التوقيع", amount: 10000, status: "pending", paid_amount: 0, kind: "schedule" as const, ...o });

describe("contract payments card", () => {
  it("received / left per payment and in total; a recorded receipt is offered only on an accepted contract and not once paid", () => {
    const r = contractPaymentRows(
      [
        P({ seq: 1, id: "a", status: "paid", paid_amount: 10000 }),
        P({ seq: 2, id: "b", status: "requested", amount: 8000, paid_amount: 3000 }),
        P({ seq: 3, id: "c", status: "pending", amount: 12000, requestable: true }),
      ],
      { accepted: true },
    );
    expect(r.rows.map((x) => [x.seq, x.paid, x.left, x.canRecord, x.canRequest])).toEqual([
      [1, 10000, 0, false, false],
      [2, 3000, 5000, true, false],
      // the second isn't paid yet: the third waits (payments are recorded in order)
      [3, 0, 12000, false, true],
    ]);
    expect(r.totals).toEqual({ amount: 30000, paid: 13000, left: 17000 });
    // a draft / sent contract: nothing to record or request yet
    expect(contractPaymentRows([P({ status: "pending", requestable: true })], { accepted: false }).rows[0]).toMatchObject({ canRecord: false, canRequest: false });
  });
  it("payments are recorded in order: only the first schedule payment with something left; settlements and additional works aside", () => {
    const r = contractPaymentRows(
      [
        P({ seq: 1, id: "a", status: "requested", amount: 3000, paid_amount: 1000 }),
        P({ seq: 2, id: "b", status: "pending", amount: 3000 }),
        P({ seq: 3, id: "c", status: "pending", amount: 0 }),
        P({ seq: 4, id: "d", kind: "measurement", status: "requested", amount: 500 }),
        P({ seq: 1000, id: "ad:x", status: "requested", amount: 800, kind: undefined }),
      ],
      { accepted: true },
    );
    expect(r.rows.map((x) => [x.id, x.canRecord, x.waitsFor])).toEqual([
      ["a", true, null],
      ["b", false, 1],
      ["c", false, null],
      ["d", true, null],
      ["ad:x", true, null],
    ]);
    // the first paid in full → the second opens
    const r2 = contractPaymentRows([P({ seq: 1, id: "a", status: "paid", amount: 3000, paid_amount: 3000 }), P({ seq: 2, id: "b", status: "pending", amount: 3000 })], { accepted: true });
    expect(r2.rows[1]).toMatchObject({ canRecord: true, waitsFor: null });
  });
  it("a settlement payment shows only when it carries an amount; a payment reduced to nothing by a measurement sheet is settled", () => {
    const r = contractPaymentRows(
      [P({ seq: 1, id: "a", amount: 0, kind: "measurement" }), P({ seq: 2, id: "b", amount: 0, status: "paid", paid_amount: 0 }), P({ seq: 3, id: "c", amount: 1500, kind: "measurement", status: "requested" })],
      { accepted: true },
    );
    expect(r.rows.map((x) => x.seq)).toEqual([2, 3]);
    expect(r.rows[0]).toMatchObject({ left: 0, canRecord: false });
  });
});

import { filterPurchases } from "@/lib/purchases";
describe("purchases list filters", () => {
  const L = [
    { id: "1", total: 100, unpaid: true, project: { number: "C-2026-001" } },
    { id: "2", total: 50, unpaid: false, project: { number: "C-2026-001" } },
    { id: "3", total: 70, unpaid: true, project: null },
  ];
  it("unpaid to the supplier, one project, and what is owed", () => {
    expect(filterPurchases(L, { unpaid: true }).rows.map((x) => x.id)).toEqual(["1", "3"]);
    expect(filterPurchases(L, { project: "C-2026-001" })).toMatchObject({ unpaidCount: 1, unpaidTotal: 100 });
    expect(filterPurchases(L, {})).toMatchObject({ unpaidCount: 2, unpaidTotal: 170 });
  });
});

import { portalHeadline } from "@/lib/contracts";
describe("the client page's headline numbers", () => {
  it("value after accepted additional works and signed measurement sheets; delivery after their days — the same as the receipt vouchers and the project page", () => {
    const h = portalHeadline(
      { total: 50000, start_date: "2026-12-01", duration_days: 30 },
      [{ status: "accepted", total: 10000, extra_days: 5 }, { status: "sent", total: 4000, extra_days: 3 }],
      [{ status: "approved", diff_total: 2000 }, { status: "sent", diff_total: 900 }],
    );
    expect(h).toEqual({ value: 62000, original: 50000, changed: true, delivery: "2027-01-05", extraDays: 5 });
    expect(portalHeadline({ total: 50000, start_date: "2026-12-01", duration_days: 30 }, [], [])).toMatchObject({ value: 50000, changed: false, delivery: "2026-12-31" });
  });
});

import { safeLink } from "@/lib/notifications";
import { supplierOwed } from "@/lib/finance";
describe("push notification links", () => {
  it("open an in-app page with its #section; anything else opens home", () => {
    expect(safeLink("/contracts/C-2026-001#payments")).toBe("/contracts/C-2026-001#payments");
    expect(safeLink("/reports")).toBe("/reports");
    expect(safeLink("//evil.example")).toBe("/dashboard");
    expect(safeLink("https://evil.example")).toBe("/dashboard");
    expect(safeLink("/x#<script>")).toBe("/dashboard");
  });
});
describe("unpaid supplier invoices in the cash flow", () => {
  it("only those recorded on or after the bank balance's date (earlier ones are in the balance)", () => {
    const rows = [
      { number: "PO-1", total: 100, status: "recorded", recorded_at: "2026-11-01T08:00:00Z" },
      { number: "PO-2", total: 50, status: "recorded", recorded_at: "2026-11-20T08:00:00Z" },
      { number: "PO-3", total: 70, status: "pending_approval", recorded_at: null },
    ];
    // the balances follow recorded payments now: an unpaid invoice is owed whenever it was recorded
    expect(supplierOwed(rows).map((x) => x.label)).toEqual(["PO-1", "PO-2"]);
  });
});

import { addendumPaymentRows } from "@/lib/contracts";
describe("additional works on the payments card", () => {
  it("each accepted one is its own row (recorded as ad:<id>), an old paid one counts in full; others don't show", () => {
    const rows = addendumPaymentRows([
      { id: "x", number: "AD-2026-001", title: "بيت إنارة", total: 1800, status: "accepted", payment_status: "requested", paid_amount: 800 },
      { id: "y", number: "AD-2026-002", title: "سقف", total: 1400, status: "sent", payment_status: "pending" },
      { id: "z", number: "AD-2026-003", title: "قديم", total: 500, status: "accepted", payment_status: "paid" },
    ]);
    expect(rows.map((r) => [r.id, r.paid_amount])).toEqual([["ad:x", 800], ["ad:z", 500]]);
    const t = contractPaymentRows([P({ status: "paid", paid_amount: 10000 }), ...rows], { accepted: true });
    expect(t.totals).toEqual({ amount: 12300, paid: 11300, left: 1000 });
    expect(t.rows.find((r) => r.id === "ad:x")).toMatchObject({ canRecord: true, canRequest: false, left: 1000 });
  });
});

import { moneySummary } from "@/lib/contracts";
/** «المال باختصار» (owner, Dec 2026): one value, received and left everywhere in the project file. */
describe("money summary", () => {
  const C = { total: 20000, start_date: "2026-12-01", duration_days: 10 };
  it("value = contract + accepted additional works + signed measurement sheets; received / left over the contract's and the works' payments", () => {
    const s = moneySummary(
      C,
      [P({ seq: 1, id: "a", amount: 12000, status: "paid", paid_amount: 12000 }), P({ seq: 2, id: "b", amount: 8000, status: "requested", paid_amount: 2000 })],
      [
        { id: "x", number: "AD-2026-001", title: "سقف إضافي", total: 3000, status: "accepted", payment_status: "requested", paid_amount: 1000, extra_days: 2 },
        { id: "y", number: "AD-2026-002", title: "لم يقبل", total: 9000, status: "sent", payment_status: "pending", paid_amount: 0, extra_days: 0 },
      ],
      [{ status: "approved", diff_total: 500 }, { status: "sent", diff_total: 900 }],
      true,
    );
    expect(s).toMatchObject({ value: 23500, original: 20000, changed: true, received: 15000, left: 8000 });
  });
  it("before acceptance nothing is received and the whole value is left", () => {
    const s = moneySummary(C, [P({ seq: 1, id: "a", amount: 20000 })], [], [], false);
    expect(s).toMatchObject({ value: 20000, changed: false, received: 0, left: 20000 });
  });
});
