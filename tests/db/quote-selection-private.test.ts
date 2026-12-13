import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * A quote version's inputs (`selection`: target margin, risk reserve, an items quote's costs per line)
 * are read only with costs.view (owner, Dec 2026). quotes.view alone reads the client's view, totals
 * and the project type / labour choice the contract and schedule need — never the margin or costs.
 */
let owner: string, viewer: string, outsider: string;
let org: string, quote: string;
const SEL = JSON.stringify({ kind: "items", serviceId: null, marginPercent: 25, contingencyPercent: 5,
  options: { projectType: "labour" }, labour: { source: "team", teamId: "11111111-1111-1111-1111-111111111111" },
  lines: [{ name: "كاميرا", qty: 2, cost: 300 }] });

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009101");
  viewer = await createUser("966500009102");
  outsider = await createUser("966500009103");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org S') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  await as({ userId: outsider }, (q) => q("select public.create_organization('Org T')"));
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'عميل','966511110000') returning id", [org])).rows[0].id;
    quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,$3::jsonb,'{}','{\"total\":1000}',1000,1000)", [org, quote, SEL]);
  });
});
afterAll(closePool);

describe("quote version inputs need costs.view", () => {
  it("quotes.view alone reads the version but not its selection", async () => {
    await as({ userId: viewer }, async (q) => {
      const r = await q<{ total: string }>("select id, version, total, client_view, quantities, problems from public.quote_versions where quote_id = $1", [quote]);
      expect(r.rows).toHaveLength(1);
    });
    await as({ userId: viewer }, (q) => expectDenied(q("select selection from public.quote_versions where quote_id = $1", [quote]), /permission denied/));
    await as({ userId: viewer }, (q) => expectDenied(q("select * from public.quote_versions where quote_id = $1", [quote]), /permission denied/));
  });

  it("the selection is given only with costs.view", async () => {
    await as({ userId: viewer }, (q) => expectDenied(q("select * from public.quote_selections($1, array[1])", [quote]), /not allowed/));
    await as({ userId: outsider }, (q) => expectDenied(q("select * from public.quote_selections($1, array[1])", [quote]), /not allowed/));
    const rows = await as({ userId: owner }, async (q) => (await q<{ version: number; selection: { marginPercent: number } }>("select * from public.quote_selections($1, array[1])", [quote])).rows);
    expect(rows).toEqual([{ version: 1, selection: expect.objectContaining({ marginPercent: 25 }) }]);
  });

  it("quotes.view reads the project type and labour choice, without margin or costs", async () => {
    const rows = await as({ userId: viewer }, async (q) => (await q<{ version: number; project_type: string; labour: unknown }>("select * from public.quote_version_facts($1, array[1])", [quote])).rows);
    expect(rows).toEqual([{ version: 1, project_type: "labour", labour: { source: "team", teamId: "11111111-1111-1111-1111-111111111111", externalId: null } }]);
    expect(JSON.stringify(rows)).not.toMatch(/marginPercent|cost/);
    await as({ userId: outsider }, (q) => expectDenied(q("select * from public.quote_version_facts($1, array[1])", [quote]), /not allowed/));
  });

  it("a quote's approvals (achieved margin) and its versions' audit rows need costs.view too", async () => {
    await as({ userId: owner }, (q) => q("insert into public.approvals (organization_id, kind, entity, entity_id, details) values ($1,'quote_margin','quote',$2,'{\"version\":1,\"margin\":17.5,\"minMargin\":20}')", [org, quote]));
    const count = (u: string, sql: string) => as({ userId: u }, async (q) => Number((await q<{ n: string }>(sql, [org])).rows[0].n));
    expect(await count(owner, "select count(*) as n from public.approvals where organization_id = $1 and entity = 'quote'")).toBe(1);
    expect(await count(viewer, "select count(*) as n from public.approvals where organization_id = $1 and entity = 'quote'")).toBe(0);
    // a member given the audit log but not costs reads the rest of the log, not the quote versions' rows
    await asAdmin((q) => q(`update public.memberships set permission_overrides = '{"grant":["audit.view"]}' where organization_id = $1 and user_id = $2`, [org, viewer]));
    expect(await count(owner, "select count(*) as n from public.audit_log where organization_id = $1 and table_name = 'quote_versions'")).toBeGreaterThan(0);
    expect(await count(viewer, "select count(*) as n from public.audit_log where organization_id = $1 and table_name in ('quote_versions', 'quote_version_costs')")).toBe(0);
    expect(await count(viewer, "select count(*) as n from public.audit_log where organization_id = $1 and table_name = 'clients'")).toBeGreaterThan(0);
  });

  it("approvals' audit rows (the margin) and the cost tables' audit rows need costs.view; templates too", async () => {
    // the viewer was given audit.view above; he decides no approvals and has no costs.view
    const count = (u: string, sql: string, p: unknown[] = [org]) => as({ userId: u }, async (q) => Number((await q<{ n: string }>(sql, p)).rows[0].n));
    expect(await count(owner, "select count(*) as n from public.audit_log where organization_id = $1 and table_name = 'approvals'")).toBeGreaterThan(0);
    expect(await count(viewer, "select count(*) as n from public.audit_log where organization_id = $1 and table_name = 'approvals'")).toBe(0);
    await as({ userId: owner }, async (q) => {
      await q("insert into public.pricing_templates (organization_id, service, data) values ($1,'gypsum','{\"kind\":\"gypsum\",\"marginPercent\":31,\"contingencyPercent\":6,\"steps\":{}}')", [org]);
      await q("update public.pricing_settings set min_margin_percent = 22 where organization_id = $1", [org]);
    });
    for (const table of ["pricing_templates", "pricing_settings"]) {
      expect(await count(owner, "select count(*) as n from public.audit_log where organization_id = $1 and table_name = $2", [org, table])).toBeGreaterThan(0);
      expect(await count(viewer, "select count(*) as n from public.audit_log where organization_id = $1 and table_name = $2", [org, table])).toBe(0);
    }
    // a member with the catalogue but not costs reads the template's choices without the margin
    await asAdmin((q) => q(`update public.memberships set permission_overrides = '{"grant":["audit.view","catalogue.view"]}' where organization_id = $1 and user_id = $2`, [org, viewer]));
    expect(await count(viewer, "select count(*) as n from public.pricing_templates where organization_id = $1")).toBe(0);
    const choices = await as({ userId: viewer }, async (q) => (await q<{ service: string; data: Record<string, unknown> }>("select * from public.pricing_template_choices($1)", [org])).rows);
    expect(choices).toEqual([{ service: "gypsum", data: { kind: "gypsum", steps: {} } }]);
    await as({ userId: outsider }, (q) => expectDenied(q("select * from public.pricing_template_choices($1)", [org]), /not allowed/));
  });

  it("every table read only with costs.view keeps its audit rows to costs.view", async () => {
    const tables = await asAdmin(async (q) => (await q<{ t: string }>(`
      select distinct tablename as t from pg_policies
      where schemaname = 'public' and permissive = 'PERMISSIVE' and cmd in ('SELECT', 'ALL')
        and qual like '%costs.view%' and qual not like '%finance.view%' and qual not like '%holder_id%'`)).rows.map((r) => r.t));
    const policy = await asAdmin(async (q) => (await q<{ qual: string }>("select qual from pg_policies where tablename = 'audit_log' and policyname = 'audit_log_costs'")).rows[0].qual);
    // and every table with a column signed-in users can't select (the audit row holds it whole)
    const hidden = await asAdmin(async (q) => (await q<{ t: string }>(`
      select distinct c.table_name as t from information_schema.columns c
      where c.table_schema = 'public'
        and exists (select 1 from information_schema.column_privileges p where p.table_schema = 'public' and p.table_name = c.table_name and p.grantee = 'authenticated' and p.privilege_type = 'SELECT')
        and not exists (select 1 from information_schema.column_privileges p where p.table_schema = 'public' and p.table_name = c.table_name and p.column_name = c.column_name and p.grantee = 'authenticated' and p.privilege_type = 'SELECT')`)).rows.map((r) => r.t));
    expect(hidden).toEqual(expect.arrayContaining(["quote_versions", "maintenance_requests", "inventory_movements"]));
    for (const t of [...tables, ...hidden, "pricing_templates"]) expect(policy, t).toContain(`'${t}'`);
  });

  it("a repair's cost never reaches the audit log of a member without costs.view", async () => {
    await asAdmin((q) => q("insert into public.audit_log (organization_id, action, table_name, record_id, after) values ($1,'insert','maintenance_requests','x','{\"cost\":300}')", [org]));
    const n = (u: string) => as({ userId: u }, async (q) => Number((await q<{ n: string }>("select count(*) as n from public.audit_log where organization_id = $1 and table_name = 'maintenance_requests'", [org])).rows[0].n));
    expect(await n(owner)).toBe(1);
    expect(await n(viewer)).toBe(0);
  });

  it("only a member with costs.view writes a pricing template (it carries the margin)", async () => {
    await asAdmin((q) => q(`update public.memberships set permission_overrides = '{"grant":["catalogue.view","catalogue.manage"]}' where organization_id = $1 and user_id = $2`, [org, viewer]));
    await as({ userId: viewer }, (q) => expectDenied(q("insert into public.pricing_templates (organization_id, service, data) values ($1,'interior','{\"marginPercent\":5}')", [org])));
    const upd = await as({ userId: viewer }, (q) => q("update public.pricing_templates set data = '{\"marginPercent\":5}' where organization_id = $1", [org]));
    expect(upd.rowCount).toBe(0);
    const margin = await as({ userId: owner }, async (q) => (await q<{ m: string }>("select data ->> 'marginPercent' as m from public.pricing_templates where organization_id = $1 and service = 'gypsum'", [org])).rows[0].m);
    expect(margin).toBe("31");
    await as({ userId: owner }, (q) => q("insert into public.pricing_templates (organization_id, service, data) values ($1,'interior','{\"marginPercent\":28}')", [org]));
  });
});
