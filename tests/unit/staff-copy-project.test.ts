import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The staff copies of the subcontractor's statement / voucher and the partner's voucher name the
 * project next to the client (owner, Dec 2026: «عشان يفرقون» — one client, two projects), read
 * from the contract's own title; without a title the client alone.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));

let TABLES: Record<string, unknown[]> = {};
const selects: Record<string, string[]> = {};
function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const op of ["eq", "neq", "in", "is", "order", "limit", "lte", "gt"]) b[op] = () => b;
  b.select = (cols: string) => { (selects[table] ??= []).push(cols); return b; };
  b.maybeSingle = () => Promise.resolve({ data: (TABLES[table] ?? [])[0] ?? null, error: null });
  b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve({ data: TABLES[table] ?? [], error: null }).then(res, rej);
  return b;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: (t: string) => builder(t), rpc: () => Promise.resolve({ data: [], error: null }) }),
}));
vi.mock("@/lib/auth/session", () => ({ can: () => true }));
const session = { organization: { id: "org", name: "Org" }, userId: "u1", permissions: new Set<string>(), isOwner: true } as never;

const CONTRACT = { id: "k", number: "C-2026-004", client_id: "cl", title: "فلة الدكتور خالد" };
beforeEach(() => {
  for (const k of Object.keys(selects)) delete selects[k];
  TABLES = {
    subcontractors: [{ id: "s", number: "SC-2026-001", name: "أبو فهد", phone: null, iban: null, vat_number: null, subcontractor_id: "s" }],
    subcontractor_agreements: [{ id: "g", contract_id: "k", subcontractor_id: "s", scope: "جبس", basis: "lump", rate: 1000, quantity_m2: null }],
    subcontractor_work: [],
    subcontractor_payments: [{ agreement_id: "g", number: "SP-2026-001", paid_on: "2026-12-01", amount: 500, method: "bank", reference: null, note: null }],
    contracts: [CONTRACT],
    clients: [{ id: "cl", name: "خالد العتيبي" }],
    commission_payments: [{ number: "PV-2026-001", paid_on: "2026-12-01", amount: 100, method: "bank", reference: null, note: null, commission_id: "c", marketer_id: "m", contract_id: "k", base: 1000, percent: 10, paid_before: 0 }],
    marketer_commissions: [{ base: 1000, percent: 10 }],
    marketers: [{ number: "MK-2026-001", name: "سعد", iban: null }],
  };
});

const label = "خالد العتيبي · فلة الدكتور خالد";

describe("staff copies name the project", () => {
  it("the subcontractor's statement", async () => {
    const { loadSubStatement } = await import("@/lib/data/subcontractors");
    const d = await loadSubStatement(session, "SC-2026-001");
    expect(d.agreements[0].client).toBe(label);
    expect(selects.contracts.join()).toContain("title");
  });

  it("the subcontractor's voucher", async () => {
    const { loadSubVoucher } = await import("@/lib/data/subcontractors");
    expect((await loadSubVoucher(session, "SP-2026-001")).agreement.client).toBe(label);
  });

  it("the partner's voucher", async () => {
    const { loadPaymentVoucher } = await import("@/lib/data/marketers");
    expect((await loadPaymentVoucher(session, "PV-2026-001")).contract.client).toBe(label);
  });

  it("without a title: the client alone", async () => {
    TABLES.contracts = [{ ...CONTRACT, title: null }];
    const { loadSubVoucher } = await import("@/lib/data/subcontractors");
    expect((await loadSubVoucher(session, "SP-2026-001")).agreement.client).toBe("خالد العتيبي");
  });
});
