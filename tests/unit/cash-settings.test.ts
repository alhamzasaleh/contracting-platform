import { beforeEach, describe, expect, it, vi } from "vitest";

/** Saving the bank and box balances (owner, Nov 2026): the box both or neither, no day after today. */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/background", () => ({ runBackground: async () => {} }));
vi.mock("@/app/(app)/quotations/actions", () => ({ decideApproval: async () => ({ ok: true }) }));
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ organization: { id: "org" }, userId: "u1", permissions: new Set(["finance.manage", "finance.view"]) }),
  can: (s: { permissions: Set<string> }, p: string) => s.permissions.has(p),
}));
const saved: unknown[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => ({ upsert: (row: unknown) => { saved.push(row); return Promise.resolve({ error: null }); } }) }),
}));
beforeEach(() => { saved.length = 0; });

describe("saveCashSettings", () => {
  it("keeps the bank and the box with their days", async () => {
    const { saveCashSettings } = await import("@/app/(app)/reports/actions");
    expect(await saveCashSettings({ cash_balance: 50000, cash_balance_on: "2026-11-01", box_balance: 1200, box_balance_on: "2026-11-02", payday: 27 })).toMatchObject({ ok: true });
    expect(saved[0]).toEqual({ organization_id: "org", cash_balance: 50000, cash_balance_on: "2026-11-01", box_balance: 1200, box_balance_on: "2026-11-02", payday: 27 });
  });
  it("the box both or neither; no day after today", async () => {
    const { saveCashSettings } = await import("@/app/(app)/reports/actions");
    expect(await saveCashSettings({ cash_balance: 1, cash_balance_on: "2026-11-01", box_balance: 5, box_balance_on: null, payday: 27 })).toMatchObject({ ok: false });
    expect(await saveCashSettings({ cash_balance: 1, cash_balance_on: "2999-01-01", payday: 27 })).toEqual({ ok: false, error: "balanceFuture" });
    expect(saved).toEqual([]);
  });
});
