import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * «مدفوعة الآن» (owner, Nov 2026): recording a supplier invoice that was paid on the spot records its
 * payment in the same step — finance.manage only, never on a draft; a purchase waiting for approval
 * is paid once approved (said, not lost); a refused payment leaves the purchase recorded and says so.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/background", () => ({ runBackground: async () => {} }));
vi.mock("@/lib/ai/invoice", () => ({ readInvoice: async () => ({ ok: false, error: "aiNotConfigured" }), aiConfigured: () => false }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => "ok" }));
vi.mock("@/lib/data/purchases", () => ({ loadInvoiceRefs: async () => ({ items: [], products: [] }) }));

let perms = new Set<string>();
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ organization: { id: "00000000-0000-4000-8000-000000000001" }, userId: "u1", permissions: perms }),
  can: (s: { permissions: Set<string> }, p: string) => s.permissions.has(p),
}));
let submitStatus = "recorded";
let submitError: { code: string; message: string } | null = null;
const calls: { table?: string; op?: string; rpc?: string; args?: unknown }[] = [];
function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const op of ["select", "eq", "is", "in", "update", "delete", "maybeSingle"]) b[op] = () => { if (op === "update" || op === "delete") calls.push({ table, op }); return b; };
  b.insert = () => { calls.push({ table, op: "insert" }); return b; };
  b.single = () => Promise.resolve({ data: { id: "00000000-0000-4000-8000-0000000000aa", number: "PO-2026-009" }, error: null });
  b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(res);
  return b;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder(t),
    rpc: (name: string, args: unknown) => {
      calls.push({ rpc: name, args });
      if (name === "submit_purchase" || name === "submit_purchase_paid") return Promise.resolve({ data: submitError ? null : submitStatus, error: submitError });
      return Promise.resolve({ data: null, error: null });
    },
  }),
}));

const base = {
  supplier_id: null, supplier_name: "مورد", supplier_vat: null, invoice_number: "1", invoice_date: "2026-11-29", contract_id: null, vat: 0, notes: null,
  attachment_path: null, ai_extracted: false, ai_flags: [],
  lines: [{ kind: "expense", item_id: null, new_item: null, description: "نقل", colour: null, quantity: 1, unit: "pcs", unit_price: 50 }],
};
beforeEach(() => {
  calls.length = 0;
  perms = new Set(["purchases.manage", "finance.manage"]);
  submitStatus = "recorded";
  submitError = null;
});

describe("savePurchase with «مدفوعة الآن»", () => {
  it("records and pays in one database step (date and bank / cash as chosen)", async () => {
    const { savePurchase } = await import("@/app/(app)/purchases/actions");
    const r = await savePurchase({ ...base, submit: true, paid_now: { date: "2026-11-29", from: "cash" } });
    expect(r).toEqual({ ok: true, data: { number: "PO-2026-009", status: "recorded" } });
    const rpcs = calls.filter((c) => c.rpc);
    expect(rpcs).toEqual([{ rpc: "submit_purchase_paid", args: { p_id: "00000000-0000-4000-8000-0000000000aa", p_date: "2026-11-29", p_from: "cash" } }]);
  });
  it("without finance.manage nothing is saved", async () => {
    perms = new Set(["purchases.manage"]);
    const { savePurchase } = await import("@/app/(app)/purchases/actions");
    expect(await savePurchase({ ...base, submit: true, paid_now: { date: "2026-11-29", from: "bank" } })).toEqual({ ok: false, error: "noAccess" });
    expect(calls).toEqual([]);
  });
  it("a draft can't be paid", async () => {
    const { savePurchase } = await import("@/app/(app)/purchases/actions");
    expect(await savePurchase({ ...base, submit: false, paid_now: { date: "2026-11-29", from: "bank" } })).toMatchObject({ ok: false, error: "invalid" });
    expect(calls).toEqual([]);
  });
  it("waiting for approval: the database keeps the choice (pending_approval, as the database answers)", async () => {
    submitStatus = "pending_approval";
    const { savePurchase } = await import("@/app/(app)/purchases/actions");
    expect(await savePurchase({ ...base, submit: true, paid_now: { date: "2026-11-29", from: "bank" } })).toEqual({ ok: true, data: { number: "PO-2026-009", status: "pending_approval" } });
  });
  it("a day after today, before the invoice, or without an invoice date is refused before anything is saved (no orphan draft)", async () => {
    const { savePurchase } = await import("@/app/(app)/purchases/actions");
    for (const [date, invoice] of [["2099-01-01", "2026-11-01"], ["2026-11-01", "2026-11-20"], ["2026-11-20", null]] as const) {
      const r = await savePurchase({ ...base, invoice_date: invoice, submit: true, paid_now: { date, from: "bank" } });
      expect(r).toEqual({ ok: false, error: invoice ? "payDateInvalid" : "payNeedsInvoiceDate" });
    }
    expect(calls).toEqual([]);
  });
  it("without it, the usual submit", async () => {
    const { savePurchase } = await import("@/app/(app)/purchases/actions");
    expect(await savePurchase({ ...base, submit: true })).toEqual({ ok: true, data: { number: "PO-2026-009", status: "recorded" } });
    expect(calls.filter((c) => c.rpc).map((c) => c.rpc)).toEqual(["submit_purchase"]);
  });
});
