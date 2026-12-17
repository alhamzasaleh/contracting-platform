import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HELD_KINDS, NEEDS_APPROVED_KINDS } from "@/lib/qoyod/payloads";

/** Piece 5ج-3 (criterion 36): the kinds the worker never claims are the same in the app and in the latest claim function. */
describe("held Qoyod jobs", () => {
  it("HELD_KINDS = the list in the latest migration defining qoyod_claim_jobs", () => {
    const dir = path.resolve(__dirname, "../../supabase/migrations");
    const file = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().filter((f) => readFileSync(path.join(dir, f), "utf8").includes("create or replace function public.qoyod_claim_jobs")).at(-1)!;
    const sql = readFileSync(path.join(dir, file), "utf8");
    const fn = sql.slice(sql.lastIndexOf("create or replace function public.qoyod_claim_jobs"));
    const list = fn.match(/q\.kind <> all \(array\[([^\]]*)\]\)/)?.[1];
    expect(list?.split(",").map((x) => x.trim().replace(/'/g, "")).sort()).toEqual([...HELD_KINDS].sort());
    // never both held and merely waiting for «Approved»
    for (const k of HELD_KINDS) expect(NEEDS_APPROVED_KINDS as readonly string[]).not.toContain(k);
  });
});
