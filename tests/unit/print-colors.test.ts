import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phones print without background colours unless the page asks for them (owner, Dec 2026:
// «اذا جيت اسوي طباعة يكون شكله مختلف») — the clay table headers turned white with white text
// and the terms box lost its colour. Documents keep their colours on paper.
describe("documents keep their colours when printed", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  it("print-color-adjust: exact on the page in print", () => {
    const print = [...css.matchAll(/@media print\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
    expect(print).toMatch(/print-color-adjust:\s*exact/);
    expect(print).toMatch(/-webkit-print-color-adjust:\s*exact/);
  });
});
