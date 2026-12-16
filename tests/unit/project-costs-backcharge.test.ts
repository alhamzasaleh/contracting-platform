import { beforeEach, describe, expect, it, vi } from "vitest";

/** loadProjectCosts reads repair deductions only where his work is read (piece 4هـ-2, bug-hunter #5). */
vi.mock("server-only", () => ({}));
const tables: string[] = [];
function builder(table: string) {
  tables.push(table);
  const b: Record<string, unknown> = {};
  for (const op of ["select", "eq", "neq", "in", "is", "not", "gt", "order", "limit"]) b[op] = () => b;
  b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res, rej);
  return b;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: (t: string) => builder(t), rpc: () => builder("rpc") }),
}));
vi.mock("@/lib/auth/session", () => ({ can: (s: { permissions: Set<string> }, p: string) => s.permissions.has(p) }));

const session = (perms: string[]) => ({ organization: { id: "org", name: "Org", vat_number: null }, userId: "u1", permissions: new Set(perms) }) as never;

beforeEach(() => { tables.length = 0; });

describe("repair deductions on the project's cost", () => {
  it("finance.view + costs.view without purchases.view: not read", async () => {
    const { loadProjectCosts } = await import("@/lib/data/purchases");
    await loadProjectCosts(session(["finance.view", "costs.view"]));
    expect(tables).not.toContain("subcontractor_backcharges");
  });
  it("purchases.view + costs.view: read", async () => {
    const { loadProjectCosts } = await import("@/lib/data/purchases");
    await loadProjectCosts(session(["purchases.view", "costs.view"]));
    expect(tables).toContain("subcontractor_backcharges");
  });
});
