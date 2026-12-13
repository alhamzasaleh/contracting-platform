-- The audit log keeps every row whole (owner, Dec 2026). A member given the audit log reads an audited
-- table's rows only with the permission that table itself is read with (salaries hr.view, invoices,
-- receipts and the bank balance finance.view…), and a project's rows only when he sees that project
-- («المشاريع اللي يشوفها») — never more through the log than on the page.
-- What a user may see is worked out ONCE per query (`private.audit_visible()`, an uncorrelated set the
-- policies look up), never by calling permission checks for every row scanned: the page reads the
-- latest 100 rows and a member who sees few tables would otherwise scan the whole log (review: 39 s).
-- Non-destructive: replaces audit_log's read policies (audit_log_costs' rule moves in here).

-- The ways each audited table is read, as its own select policies say: each way's permissions joined
-- by '+' ('' = any member). A table not listed has its rows hidden (tests/db/audit-permissions.test.ts
-- fails until it is added, and checks every rule names exactly its table's own read permissions).
create or replace function private.audit_rules()
returns table (tbl text, ways text[])
language sql
immutable
set search_path = ''
as $$
  values
    ('booking_settings', array['']),
    ('memberships', array['']),
    ('organizations', array['']),
    ('project_members', array['']),
    ('permission_delegations', array['members.manage']),
    ('member_invitations', array['members.manage']),
    ('employees', array['hr.view']),
    ('employee_advances', array['hr.view']),
    ('employee_cost_items', array['hr.view']),
    ('payroll_lines', array['hr.view']),
    ('payroll_runs', array['hr.view']),
    ('client_receipts', array['finance.view']),
    ('credit_notes', array['finance.view']),
    ('finance_settings', array['finance.view']),
    ('invoices', array['finance.view']),
    ('transfer_proofs', array['finance.view']),
    ('contracts', array['finance.view', 'quotes.view']),
    ('contract_payments', array['finance.view', 'quotes.view']),
    ('addenda', array['quotes.view', 'finance.view']),
    ('contract_measurements', array['quotes.view', 'finance.view']),
    ('input_vat_periods', array['finance.view', 'costs.view']),
    ('qoyod_settings', array['settings.manage', 'finance.view']),
    ('commission_payments', array['finance.view', 'costs.view', 'marketers.manage']),
    ('marketer_commissions', array['finance.view', 'costs.view', 'marketers.manage']),
    ('marketers', array['marketers.manage', 'finance.view']),
    ('marketer_portal_links', array['marketers.manage']),
    ('petty_cash_accounts', array['finance.view', 'purchases.view+costs.view']),
    ('petty_cash_entries', array['finance.view', 'purchases.view+costs.view']),
    ('subcontractor_payments', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_agreements', array['purchases.view+costs.view']),
    ('subcontractor_work', array['purchases.view+costs.view']),
    ('subcontractor_portal_links', array['purchases.manage']),
    ('subcontractors', array['purchases.view']),
    ('addendum_costs', array['costs.view']),
    ('consumption_rates', array['costs.view']),
    ('extra_cost_items', array['costs.view']),
    ('labour_rates', array['costs.view']),
    ('material_prices', array['costs.view']),
    ('pack_preferred_suppliers', array['costs.view']),
    ('pricing_settings', array['costs.view']),
    ('product_prices', array['costs.view']),
    ('service_items', array['costs.view']),
    ('supplier_aliases', array['costs.view']),
    ('quote_version_costs', array['quotes.view+costs.view']),
    ('quotes', array['quotes.view']),
    ('quote_versions', array['quotes.view']),
    ('client_portal_links', array['quotes.view']),
    ('contract_templates', array['quotes.view']),
    ('approvals', array['quotes.view', 'approvals.decide', 'purchases.view']),
    ('clients', array['clients.view']),
    ('surveys', array['clients.view']),
    ('survey_rooms', array['clients.view']),
    ('service_requests', array['clients.view']),
    ('client_notes', array['projects.view']),
    ('maintenance_requests', array['projects.view']),
    ('progress_updates', array['projects.view']),
    ('project_sites', array['projects.view', 'projects.manage']),
    ('project_stages', array['projects.view']),
    ('site_visits', array['projects.view']),
    ('schedule_entries', array['schedule.view']),
    ('teams', array['schedule.view']),
    ('team_members', array['schedule.view']),
    ('purchases', array['purchases.view']),
    ('purchase_lines', array['purchases.view']),
    ('inventory_items', array['purchases.view']),
    ('inventory_movements', array['purchases.view']),
    ('suppliers', array['catalogue.view', 'purchases.view']),
    ('brands', array['catalogue.view']),
    ('equivalence_groups', array['catalogue.view']),
    ('materials', array['catalogue.view']),
    ('pricing_templates', array['catalogue.view']),
    ('product_packs', array['catalogue.view']),
    ('products', array['catalogue.view']),
    ('service_material_recipes', array['catalogue.view']),
    ('service_stages', array['catalogue.view']),
    ('services', array['catalogue.view']),
    ('spec_templates', array['catalogue.view']),
    ('system_components', array['catalogue.view']),
    ('system_variants', array['catalogue.view']),
    ('systems', array['catalogue.view']),
    ('wa_messages', array['inbox.manage']),
    ('wa_threads', array['inbox.manage'])
$$;

create or replace function private.audit_table_rule(p_table text)
returns text[]
language sql
immutable
set search_path = ''
as $$ select r.ways from private.audit_rules() r where r.tbl = p_table $$;

-- Tables whose rows carry costs, margins or values read only with costs.view (a select policy on
-- costs.view, or a column signed-in users can't select: the audit row holds it whole).
-- tests/db/quote-selection-private.test.ts keeps this list complete.
create or replace function private.audit_cost_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['quote_versions', 'quote_version_costs', 'pricing_templates', 'pricing_settings', 'service_items',
               'labour_rates', 'consumption_rates', 'extra_cost_items', 'material_prices', 'product_prices',
               'pack_preferred_suppliers', 'supplier_aliases', 'addendum_costs', 'subcontractor_agreements',
               'subcontractor_work', 'maintenance_requests', 'inventory_movements']
$$;

-- What the signed-in user may read in the audit log, per organization: the tables (approvals by kind:
-- approvals~quote / ~purchase / ~other) and '*' when he sees every project. Only organizations whose
-- audit log he may open.
create or replace function private.audit_visible()
returns table (org uuid, k text)
language sql
stable
security definer
set search_path = ''
as $$
  with orgs as (
    select m.organization_id as org, m.role, m.project_scope
    from public.memberships m
    where m.user_id = auth.uid() and m.status = 'active' and private.has_permission(m.organization_id, 'audit.view')
  ), held as (
    select o.org, p.perm from orgs o
    cross join unnest(array(select distinct unnest(r.ways) from private.audit_rules() r)
                      || array['costs.view', 'approvals.decide', 'quotes.view', 'purchases.view']) as w(way)
    cross join unnest(string_to_array(nullif(w.way, ''), '+')) as p(perm)
    where private.has_permission(o.org, p.perm)
    group by o.org, p.perm
  ), can as (
    select o.org, r.tbl
    from orgs o cross join private.audit_rules() r
    where r.tbl <> 'approvals'
      and exists (select 1 from unnest(r.ways) w(way)
                  where not exists (select 1 from unnest(string_to_array(nullif(w.way, ''), '+')) p(perm)
                                    where not exists (select 1 from held h where h.org = o.org and h.perm = p.perm)))
      and (r.tbl <> all (private.audit_cost_tables())
           or exists (select 1 from held h where h.org = o.org and h.perm = 'costs.view'))
  ), has as (
    select o.org,
           exists (select 1 from held h where h.org = o.org and h.perm in ('quotes.view', 'approvals.decide')) as general,
           exists (select 1 from held h where h.org = o.org and h.perm = 'purchases.view') as purchases,
           exists (select 1 from held h where h.org = o.org and h.perm in ('costs.view', 'approvals.decide')) as costs
    from orgs o
  )
  select org, tbl from can
  union all select org, 'approvals~other' from has where general
  union all select org, 'approvals~purchase' from has where general or purchases
  union all select org, 'approvals~quote' from has where general and costs
  union all select org, '*' from orgs where role = 'owner' or project_scope = 'all'
$$;

-- The project an audit row belongs to, as the table's own restrictive `<table>_project_scope` policy
-- finds it: the row's contract_id, a contract's own id, or through its parent (a purchase line's
-- purchase, a subcontractor's work / payment's agreement). A row that doesn't carry it (the client
-- page writes «client_accept» / «client_transfer_proof» rows by hand; a line whose purchase was
-- deleted) takes it from the record's own trail in the log. Null = no project (general stock…);
-- the zero id = a project-bound row whose project can't be told: hidden from a limited member.
create or replace function private.audit_trail_contract(p_table text, p_record text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select nullif(coalesce(a.after, a.before) ->> 'contract_id', '')::uuid
     from public.audit_log a
     where a.table_name = p_table and a.record_id = p_record and coalesce(a.after, a.before) ? 'contract_id'
     order by a.id desc limit 1),
    case when exists (select 1 from public.audit_log a
                      where a.table_name = p_table and a.record_id = p_record and coalesce(a.after, a.before) ? 'contract_id')
         then null else '00000000-0000-0000-0000-000000000000'::uuid end)
$$;

create or replace function private.audit_row_contract(p_table text, p_row jsonb, p_record text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_parent text;
  v_contract uuid;
begin
  if p_table = 'contracts' then
    return coalesce(nullif(p_row ->> 'id', ''), p_record)::uuid;
  elsif p_table = 'purchase_lines' then
    v_parent := p_row ->> 'purchase_id';
    v_contract := private.purchase_contract(v_parent::uuid);
    if v_contract is null and not exists (select 1 from public.purchases x where x.id = v_parent::uuid) then
      return private.audit_trail_contract('purchases', v_parent);
    end if;
    return v_contract;
  elsif p_table in ('subcontractor_payments', 'subcontractor_work') then
    v_parent := p_row ->> 'agreement_id';
    v_contract := private.agreement_contract(v_parent::uuid);
    if v_contract is null and not exists (select 1 from public.subcontractor_agreements x where x.id = v_parent::uuid) then
      return private.audit_trail_contract('subcontractor_agreements', v_parent);
    end if;
    return v_contract;
  elsif p_row ? 'contract_id' then
    return nullif(p_row ->> 'contract_id', '')::uuid;
  elsif exists (select 1 from information_schema.columns c
                where c.table_schema = 'public' and c.table_name = p_table and c.column_name = 'contract_id') then
    return private.audit_trail_contract(p_table, p_record);
  end if;
  return null;
end;
$$;

-- For a member limited to some projects: both sides of the change belong to projects he sees (a row
-- moved from one project to another shows only to who sees both). Called only for such members.
create or replace function private.audit_row_project_ok(p_org uuid, p_table text, p_record text, p_before jsonb, p_after jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(bool_and(c is null or private.can_access_contract(p_org, c)), true)
  from (select private.audit_row_contract(p_table, x, p_record) as c
        from unnest(array[coalesce(p_before, p_after), coalesce(p_after, p_before)]) x) s
$$;

revoke all on function private.audit_rules() from public;
revoke all on function private.audit_table_rule(text) from public;
revoke all on function private.audit_cost_tables() from public;
revoke all on function private.audit_row_contract(text, jsonb, text) from public;
revoke all on function private.audit_trail_contract(text, text) from public;
revoke all on function private.audit_visible() from public;
revoke all on function private.audit_row_project_ok(uuid, text, text, jsonb, jsonb) from public;
grant execute on function private.audit_visible() to authenticated;
grant execute on function private.audit_row_project_ok(uuid, text, text, jsonb, jsonb) to authenticated;

drop policy audit_log_select on public.audit_log;
drop policy audit_log_costs on public.audit_log;
create policy audit_log_select on public.audit_log for select to authenticated
  using (organization_id in (select v.org from private.audit_visible() v));
create policy audit_log_table_permission on public.audit_log as restrictive for select to authenticated
  using ((organization_id,
          case when table_name = 'approvals'
               then 'approvals~' || case coalesce(after, before) ->> 'entity' when 'quote' then 'quote' when 'purchase' then 'purchase' else 'other' end
               else table_name end) in (select v.org, v.k from private.audit_visible() v)
         and ((organization_id, '*') in (select v.org, v.k from private.audit_visible() v)
              or private.audit_row_project_ok(organization_id, table_name, record_id, before, after)));

-- Anyone could write an audit row of any table and content through log_event (review: a forged
-- «organizations» change shown to every reader). Nothing in the app calls it.
revoke execute on function public.log_event(uuid, text, text, text, jsonb) from authenticated;
