import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const picomatch = require("next/dist/compiled/picomatch") as (glob: string, o: object) => (s: string) => boolean;
import config from "../../next.config";

// Every route that prints a PDF needs the browser's files in its bundle (owner, Dec 2026:
// «ما قدرنا نجهّز ملف PDF» — the keys named routes with [brackets], which match nothing,
// so no PDF ever worked on Vercel). Keys are matched the way Next matches them.
function routes(dir: string, out: string[] = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) routes(p, out);
    else if (n === "route.ts" && readFileSync(p, "utf8").includes("renderPdf")) {
      out.push("/" + relative("src/app", p).split(sep).slice(0, -1).filter((s) => !s.startsWith("(")).join("/"));
    }
  }
  return out;
}

describe("PDF routes carry the browser", () => {
  const includes = (config.outputFileTracingIncludes ?? {}) as Record<string, string[]>;
  const found = routes("src/app");
  it("finds the PDF routes", () => expect(found.length).toBeGreaterThanOrEqual(4));
  it.each(found)("%s", (route) => {
    const keys = Object.keys(includes).filter((k) => picomatch(k, { dot: true, contains: true })(route));
    expect(keys.flatMap((k) => includes[k]).some((f) => f.includes("@sparticuz/chromium/bin"))).toBe(true);
  });
  it("no key uses [brackets] (a character class: it never matches the route)", () => {
    expect(Object.keys(includes).filter((k) => k.includes("["))).toEqual([]);
  });
});
