import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A link to one project sent to someone other than the client (owner, Dec 2026) is view only:
 * every client action must refuse it before touching the database or storage.
 */
describe("client-page actions refuse a view-only link", () => {
  const src = readFileSync("src/app/p/actions.ts", "utf8");
  const parts = src.split(/\nexport async function /).slice(1);

  it("finds the actions", () => {
    expect(parts.length).toBeGreaterThanOrEqual(12);
  });

  for (const body of parts) {
    const name = body.slice(0, body.indexOf("("));
    it(name, () => {
      const guard = body.indexOf("await sharedLink(");
      expect(guard, `${name} never checks sharedLink`).toBeGreaterThan(-1);
      for (const touch of [".rpc(", ".storage", ".from(", "readTransferReceipt(", "uploadPortal"]) {
        const at = body.indexOf(touch);
        if (at > -1) expect(guard, `${name}: ${touch} before sharedLink`).toBeLessThan(at);
      }
    });
  }
});

describe("what the visitor reads when an action is refused for the link", () => {
  it("a view-only link says so; an expired / stopped link says the link isn't valid", async () => {
    const { failureKey } = await import("@/lib/client/failure-text");
    expect(failureKey("sharedLink", { clientPage: true })).toBe("errors.sharedLink");
    expect(failureKey("linkInvalid", { clientPage: true })).toBe("portal.errLink");
    expect(failureKey("linkInvalid")).toBeNull();
  });
  it("the check tells a stopped link (null) from a view-only one (true)", () => {
    const src = readFileSync("src/app/p/actions.ts", "utf8");
    expect(src).toMatch(/data === null[^\n]*"linkInvalid"/);
  });
});

describe("staff screens read the client's own link, never one given to someone else", () => {
  it("every staff read of client_portal_links says which kind it reads (single = false, or the view-only one on purpose)", async () => {
    const { execSync } = await import("node:child_process");
    const files = execSync("grep -rl 'client_portal_links' src/app/'(app)' src/lib/data", { encoding: "utf8" }).trim().split("\n");
    const reads: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/\.from\("client_portal_links"\)[\s\S]*?;/g)) {
        if (m[0].includes(".select(") && !m[0].includes('.eq("single", false)') && !m[0].includes('.eq("single", true)')) reads.push(`${f}: ${m[0].slice(0, 120)}`);
      }
    }
    expect(reads).toEqual([]);
  });
});
