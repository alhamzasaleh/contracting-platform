import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sub-portal", () => ({ loadSubPortalProof: vi.fn(async () => ({ path: null, limited: false })) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

describe("his proof link with a broken address answers 404, never a server error (review, Dec 2026)", () => {
  it("bad percent-encoding", async () => {
    const { GET } = await import("@/app/s/[number]/[token]/proof/[sp]/route");
    const res = await GET(new Request("http://x/s/SC-2026-001/abcdefghijklmnop/proof/%E0"), { params: Promise.resolve({ number: "SC-2026-001", token: "abcdefghijklmnop", sp: "%E0" }) });
    expect(res.status).toBe(404);
  });
});
