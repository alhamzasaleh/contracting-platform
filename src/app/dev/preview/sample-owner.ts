import type { OwnerAccountData } from "@/lib/data/owner-account";
import type { OwnerMove } from "@/lib/finance/owner-account";

/*
 * «جاري المالك» preview (piece 5د-1): Abdulaziz's fixed example, criteria 1–6 — typed balances at the end of
 * 01/12/2026: bank 85,000.00, box 3,200.00; today 17/12/2026.
 */
const mv = (number: string, kind: OwnerMove["kind"], account: OwnerMove["account"], amount: number, moved_on: string, extra: Partial<OwnerMove> = {}): OwnerMove => ({
  id: number, number, kind, account, amount, moved_on, reference: null, note: null, due_on: null, status: "live", cancel_reason: null, created_at: `${moved_on}T09:00:00Z`, ...extra,
});

export const SAMPLE_OWNER: OwnerAccountData = {
  today: "2026-12-17",
  moves: [
    mv("OD-2026-001", "drawing", "bank", 20000, "2026-12-03", { note: "مصروف البيت لشهر ديسمبر" }),
    mv("OD-2026-002", "advance", "cash", 2000, "2026-12-05"),
    mv("OD-2026-003", "advance", "bank", 10000, "2026-12-08", { due_on: "2027-01-31", reference: "FT-55120" }),
    mv("OD-2026-004", "repay", "bank", 4000, "2026-12-14"),
    mv("OD-2026-005", "deposit", "bank", 30000, "2026-12-16", { note: "تمويل دفعة المورد" }),
  ],
  // 85,000 − 20,000 − 10,000 + 4,000 + 30,000; 3,200 − 2,000
  bank: { now: 89000, on: "2026-12-01" },
  box: { now: 1200, on: "2026-12-01" },
};

/** a voucher cancelled with its reason (Sara, 5د-1: the struck line had no preview) */
export const SAMPLE_OWNER_CANCELLED: OwnerAccountData = {
  ...SAMPLE_OWNER,
  moves: [
    ...SAMPLE_OWNER.moves,
    mv("OD-2026-006", "drawing", "bank", 5000, "2026-12-16", { status: "cancelled", cancel_reason: "انسجّل مرتين" }),
  ],
};

/** nothing recorded yet and no balance typed (Sara, 5د-1) */
export const SAMPLE_OWNER_EMPTY: OwnerAccountData = { today: "2026-12-17", moves: [], bank: null, box: null };
