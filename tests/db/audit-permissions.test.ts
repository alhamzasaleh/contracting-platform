import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, resetDatabase } from "./db";

/**
 * The audit log keeps every row whole (owner, Dec 2026). A member given the audit log sees an audited
 * table's rows only with the permission that table itself is read with: salaries need hr.view, invoices,
 * receipts and the bank balance finance.view, and so on — never more through the log than on the page.
 */
let owner: string, auditor: string;
let org: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009201");
  auditor = await createUser("966500009202");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    // a member who reads the audit log and clients, nothing about salaries or money
    await q(`insert into public.memberships (organization_id, user_id, role, permission_overrides)
             values ($1,$2,'viewer','{"grant":["audit.view"]}')`, [org, auditor]);
    await q("insert into public.employees (organization_id, full_name, phone, basic_salary) values ($1,'عامل','966512340000',3000)", [org]);
    await q("insert into public.clients (organization_id, name, phone) values ($1,'عميل','966511110000')", [org]);
    await q("insert into public.finance_settings (organization_id, cash_balance, cash_balance_on) values ($1, 50000, current_date)", [org]);
  });
});
afterAll(closePool);

const count = (u: string, table: string) => as({ userId: u }, async (q) =>
  Number((await q<{ n: string }>("select count(*) as n from public.audit_log where organization_id = $1 and table_name = $2", [org, table])).rows[0].n));
const grant = (perms: string[]) => asAdmin((q) => q("update public.memberships set permission_overrides = $3::jsonb where organization_id = $1 and user_id = $2",
  [org, auditor, JSON.stringify({ grant: ["audit.view", ...perms] })]));

describe("audit rows follow their table's own permission", () => {
  it("salaries need hr.view and money needs finance.view, also in the audit log", async () => {
    expect(await count(owner, "employees")).toBeGreaterThan(0);
    expect(await count(owner, "finance_settings")).toBeGreaterThan(0);
    expect(await count(auditor, "employees")).toBe(0);
    expect(await count(auditor, "finance_settings")).toBe(0);
    expect(await count(auditor, "clients")).toBeGreaterThan(0);

    await grant(["hr.view"]);
    expect(await count(auditor, "employees")).toBeGreaterThan(0);
    expect(await count(auditor, "finance_settings")).toBe(0);
    await grant(["finance.view"]);
    expect(await count(auditor, "employees")).toBe(0);
    expect(await count(auditor, "finance_settings")).toBeGreaterThan(0);
    await grant([]);
  });

  it("every audited table has a rule naming exactly the permissions its own read policy names", async () => {
    const rows = await asAdmin(async (q) => (await q<{ t: string; rule: string[] | null; quals: string }>(`
      with audited as (
        select distinct c.relname as t from pg_trigger tg
        join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = tg.tgfoid
        where n.nspname = 'public' and not tg.tgisinternal and p.proname = 'audit_trigger')
      select a.t, private.audit_table_rule(a.t) as rule,
             coalesce(string_agg(p.qual, ' '), '') as quals
      from audited a left join pg_policies p
        on p.schemaname = 'public' and p.tablename = a.t and p.permissive = 'PERMISSIVE' and p.cmd in ('SELECT', 'ALL')
      group by a.t`)).rows);
    expect(rows.length).toBeGreaterThan(50);
    for (const r of rows) {
      expect(r.rule, r.t).not.toBeNull();
      const named = new Set([...r.quals.matchAll(/'([a-z]+\.[a-z]+)'::text/g)].map((m) => m[1]));
      const ruled = new Set((r.rule ?? []).flatMap((alt) => alt.split("+")).filter(Boolean));
      expect([...ruled].sort(), r.t).toEqual([...named].sort());
    }
    // a table nobody mapped is hidden, never shown
    expect(await asAdmin(async (q) => (await q<{ ok: boolean }>("select private.audit_row_ok($1, 'no_such_table', null) as ok", [org])).rows[0].ok)).toBe(false);
  });
});
