import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A table wrapper pulled out with a negative margin (`-mx-1 … px-1`, room for a scroll bar on screen)
 * sits 4 px past both edges of the printed page: the supply-only quote's items table made the A4 page
 * 722 px against 718 (CI layout job, Dec 2026). Inside printed documents the wrapper takes its margin,
 * padding and overflow back on paper (`print:mx-0 print:px-0 print:overflow-visible`).
 */
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : [];
  });

/**
 * a printed document: a white <article> (the paper look, as tests/unit/paper.test.ts finds them), a Paper,
 * or a part rendered inside one, named so (items-document.tsx holds only the items table)
 */
const isDocument = (src: string, file = "") =>
  /(document|documents|terms)\.tsx$/.test(file) || /<article\b[^>]*\bbg-white\b/.test(src) || /const ARTICLE = "[^"]*\bbg-white\b/.test(src) || /<Paper\b/.test(src);
/** a negative margin class, also with a variant (`sm:-mx-1`) and inside cn(…) or a template string */
const NEGATIVE = /(?:^|[\s"'`:])-m[xse]?-(?:\d|\[|px)/;

describe("printed documents never pull a table past the page", () => {
  it("finds the printed documents (a white article or a Paper)", () => {
    const docs = files("src/components").filter((f) => isDocument(readFileSync(f, "utf8"), f));
    for (const f of ["items/items-document.tsx", "finance/receipt-voucher.tsx", "team/payslips.tsx", "projects/handover-certificate.tsx"])
      expect(docs).toContain(join("src/components", f));
  });

  it("every negative-margin wrapper in a document file resets it for print", () => {
    const bad: string[] = [];
    for (const f of files("src/components")) {
      const src = readFileSync(f, "utf8");
      if (!isDocument(src, f)) continue;
      src.split("\n").forEach((line, i) => {
        if (NEGATIVE.test(line) && !/\bprint:m[x]?-0\b/.test(line)) bad.push(`${f}:${i + 1} ${line.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
