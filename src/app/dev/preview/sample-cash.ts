import type { CashTransfersData } from "@/lib/data/cash-transfers";
import type { CashView } from "@/lib/data/finance";
import type { CashMoveKind } from "@/lib/finance/cash";
import type { CashTransfer } from "@/lib/finance/cash-transfer";

/*
 * «النقدية» preview (cash sheet piece 1): Abdulaziz's example A — balances written for the end of 01/12/2026:
 * bank 80,000.00, box 3,000.00; TR-2026-001 draws 5,000 into the box on 03/12 → bank 75,000 / box 8,000; a 350
 * site expense from the box later → box 7,650, cash total 82,650. Today 18/12/2026.
 */
const tr = (number: string, direction: CashTransfer["direction"], amount: number, moved_on: string, reason: string, extra: Partial<CashTransfer> = {}): CashTransfer => ({
  id: number, number, direction, amount, moved_on, reason, reference: null, status: "live", cancel_reason: null, cancelled_at: null, created_at: `${moved_on}T09:00:00Z`, ...extra,
});

type Mv = [day: string, amount: number, kind: CashMoveKind, number: string | null, href: string | null];
const side = (account: "bank" | "cash", opening: number, rows: Mv[]): CashView => {
  const inflow = rows.filter((r) => r[1] > 0).reduce((a, r) => a + r[1], 0);
  const outflow = rows.filter((r) => r[1] < 0).reduce((a, r) => a - r[1], 0);
  return {
    opening, on: "2026-12-01", inflow, outflow, now: opening + inflow - outflow, more: 0,
    moves: rows.map(([day, amount, kind, number, href]) => ({ day, amount, kind, number, account, href })),
  };
};
const TR1 = "/print/cash-transfers/TR-2026-001";

export const SAMPLE_CASH: CashTransfersData = {
  today: "2026-12-18",
  transfers: [tr("TR-2026-001", "to_cash", 5000, "2026-12-03", "سحب نقد لمصاريف الموقع اليومية", { reference: "CHQ-004512" })],
  bank: side("bank", 80000, [["2026-12-03", -5000, "transfer", "TR-2026-001", TR1]]),
  box: side("cash", 3000, [
    ["2026-12-09", -350, "purchase", "PO-2026-014", "/purchases/PO-2026-014"],
    ["2026-12-03", 5000, "transfer", "TR-2026-001", TR1],
  ]),
  custody: null,
  pettyHref: "/purchases/petty-cash",
  canRecord: true,
  canCancel: true,
  canWriteBalance: true,
};

/** a deposit into the bank and a voucher cancelled with its reason (the list's struck line) */
export const SAMPLE_CASH_MORE: CashTransfersData = {
  ...SAMPLE_CASH,
  // staff custody apart from the box (cash sheet piece 2): Ahmed has 1,150 in hand, Saad fronted 200
  custody: { holders: [{ id: "a1", name: "أحمد سالم", balance: 1150 }, { id: "a2", name: "سعد الحربي", balance: -200 }], held: 1150, owed: 200, split: null, href: "/purchases/petty-cash" },
  transfers: [
    tr("TR-2026-003", "to_cash", 1500, "2026-12-16", "سحب لمصاريف الأسبوع", { status: "cancelled", cancel_reason: "انسجّل مرتين", cancelled_at: "2026-12-17T08:00:00Z" }),
    tr("TR-2026-002", "to_bank", 4000, "2026-12-14", "إيداع نقد استلمناه من عميل", { reference: "DEP-88123" }),
    ...SAMPLE_CASH.transfers,
  ],
  bank: side("bank", 80000, [
    ["2026-12-14", 4000, "transfer", "TR-2026-002", "/print/cash-transfers/TR-2026-002"],
    ["2026-12-03", -5000, "transfer", "TR-2026-001", TR1],
  ]),
  box: side("cash", 3000, [
    ["2026-12-14", -4000, "transfer", "TR-2026-002", "/print/cash-transfers/TR-2026-002"],
    ["2026-12-09", -350, "purchase", "PO-2026-014", "/purchases/PO-2026-014"],
    ["2026-12-03", 5000, "transfer", "TR-2026-001", TR1],
  ]),
};

/** nothing recorded and no balance written */
export const SAMPLE_CASH_EMPTY: CashTransfersData = { ...SAMPLE_CASH, transfers: [], bank: null, box: null };

/** a bank balance written, the box never (Munira: what enters the box isn't in the cash total yet) */
export const SAMPLE_CASH_NO_BOX: CashTransfersData = { ...SAMPLE_CASH, box: null };

/**
 * Example B (cash sheet piece 2): the box figure 4,200 was written before the split, with Ahmed's 1,200 of custody
 * counted in it → the box shows 4,200 written, − 1,200 separated, = 3,000; Ahmed has 1,600 in hand now.
 */
export const SAMPLE_CASH_SPLIT: CashTransfersData = {
  ...SAMPLE_CASH,
  transfers: [],
  bank: side("bank", 80000, [["2026-12-06", -1000, "petty_topup", null, "/purchases/petty-cash"]]),
  box: { ...side("cash", 4200, []), now: 3000, split: 1200 },
  custody: { holders: [{ id: "a1", name: "أحمد سالم", balance: 1600 }], held: 1600, owed: 0, split: 1200, href: "/purchases/petty-cash" },
};
