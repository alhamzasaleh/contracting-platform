import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Piece 4هـ-3 stage B (Abdulaziz's sheet, rule 6): a repair deduction settles his work by offset rows in
 * `subcontractor_payments` (method «offset»: no money, no voucher number). Every read of that table in the app names
 * them — excluded (`.neq("method", "offset")`) or picked on purpose — so no balance, cash figure, voucher or Qoyod job
 * ever counts an offset as money paid to him (as `invoice-party.test.ts` does for our invoices).
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
}

describe("every read of subcontractor_payments names the offsets", () => {
  it("each .from(\"subcontractor_payments\") select chain carries \"offset\"", () => {
    const missing: string[] = [];
    for (const f of files("src")) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/\.from\("subcontractor_payments"\)/g)) {
        const rest = s.slice(m.index!, m.index! + 700);
        const end = rest.search(/;\s*\n|\),?\s*\n\s*(?:\/\/|[a-z]+\s*\?|\]|\}|[A-Za-z_]+\s*:)/);
        const chain = end > 0 ? rest.slice(0, end) : rest;
        // writes are checked by the database (a user can never write an offset)
        if (!/\.select\(/.test(chain)) continue;
        if (!/"offset"/.test(chain)) missing.push(`${f}: ${chain.split("\n")[0].slice(0, 120)}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
