import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadQuoteFacts } from "@/lib/data/quote-facts";

/**
 * `quote_versions.selection` (margin, costs) is not selectable by signed-in users: it comes only from
 * `loadQuoteSelections()` / `loadQuoteFacts()` or, when an issuer lacks costs.view, the server's own
 * read in `issueSelections()` (owner, Dec 2026). A user-client read would pass the types and fail live.
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

describe("quote version selection", () => {
  it("no code reads quote_versions.selection except the issue check's server read", () => {
    const hits: string[] = [];
    for (const f of files("src")) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/from\("quote_versions"\)\s*\.select\(\s*"([^"]*)"/g)) {
        if (/\bselection\b|\*/.test(m[1])) hits.push(`${f}: ${m[1]}`);
      }
    }
    expect(hits).toEqual(['src/app/(app)/quotations/actions.ts: version, selection']);
    const actions = readFileSync("src/app/(app)/quotations/actions.ts", "utf8");
    const fn = actions.slice(actions.indexOf("async function issueSelections"));
    // the server's read is only for an issuer without costs.view, inside his organization and quote
    expect(fn).toMatch(/if \(can\(session, "costs\.view"\)\) return loadQuoteSelections/);
    expect(fn).toMatch(/createAdminClient\(\)\.from\("quote_versions"\)\.select\("version, selection"\)\.eq\("organization_id", session\.organization\.id\)\.eq\("quote_id", quoteId\)/);
  });

  it("facts give the project type (unknown → full) and the labour choice", async () => {
    const rows = [
      { version: 1, project_type: "labour", labour: { source: "team", teamId: "t1", externalId: null } },
      { version: 2, project_type: "odd", labour: null },
    ];
    const supabase = { rpc: async (name: string, args: unknown) => (expect([name, args]).toEqual(["quote_version_facts", { p_quote: "q", p_versions: [1, 2] }]), { data: rows, error: null }) };
    const facts = await loadQuoteFacts(supabase as never, "q", [1, 2]);
    expect(facts).toEqual([
      { version: 1, projectType: "labour", labour: { source: "team", teamId: "t1", externalId: null } },
      { version: 2, projectType: "full", labour: null },
    ]);
    await expect(loadQuoteFacts({ rpc: async () => ({ data: null, error: new Error("not allowed") }) } as never, "q", [1])).rejects.toThrow("not allowed");
  });
});
