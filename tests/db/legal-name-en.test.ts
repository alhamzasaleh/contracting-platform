import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/** The legal name in English (owner, Nov 2026): kept by settings.manage, shown on the public site via site_profile. */
let owner: string, viewer: string, org: string;
beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009601");
  viewer = await createUser("966500009602");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Last Coat') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]));
});
afterAll(closePool);

describe("organizations.legal_name_en", () => {
  it("the owner saves it and the public site reads it", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set legal_name_en = 'Last Coat Establishment' where id = $1", [org]));
    const r = await as("service_role", (q) => q<{ p: { legal_name_en: string } }>("select public.site_profile() as p"));
    expect(r.rows[0].p.legal_name_en).toBe("Last Coat Establishment");
  });
  it("someone without settings.manage can't change it; it stays short", async () => {
    await as({ userId: viewer }, (q) => q("update public.organizations set legal_name_en = 'Other' where id = $1", [org]));
    const now = await asAdmin((q) => q<{ n: string }>("select legal_name_en as n from public.organizations where id = $1", [org]));
    expect(now.rows[0].n).toBe("Last Coat Establishment");
    await expectDenied(as({ userId: owner }, (q) => q("update public.organizations set legal_name_en = repeat('x', 201) where id = $1", [org])));
  });
});
