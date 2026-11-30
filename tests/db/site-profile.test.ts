import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, resetDatabase } from "./db";

/* The public site's footer (owner, Nov 2026): the company's legal name, unified number and — once
 * set — its VAT number come from public.site_profile() (server only). */
let org: string;

beforeAll(async () => {
  await resetDatabase();
  const owner = await createUser("966500000981");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org SP') as id")).rows[0].id);
});
afterAll(closePool);

describe("site profile", () => {
  it("carries the legal name, unified number and VAT number only when set", async () => {
    await asAdmin((q) => q("update public.organizations set legal_name = 'مؤسسة لاست كوت', cr_number = '7012345678', vat_number = null where id = $1", [org]));
    const p = await as("service_role", async (q) => (await q<{ p: Record<string, unknown> }>("select public.site_profile() as p")).rows[0].p);
    expect(p).toMatchObject({ legal_name: "مؤسسة لاست كوت", cr_number: "7012345678", vat_number: null });
    await asAdmin((q) => q("update public.organizations set vat_number = '310123456700003' where id = $1", [org]));
    const p2 = await as("service_role", async (q) => (await q<{ p: Record<string, unknown> }>("select public.site_profile() as p")).rows[0].p);
    expect(p2.vat_number).toBe("310123456700003");
  });
});
