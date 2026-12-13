import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Owner, Dec 2026: on every printed document the logo sits on top and the company's
// name and details sit under it, never beside it.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : [];
  });
}

describe("document header: logo above the company", () => {
  const docs = files("src/components").filter((f) => ((s) => /<BrandLogo[^\n]*text-basalt/.test(s) && s.includes("border-b-2 border-primary"))(readFileSync(f, "utf8")));

  it("finds the documents", () => {
    expect(docs.length).toBeGreaterThanOrEqual(11);
  });

  for (const f of docs) {
    it(f, () => {
      const src = readFileSync(f, "utf8");
      const m = src.match(/<div className="([^"]*)" data-testid="doc-company">\s*\{[^\n]*<BrandLogo/);
      expect(m, "the logo opens a doc-company block").not.toBeNull();
      expect(m![1].split(" ")).toContain("grid");
      expect(m![1]).not.toMatch(/\bflex\b/);
    });
  }
});
