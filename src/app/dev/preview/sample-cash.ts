import type { CashTransfersData } from "@/lib/data/cash-transfers";
import type { CashTransfer } from "@/lib/finance/cash-transfer";

/*
 * «النقدية» preview (cash sheet piece 1): Abdulaziz's example A — balances written for the end of 01/12/2026:
 * bank 80,000.00, box 3,000.00; TR-2026-001 draws 5,000 into the box on 03/12 → bank 75,000 / box 8,000; a 350
 * site expense from the box later → box 7,650, cash total 82,650. Today 18/12/2026.
 */
const tr = (number: string, direction: CashTransfer["direction"], amount: number, moved_on: string, reason: string, extra: Partial<CashTransfer> = {}): CashTransfer => ({
  id: number, number, direction, amount, moved_on, reason, reference: null, status: "live", cancel_reason: null, created_at: `${moved_on}T09:00:00Z`, ...extra,
});

export const SAMPLE_CASH: CashTransfersData = {
  today: "2026-12-18",
  transfers: [tr("TR-2026-001", "to_cash", 5000, "2026-12-03", "سحب نقد لمصاريف الموقع وتعبئة العهد", { reference: "CHQ-004512" })],
  bank: { now: 75000, on: "2026-12-01" },
  box: { now: 7650, on: "2026-12-01" },
  canRecord: true,
  canCancel: true,
};

/** a deposit into the bank and a voucher cancelled with its reason (the list's struck line) */
export const SAMPLE_CASH_MORE: CashTransfersData = {
  ...SAMPLE_CASH,
  transfers: [
    tr("TR-2026-003", "to_cash", 1500, "2026-12-16", "سحب مكرر", { status: "cancelled", cancel_reason: "انسجّل مرتين" }),
    tr("TR-2026-002", "to_bank", 4000, "2026-12-14", "إيداع نقد استلمناه من عميل", { reference: "DEP-88123" }),
    ...SAMPLE_CASH.transfers,
  ],
  bank: { now: 79000, on: "2026-12-01" },
  box: { now: 3650, on: "2026-12-01" },
};

/** nothing recorded and no balance written */
export const SAMPLE_CASH_EMPTY: CashTransfersData = { ...SAMPLE_CASH, transfers: [], bank: null, box: null };
