import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { safeLink } from "@/lib/notifications";
import { safeNext } from "@/lib/validation/phone";
import { errorHomeHref } from "@/lib/error-page";

/** The staff home is /dashboard; "/" is the public site (Saleh, Dec 2026). */
describe("nothing staff-facing points at the bare address", () => {
  it("a notification linking «/» (old ones, a deleted item) opens the dashboard", () => {
    expect(safeLink("/")).toBe("/dashboard");
    expect(safeLink("/?x=1")).toBe("/dashboard");
    expect(safeLink("/contracts/C-2026-001#payments")).toBe("/contracts/C-2026-001#payments");
  });
  it("after signing in, «/» with a query or a hash is the dashboard too", () => {
    expect(safeNext("/?a=1")).toBe("/dashboard");
    expect(safeNext("/#x")).toBe("/dashboard");
  });
  it("an error on the site or the sign-in page goes back to the site, not to the staff sign-in", () => {
    expect(errorHomeHref("/")).toBe("/");
    expect(errorHomeHref("/site")).toBe("/");
    expect(errorHomeHref("/login")).toBe("/");
    expect(errorHomeHref("/contracts/C-2026-001")).toBe("/dashboard");
    expect(errorHomeHref("/p/C-2026-001/abc")).toBeNull();
  });
  it("the installed app keeps its identity and opens the dashboard; the push fallback too", () => {
    const manifest = readFileSync("src/app/manifest.ts", "utf8");
    expect(manifest).toMatch(/id: "\/"/);
    expect(manifest).toMatch(/start_url: "\/dashboard"/);
    const sw = readFileSync("public/sw.js", "utf8");
    expect(sw).not.toMatch(/: "\/"\)?;/);
  });
  it("no link, redirect or revalidation in the app code names the bare address", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?)$/.test(f)) files.push(p);
      }
    };
    walk("src");
    const bad = /(href=\{?|href: |redirect\(|router\.(push|replace)\(|revalidatePath\()["'`]\/["'`](?!, "layout")/;
    const found = files.filter((f) => !f.includes(`${"dev"}/preview`) && !f.endsWith("not-found-home.tsx")).filter((f) => bad.test(readFileSync(f, "utf8")));
    expect(found).toEqual([]);
  });
});
