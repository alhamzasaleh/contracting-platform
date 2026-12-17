import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Piece 4هـ-3 (Abdulaziz's sheet, rule 9): our invoices / credit notes to a subcontractor share the tables with the
 * clients' — every read of them in the app names whose it reads (`party`), as client-page links name `single`,
 * so a client's balance, his page or the project file never counts our invoice to his subcontractor.
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
}

describe("every read of invoices / credit notes names its party", () => {
  it("each .from(\"invoices\") / .from(\"credit_notes\") chain carries party", () => {
    const missing: string[] = [];
    for (const f of files("src")) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/\.from\("(invoices|credit_notes)"\)/g)) {
        // the chain: up to the end of its statement (a «;» or a «,» / «)» closing the call it sits in at line end)
        const rest = s.slice(m.index!, m.index! + 700);
        const end = rest.search(/;\s*\n|\),?\s*\n\s*(?:\/\/|[a-z]+\s*\?|\]|\}|[A-Za-z_]+\s*:)/);
        const chain = end > 0 ? rest.slice(0, end) : rest;
        if (!/"party"/.test(chain)) missing.push(`${f}: ${chain.split("\n")[0].slice(0, 120)}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
