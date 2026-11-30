import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Linked pages, batch 2 — the permission each new link needs is checked where the data is loaded:
 * a viewer without it gets no link (never a link to a page that refuses him).
 */
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("@/lib/ai/invoice", () => ({ aiConfigured: () => false }));
vi.mock("@/lib/geo-pins", () => ({ readPendingPins: async () => new Map() }));
vi.mock("@/lib/data/engine", () => ({ loadProductLines: async () => ({ lines: [] }) }));
vi.mock("@/lib/data/marketers", () => ({ loadMarketerChoices: async () => [] }));

let TABLES: Record<string, Record<string, unknown>[]> = {};
const queried: string[] = [];
function builder(table: string) {
  queried.push(table);
  const b: Record<string, unknown> = {};
  for (const op of ["select", "eq", "neq", "in", "is", "gt", "gte", "lte", "order", "limit", "or"]) b[op] = () => b;
  b.maybeSingle = () => Promise.resolve({ data: (TABLES[table] ?? [])[0] ?? null, error: null });
  b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve({ data: TABLES[table] ?? [], error: null, count: (TABLES[table] ?? []).length }).then(res, rej);
  return b;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: (t: string) => builder(t), rpc: () => Promise.resolve({ data: [], error: null }) }),
}));
vi.mock("@/lib/auth/session", () => ({ can: (s: { permissions: Set<string> }, p: string) => s.permissions.has(p) }));
const as = (...perms: string[]) => ({ organization: { id: "org", name: "Org", vat_number: null }, userId: "u1", profile: { locale: "ar" }, role: "supervisor", permissions: new Set(perms) }) as never;

beforeEach(() => {
  queried.length = 0;
  TABLES = {
    surveys: [{ id: "sv", number: "SV-2026-001", title: null, mode: "rooms", visit_date: null, totals: {}, facades: null, client_id: "c1", latitude: null }],
    clients: [{ id: "c1", number: "CL-2026-001", name: "عميل", pin_pending: false, latitude: null, longitude: null }],
    quotes: [{ number: "Q-2026-001", service: "gypsum", status: "issued", client_decision: null }],
    suppliers: [{ id: "s1", number: "SU-2026-001", name: "مورد", contact_name: null, phone: null, vat_number: null, city: null, notes: null, is_active: true }],
    purchases: [{ total: 100, status: "recorded", paid_on: null }],
  };
});

describe("survey: its quotes need quotes.view", () => {
  it("with quotes.view the quotes come; without it they're never asked for", async () => {
    const { loadSurvey } = await import("@/lib/data/clients");
    expect((await loadSurvey(as("clients.view", "quotes.view"), "CL-2026-001", "SV-2026-001")).builtQuotes).toHaveLength(1);
    queried.length = 0;
    const d = await loadSurvey(as("clients.view"), "CL-2026-001", "SV-2026-001");
    expect(d.builtQuotes).toBeUndefined();
    expect(queried).not.toContain("quotes");
  });
});

describe("supplier page: his purchases need purchases.view", () => {
  it("purchases.view → count and owed; without it → nothing", async () => {
    const { loadSupplierPage } = await import("@/lib/data/supplier-prices");
    expect((await loadSupplierPage(as("catalogue.view", "purchases.view"), "SU-2026-001")).purchases).toEqual({ count: 1, unpaidCount: 1, unpaidTotal: 100 });
    queried.length = 0;
    expect((await loadSupplierPage(as("catalogue.view"), "SU-2026-001")).purchases).toBeNull();
    expect(queried).not.toContain("purchases");
  });
});

describe("schedule: where a project opens follows the viewer's permissions", () => {
  it("quotes.view → contract; projects.view → project page", async () => {
    const { loadSchedule } = await import("@/lib/data/schedule");
    expect((await loadSchedule(as("schedule.view", "quotes.view"))).links).toEqual({ contracts: true, projects: false });
    expect((await loadSchedule(as("schedule.view", "projects.view"))).links).toEqual({ contracts: false, projects: true });
  });
});
