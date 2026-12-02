import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closePool, createUser, resetDatabase } from "./db";

/** A supplier's unified (CR) number and address (owner, Dec 2026): checked, written by those who manage suppliers, audited. */
let owner: string, viewer: string, org: string, supplier: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009601");
  viewer = await createUser("966500009602");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    supplier = (await q<{ id: string }>("insert into public.suppliers (organization_id, name, vat_number) values ($1,'مورد','310123456700003') returning id", [org])).rows[0].id;
  });
});
afterAll(closePool);

describe("supplier unified number and address", () => {
  it("are kept and audited", async () => {
    await as({ userId: owner }, (q) => q("update public.suppliers set cr_number = '7001234567', address = 'الرياض - حي السلي' where id = $1", [supplier]));
    const audit = await as({ userId: owner }, (q) => q<{ n: number }>("select count(*)::int n from public.audit_log where table_name = 'suppliers' and record_id = $1::text and after->>'cr_number' = '7001234567'", [supplier]));
    expect(audit.rows[0].n).toBe(1);
  });
  it("the number is 10 digits, the address 4–300 letters", async () => {
    await expect(as({ userId: owner }, (q) => q("update public.suppliers set cr_number = '12345' where id = $1", [supplier]))).rejects.toThrow(/check/);
    await expect(as({ userId: owner }, (q) => q("update public.suppliers set address = 'ab' where id = $1", [supplier]))).rejects.toThrow(/check/);
  });
  it("someone who can't manage suppliers can't change them", async () => {
    const r = await as({ userId: viewer }, (q) => q("update public.suppliers set address = 'مكان آخر' where id = $1 returning id", [supplier]));
    expect(r.rowCount).toBe(0);
  });
});
