import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Registering for VAT (owner, Dec 2026; Munira's review): a contract made from a version priced
 * without VAT before the registration is never sent to the client nor reminded — the reminder of a
 * contract already sent changes no row, so no database trigger can stop it: the action must.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["host", "lastcoat.sa"]]) }));
vi.mock("@/lib/background", () => ({ runBackground: async () => {} }));
vi.mock("@/env", () => ({ publicEnv: () => ({ NEXT_PUBLIC_SITE_URL: "https://lastcoat.sa" }) }));
vi.mock("@/lib/data/contracts", () => ({ loadWarrantyDates: async () => ({ warrantyEnd: null, pageEnd: null }), loadBookingTeam: async () => null }));
const sent: unknown[] = [];
vi.mock("@/lib/whatsapp/send", () => ({ autoWhatsApp: async (...a: unknown[]) => (sent.push(a), true) }));
let vatSince: string | null = "2026-12-13T09:00:00Z";
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ organization: { id: "org", vat_since: vatSince, vat_number: "300000000000003" }, userId: "u1", role: "owner", permissions: new Set(["quotes.manage"]) }),
  can: (s: { permissions: Set<string> }, p: string) => s.permissions.has(p),
}));

let contract: Record<string, unknown> = {};
let version: Record<string, unknown> = {};
const rpcCalls: string[] = [];
function table(name: string) {
  const b = {
    select: () => b, eq: () => b, is: () => b, gt: () => b, limit: () => b, order: () => b, neq: () => b,
    update: () => b,
    maybeSingle: async () => ({ data: name === "contracts" ? contract : name === "quote_versions" ? version : null, error: null }),
    then: (res: (v: unknown) => unknown) =>
      Promise.resolve(name === "client_portal_links" ? { data: [{ id: "l1", wa_sent_at: "2026-12-10T10:00:00Z" }], error: null } : { data: [], error: null, count: 1 }).then(res),
  };
  return b;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: table, rpc: async (fn: string) => (rpcCalls.push(fn), { data: "x", error: null }) }),
}));

const ID = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  sent.length = 0;
  rpcCalls.length = 0;
  vatSince = "2026-12-13T09:00:00Z";
  version = { created_at: "2026-12-10T10:00:00Z", vat_percent: 0 };
  contract = { id: ID, number: "C-2026-012", title: "فيلا", service: "interior", status: "sent", start_date: "2026-12-20", duration_days: 20, warranty_months: 6, quote_id: "q1", quote_version: 1, clients: { name: "أبو فهد", phone: "966511119999" } };
});

describe("sendContract once the company registered for VAT", async () => {
  const { sendContract } = await import("@/app/(app)/contracts/actions");

  it("a sent contract priced before: no reminder, no new link", async () => {
    expect(await sendContract({ id: ID })).toEqual({ ok: false, error: "contractBeforeVat" });
    expect(await sendContract({ id: ID, renew: true })).toEqual({ ok: false, error: "contractBeforeVat" });
    expect(sent).toHaveLength(0);
    expect(rpcCalls).toHaveLength(0);
  });

  it("a draft contract priced before: not sent", async () => {
    contract.status = "draft";
    expect(await sendContract({ id: ID })).toEqual({ ok: false, error: "contractBeforeVat" });
    expect(sent).toHaveLength(0);
  });

  it("a signed contract, a version with VAT, or no registration: goes on", async () => {
    contract.status = "accepted";
    expect(await sendContract({ id: ID })).not.toEqual({ ok: false, error: "contractBeforeVat" });
    contract.status = "sent";
    version = { created_at: "2026-12-13T10:00:00Z", vat_percent: 15 };
    expect(await sendContract({ id: ID })).toMatchObject({ ok: true });
    expect(sent).toHaveLength(1);
    version = { created_at: "2026-12-10T10:00:00Z", vat_percent: 0 };
    vatSince = null;
    expect(await sendContract({ id: ID })).not.toEqual({ ok: false, error: "contractBeforeVat" });
  });
});
