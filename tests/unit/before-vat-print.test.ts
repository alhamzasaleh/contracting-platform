import { describe, expect, it, vi } from "vitest";

/** #4 (review, Dec 2026): a saved print / PDF link never opens the old text priced without VAT. */
const portal = vi.hoisted(() => ({ value: {} as Record<string, unknown>, rpc: 0 }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/lib/portal", () => ({ loadPortal: async () => portal.value }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: async () => { portal.rpc += 1; return { data: null, error: null }; } }) }));

const org = { name: "x", brand: {} };
const contractData = (before: boolean, accepted: string | null) => ({
  data: { before_vat: before, org, client: {}, terms: {}, payments: [], quote: { number: "Q-2026-001", version: 1, date: "2026-12-01", valid_until: null, client_view: null, notes: null }, contract: { number: "C-2026-001", service: "interior", accepted_at: accepted, warranty_months: 6 } },
  logoUrl: null,
});
const params = Promise.resolve({ number: "C-2026-001", token: "abcdefghijklmnop" });

describe("client print pages before VAT", () => {
  it("the contract page refuses an unsigned contract priced before; a signed one prints", async () => {
    const { default: Page } = await import("@/app/p/[number]/[token]/contract/page");
    portal.value = contractData(true, null);
    await expect(Page({ params })).rejects.toThrow("NOT_FOUND");
    portal.value = contractData(true, "2026-12-01T10:00:00Z");
    await expect(Page({ params })).resolves.toBeTruthy();
  });
  it("the quote page refuses the quote stage and an unsigned contract priced before", async () => {
    const { default: Page } = await import("@/app/p/[number]/[token]/quote/page");
    const sp = Promise.resolve({});
    portal.value = { quoteStage: { before_vat: true, org, options: [], client: {}, quote: { number: "Q-2026-001", version: 1, client_view: {}, date: "", notes: null, valid_until: null } }, data: null, logoUrl: null };
    await expect(Page({ params, searchParams: sp })).rejects.toThrow("NOT_FOUND");
    portal.value = contractData(true, null);
    await expect(Page({ params, searchParams: sp })).rejects.toThrow("NOT_FOUND");
    portal.value = contractData(false, null);
    await expect(Page({ params, searchParams: sp })).resolves.toBeTruthy();
  });
  it("an additional work priced without VAT: its old document doesn't open", async () => {
    const { default: Page } = await import("@/app/p/[number]/[token]/addendum/[ad]/page");
    const ad = (vat_percent: number) => ({ ...contractData(false, "2026-12-01T10:00:00Z"), data: { ...contractData(false, "2026-12-01T10:00:00Z").data, org: { ...org, vat_number: "300000000000003" }, addenda: [{ number: "AD-2026-002", status: "sent", vat_percent, amount: 900 }] } });
    const p = Promise.resolve({ number: "C-2026-001", token: "abcdefghijklmnop", ad: "AD-2026-002" });
    portal.value = ad(0);
    portal.rpc = 0;
    await expect(Page({ params: p })).rejects.toThrow("NOT_FOUND");
    expect(portal.rpc).toBe(0);
    // with VAT it reaches the document read (the mock returns none → not found by that path, after the RPC)
    portal.value = ad(15);
    await expect(Page({ params: p })).rejects.toThrow("NOT_FOUND");
    expect(portal.rpc).toBe(1);
  });
});
