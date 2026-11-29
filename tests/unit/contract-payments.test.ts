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
      [3, 0, 12000, true, true],
    ]);
    expect(r.totals).toEqual({ amount: 30000, paid: 13000, left: 17000 });
    // a draft / sent contract: nothing to record or request yet
    expect(contractPaymentRows([P({ status: "pending", requestable: true })], { accepted: false }).rows[0]).toMatchObject({ canRecord: false, canRequest: false });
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
