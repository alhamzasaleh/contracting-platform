import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Owner, Dec 2026: «بالمراحل بس اصور ما اقدر احمل صورة» — an input with `capture` opens the camera
 * straight away on iPhone / iPad, with no way to pick a photo already taken. Every screen that takes
 * a photo with the camera also offers the photo library (an image input without `capture`).
 */
const files = globSync("src/**/*.tsx");
// a whole <input … /> tag, attributes in any order (arrow functions inside included)
const inputs = (src: string) => [...src.matchAll(/<input\b[\s\S]*?\/>/g)].map((m) => m[0]).filter((i) => /type="file"/.test(i));

describe("photos can come from the library too", () => {
  it("finds the camera inputs", () => {
    expect(files.filter((f) => inputs(readFileSync(f, "utf8")).some((i) => i.includes("capture="))).length).toBeGreaterThanOrEqual(4);
  });
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    const camera = inputs(src).filter((i) => i.includes("capture="));
    if (!camera.length) continue;
    it(f, () => {
      const library = inputs(src).filter((i) => !i.includes("capture=") && /accept="[^"]*image/.test(i));
      expect(library.length).toBeGreaterThanOrEqual(camera.length);
    });
  }
});
