import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The owner's printed voucher (5د-2, criterion 19, Munira): only the owner opens it — anyone else gets «not found»
 * before anything is read; a malformed number or one not in his organization is «not found» too.
 */
let role = "owner";
let row: Record<string, unknown> | null = null;
const read = vi.fn();
const filters: [string, unknown][] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ role, organization: { id: "org-1", name: "لاست كوت", brand: { primary: "#000", accent: "#000" } } }),
}));
vi.mock("@/lib/org", () => ({ orgLogoUrl: async () => null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    read();
    const q = {
      select: () => q,
      eq: (col: string, v: unknown) => {
        filters.push([col, v]);
        return q;
      },
      maybeSingle: async () => ({ data: row, error: null }),
    };
    return { from: () => q };
  },
}));

const open = async (number: string) => (await import("@/app/print/owner/[number]/page")).default({ params: Promise.resolve({ number }) });

beforeEach(() => {
  read.mockClear();
  filters.length = 0;
  row = null;
});

describe("the owner's printed voucher", () => {
  for (const r of ["finance", "supervisor", "field", "viewer"]) {
    it(`${r}: not found, nothing read`, async () => {
      role = r;
      await expect(open("OD-2026-003")).rejects.toThrow("notFound");
      expect(read).not.toHaveBeenCalled();
    });
  }
  it("the owner: a malformed number is not found, nothing read", async () => {
    role = "owner";
    await expect(open("PV-2026-003")).rejects.toThrow("notFound");
    await expect(open("OD-2026-003' or 1=1")).rejects.toThrow("notFound");
    expect(read).not.toHaveBeenCalled();
  });
  it("the owner: read within his own organization; none there → not found", async () => {
    role = "owner";
    await expect(open("OD-2026-003")).rejects.toThrow("notFound");
    expect(filters).toEqual(expect.arrayContaining([["organization_id", "org-1"], ["number", "OD-2026-003"]]));
  });
  it("the owner: his voucher opens", async () => {
    role = "owner";
    row = { number: "OD-2026-003", kind: "advance", account: "bank", amount: "10000", moved_on: "2026-12-08", reference: null, note: null, due_on: "2027-01-31", status: "live", cancel_reason: null, cancelled_at: null };
    const el = await open("OD-2026-003");
    expect(el).toBeTruthy();
  });
});
