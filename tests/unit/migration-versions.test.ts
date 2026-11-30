import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Two migrations with the same version can't both be applied (Nov 2026: two sessions each added a
 * 20270204000001_… file and the production migration failed on the duplicate). Every version is unique.
 */
describe("migration versions", () => {
  it("no two migration files share a version", () => {
    const versions = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).map((f) => f.split("_")[0]);
    const dup = versions.filter((v, i) => versions.indexOf(v) !== i);
    expect(dup).toEqual([]);
  });
});
