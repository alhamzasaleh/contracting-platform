import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, resetDatabase } from "./db";

/**
 * Subcontractors live under «المشاريع» (owner, Dec 2026 — piece 3): a new notification about one
 * opens his own page, about them all the list; other links are untouched.
 */
let owner: string, org: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007301");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org L') as id")).rows[0].id);
});
afterAll(closePool);

const notifyWith = async (link: string, key: string) => {
  await asAdmin((q) => q("select private.notify($1, 'purchases.view', 'agreement_review', '{}'::jsonb, $2, $3)", [org, link, key]));
  return (await asAdmin((q) => q<{ link: string }>("select link from public.notifications where dedupe_key = $1", [key]))).rows[0].link;
};

describe("the bare address is the public site (Saleh, Dec 2026)", () => {
  it("a notification linking «/» (e.g. an approval whose item was deleted) opens the dashboard", async () => {
    expect(await notifyWith("/", "h1")).toBe("/dashboard");
    expect(await notifyWith("/?denied=1", "h2")).toBe("/dashboard");
    expect(await notifyWith("/contracts/C-2026-001#payments", "h3")).toBe("/contracts/C-2026-001#payments");
  });
});

describe("subcontractor notification links", () => {
  it("one subcontractor → his page; all of them → the list", async () => {
    expect(await notifyWith("/purchases/subcontractors?s=SC-2026-004", "l1")).toBe("/projects/subcontractors/SC-2026-004");
    expect(await notifyWith("/purchases/subcontractors", "l2")).toBe("/projects/subcontractors");
    // a section after the number still opens his page
    expect(await notifyWith("/purchases/subcontractors?s=SC-2026-004#SC-2026-004", "l5")).toBe("/projects/subcontractors/SC-2026-004");
  });

  it("other links stay as they were", async () => {
    expect(await notifyWith("/purchases/costs", "l3")).toBe("/purchases/costs");
    expect(await notifyWith("/contracts/C-2026-001#payments", "l4")).toBe("/contracts/C-2026-001#payments");
  });
});
