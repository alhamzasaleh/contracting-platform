import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import ar from "../../messages/ar.json";
import en from "../../messages/en.json";

/**
 * Every «يحتاج إجراء» item has its line and its button in both languages (Dec 2026: the next step of a
 * 0 % addendum after VAT registration showed a missing-message key on its button).
 */
describe("the project file's next steps have their texts", () => {
  const src = readFileSync("src/lib/project-file.ts", "utf8");
  const keys = src.match(/key:\s*("[a-zA-Z]+"(\s*\|\s*"[a-zA-Z]+")+)/)![1].match(/[a-zA-Z]+/g)!;
  it.each(keys)("%s", (k) => {
    for (const m of [ar, en] as unknown as { projectFile: Record<string, string> }[]) {
      expect(m.projectFile[`do_${k}`], `do_${k}`).toBeTruthy();
    }
  });
});
