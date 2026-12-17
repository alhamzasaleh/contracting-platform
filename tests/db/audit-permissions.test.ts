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
      // a table read by the owner alone names his role, not a permission (piece 5د-1): the rule's «owner» way
      if (/private\.is_owner\(/.test(r.quals)) named.add("owner");
      const ruled = new Set((r.rule ?? []).flatMap((alt) => alt.split("+")).filter(Boolean));
      expect([...ruled].sort(), r.t).toEqual([...named].sort());
    }
    // a table nobody mapped is hidden, never shown — even to the owner
    await asAdmin((q) => q("insert into public.audit_log (organization_id, action, table_name, record_id, after) values ($1,'insert','no_such_table','x','{}')", [org]));
    expect(await count(owner, "no_such_table")).toBe(0);
  });

  it("a member limited to some projects reads no audit row of another project's money", async () => {
    // a contract row written straight into the log stands for any project the member can't open
    const contractId = "00000000-0000-0000-0000-00000000c0de";
    await asAdmin((q) => q(`insert into public.audit_log (organization_id, actor_id, action, table_name, record_id, after)
      values ($1, null, 'insert', 'contract_payments', 'p1', jsonb_build_object('contract_id', $2::text, 'amount', 5000)),
             ($1, null, 'insert', 'contracts', $2, jsonb_build_object('id', $2::text, 'total', 90000)),
             ($1, null, 'insert', 'invoices', 'i1', jsonb_build_object('contract_id', null, 'total', 10))`, [org, contractId]));
    await grant(["finance.view", "quotes.view"]);
    expect(await count(auditor, "contract_payments")).toBe(1);
    expect(await count(auditor, "contracts")).toBe(1);
    await asAdmin((q) => q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, auditor]));
    expect(await count(auditor, "contract_payments")).toBe(0);
    expect(await count(auditor, "contracts")).toBe(0);
    // a row of no project (general stock, the company's own) stays
    expect(await count(auditor, "invoices")).toBe(1);
    expect(await count(owner, "contract_payments")).toBe(1);
    await asAdmin((q) => q("update public.memberships set project_scope = 'all' where organization_id = $1 and user_id = $2", [org, auditor]));
    await grant([]);
  });

  it("rows the client page writes, and lines of a deleted purchase, keep their project (review)", async () => {
    const c = "00000000-0000-0000-0000-0000000c0de2";
    await asAdmin((q) => q(`insert into public.audit_log (organization_id, actor_id, action, table_name, record_id, before, after) values
      ($1, null, 'client_accept', 'contracts', $2, null, '{"name":"عميل","ip":"1.2.3.4"}'),
      ($1, null, 'insert', 'transfer_proofs', 'tp1', null, jsonb_build_object('id','tp1','contract_id',$2::text)),
      ($1, null, 'client_transfer_proof', 'transfer_proofs', 'tp1', null, '{"amount":5000,"reference":"R1"}'),
      ($1, null, 'insert', 'purchases', '00000000-0000-0000-0000-0000000000a1', null, jsonb_build_object('contract_id',$2::text)),
      ($1, null, 'delete', 'purchases', '00000000-0000-0000-0000-0000000000a1', jsonb_build_object('contract_id',$2::text), null),
      ($1, null, 'insert', 'purchase_lines', 'l1', null, '{"purchase_id":"00000000-0000-0000-0000-0000000000a1","unit_price":40}')`, [org, c]));
    await grant(["finance.view", "quotes.view", "purchases.view"]);
    const seen = (tbl: string, action: string) => as({ userId: auditor }, async (q) =>
      Number((await q<{ n: string }>("select count(*) as n from public.audit_log where organization_id = $1 and table_name = $2 and action = $3", [org, tbl, action])).rows[0].n));
    expect(await seen("contracts", "client_accept")).toBe(1);
    await asAdmin((q) => q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, auditor]));
    expect(await seen("contracts", "client_accept")).toBe(0);
    expect(await seen("transfer_proofs", "client_transfer_proof")).toBe(0);
    expect(await seen("purchase_lines", "insert")).toBe(0);
    await asAdmin((q) => q("update public.memberships set project_scope = 'all' where organization_id = $1 and user_id = $2", [org, auditor]));
    expect(await seen("purchase_lines", "insert")).toBe(1);
    await grant([]);
  });

  it("every table limited by project is limited in the audit log by the row's project", async () => {
    const scoped = await asAdmin(async (q) => (await q<{ t: string; has: boolean }>(`
      select p.tablename as t,
             exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = p.tablename and c.column_name = 'contract_id') as has
      from pg_policies p where p.schemaname = 'public' and p.permissive = 'RESTRICTIVE' and p.policyname like '%project_scope%'`)).rows);
    const src = await asAdmin(async (q) => (await q<{ s: string }>("select prosrc as s from pg_proc where proname = 'audit_row_contract'")).rows[0]?.s ?? "");
    expect(scoped.length).toBeGreaterThan(20);
    for (const r of scoped) if (!r.has) expect(src, r.t).toContain(`'${r.t}'`);
  });

  it("the page stays fast for a member who sees few tables (worked out once per query, not per row)", async () => {
    await asAdmin((q) => q(`insert into public.audit_log (organization_id, action, table_name, record_id, after)
      select $1, 'update', 'employees', g::text, jsonb_build_object('basic_salary', 3000 + g) from generate_series(1, 20000) g`, [org]));
    const started = Date.now();
    const rows = await as({ userId: auditor }, async (q) => (await q("select id, table_name from public.audit_log where organization_id = $1 order by id desc limit 100", [org])).rows);
    const took = Date.now() - started;
    expect(rows.every((r) => (r as { table_name: string }).table_name !== "employees")).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    expect(took).toBeLessThan(2000);
  });
});
