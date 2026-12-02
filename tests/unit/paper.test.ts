import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { paperScale, PAPER_WIDTH } from "@/lib/paper";

describe("the paper scales as a whole to the screen (owner, Nov 2026)", () => {
  it("fits the container, never grows past its own size", () => {
    expect(paperScale(380, PAPER_WIDTH)).toBeCloseTo(380 / PAPER_WIDTH, 5);
    expect(paperScale(2000, PAPER_WIDTH)).toBe(1);
    expect(paperScale(PAPER_WIDTH, PAPER_WIDTH)).toBe(1);
  });
  it("an unmeasured container keeps the natural size", () => {
    expect(paperScale(0, PAPER_WIDTH)).toBe(1);
    expect(paperScale(Number.NaN, PAPER_WIDTH)).toBe(1);
  });

  // every document keeps one layout: no screen breakpoints inside it (the sheet is always
  // its own width; only print:… variants may change it). Documents are found by themselves:
  // a white <article> in basalt ink — the paper look — anywhere under src/components.
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const f = path.join(dir, n);
      return statSync(f).isDirectory() ? walk(f) : f.endsWith(".tsx") ? [f] : [];
    });
  const DOCS = walk("src/components").filter((f) => {
    const src = readFileSync(f, "utf8");
    return /<article\b[^>]*\bbg-white\b/.test(src) || /const ARTICLE = "[^"]*\bbg-white\b/.test(src);
  });
  it("finds the documents (the list isn't hand-written)", () => {
    expect(DOCS.length).toBeGreaterThanOrEqual(11);
    expect(DOCS).toContain(path.join("src/components/team/payslips.tsx"));
  });
  it("the measurement sheet the client signs on his page is on a sheet too", () => {
    expect(readFileSync("src/components/portal/measurements.tsx", "utf8")).toMatch(/<Paper[^>]*>\s*<MeasurementTable/);
  });
  it.each(DOCS)("%s sits on a Paper and has no screen breakpoints", (f) => {
    const src = readFileSync(f, "utf8");
    expect(src).toMatch(/<Paper\b/);
    expect(src.match(/\b(?:sm|md|lg|xl|2xl|max-sm|max-md|min-\[\d+px\]|max-\[\d+px\]):[\w[\]-]/g) ?? []).toEqual([]);
    // sizes tied to the viewport (vw) would shrink twice inside a scaled sheet
    expect(src.match(/\d+vw/g) ?? []).toEqual([]);
  });
});

describe("the A4 minimum height knows every document's width (review, Dec 2026)", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const f = path.join(dir, n);
      return statSync(f).isDirectory() ? files(f) : f.endsWith(".tsx") ? [f] : [];
    });
  it("each document's max width has its --doc-max rule", () => {
    const caps = new Set<string>();
    for (const f of files("src/components")) {
      for (const m of readFileSync(f, "utf8").matchAll(/<article\b[^>]*\bbg-white\b[^>]*|const ARTICLE = "[^"]*\bbg-white\b[^"]*"/g)) {
        for (const w of m[0].matchAll(/\bmax-w-\[(\d+)px\]/g)) caps.add(w[1]);
        expect(/\bmax-w-(?!\[\d+px\]|none)/.test(m[0].replace(/print:max-w-\S+/g, "")), `${f}: a max width the A4 rule can't read`).toBe(false);
      }
    }
    expect(caps.size).toBeGreaterThan(0);
    for (const w of caps) expect(css, `max-w-[${w}px]`).toContain(`article.max-w-\\[${w}px\\] { --doc-max: ${w}px; }`);
  });
  it("each Paper width has its --sheet-w rule (px while zoomed — Safari's zoom never meets cqw)", async () => {
    const { PAPER_WIDE } = await import("@/lib/paper");
    const widths = new Set([PAPER_WIDTH, PAPER_WIDE]);
    for (const f of files("src")) for (const m of readFileSync(f, "utf8").matchAll(/<Paper\b[^>]*\bwidth=\{(\d+|[A-Z_]+)\}/g)) {
      const v = /^\d+$/.test(m[1]) ? Number(m[1]) : Number(new RegExp(`${m[1]}\\s*=\\s*(\\d+)`).exec(readFileSync(f, "utf8"))?.[1] ?? NaN);
      if (Number.isFinite(v)) widths.add(v);
    }
    for (const w of widths) expect(css, `data-w=${w}`).toContain(`.paper-sheet[data-w="${w}"] { --sheet-w: ${w}px; }`);
  });
});
