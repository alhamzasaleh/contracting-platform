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
