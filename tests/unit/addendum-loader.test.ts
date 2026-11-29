import { describe, expect, it, vi } from "vitest";

/** Review of batch 3: a failed read of an addendum is an error (error page, retry) — never «not found». */
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
let result: { data: unknown; error: unknown } = { data: null, error: null };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b: Record<string, unknown> = {};
    for (const op of ["select", "eq"]) b[op] = () => b;
    b.maybeSingle = async () => result;
    return { from: () => b };
  },
}));
const session = { organization: { id: "org" } } as never;

describe("loadAddendumDoc", () => {
  it("a database error is thrown as such", async () => {
    const { loadAddendumDoc } = await import("@/lib/data/addenda");
    result = { data: null, error: { code: "57014", message: "timeout" } };
    await expect(loadAddendumDoc(session, "AD-2026-001")).rejects.toMatchObject({ code: "57014" });
  });
  it("no row → not found", async () => {
    const { loadAddendumDoc } = await import("@/lib/data/addenda");
    result = { data: null, error: null };
    await expect(loadAddendumDoc(session, "AD-2026-001")).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
