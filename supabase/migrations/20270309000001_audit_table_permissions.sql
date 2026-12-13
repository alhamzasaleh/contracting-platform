-- The audit log keeps every row whole (owner, Dec 2026). A member given the audit log reads an audited
-- table's rows only with the permission that table itself is read with: salaries need hr.view, invoices,
-- receipts and the bank balance finance.view… — never more through the log than on the page.
-- Non-destructive: one rule function and one restrictive policy; audit_log_costs stays as it is.

-- The ways a table is read: each element is one way, its permissions joined by '+' ('' = any member).
-- Null = a table nobody described here: its audit rows are hidden (tests/db/audit-permissions.test.ts
-- fails until it is added, and checks every rule names exactly its table's own read permissions).
create or replace function private.audit_table_rule(p_table text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_table
    when 'booking_settings' then array['']
    when 'memberships' then array['']
    when 'organizations' then array['']
    when 'project_members' then array['']
    when 'permission_delegations' then array['members.manage']
    when 'member_invitations' then array['members.manage']
    -- salaries and staff
    when 'employees' then array['hr.view']
    when 'employee_advances' then array['hr.view']
    when 'employee_cost_items' then array['hr.view']
    when 'payroll_lines' then array['hr.view']
    when 'payroll_runs' then array['hr.view']
    -- money
    when 'client_receipts' then array['finance.view']
    when 'credit_notes' then array['finance.view']
    when 'finance_settings' then array['finance.view']
    when 'invoices' then array['finance.view']
    when 'transfer_proofs' then array['finance.view']
    when 'contracts' then array['finance.view', 'quotes.view']
    when 'contract_payments' then array['finance.view', 'quotes.view']
    when 'addenda' then array['quotes.view', 'finance.view']
    when 'contract_measurements' then array['quotes.view', 'finance.view']
    when 'input_vat_periods' then array['finance.view', 'costs.view']
    when 'qoyod_settings' then array['settings.manage', 'finance.view']
    when 'commission_payments' then array['finance.view', 'costs.view', 'marketers.manage']
    when 'marketer_commissions' then array['finance.view', 'costs.view', 'marketers.manage']
    when 'marketers' then array['marketers.manage', 'finance.view']
    when 'marketer_portal_links' then array['marketers.manage']
    when 'petty_cash_accounts' then array['finance.view', 'purchases.view+costs.view']
    when 'petty_cash_entries' then array['finance.view', 'purchases.view+costs.view']
    when 'subcontractor_payments' then array['purchases.view+costs.view', 'finance.view']
    when 'subcontractor_agreements' then array['purchases.view+costs.view']
    when 'subcontractor_work' then array['purchases.view+costs.view']
    when 'subcontractor_portal_links' then array['purchases.manage']
    when 'subcontractors' then array['purchases.view']
    -- costs and prices
    when 'addendum_costs' then array['costs.view']
    when 'consumption_rates' then array['costs.view']
    when 'extra_cost_items' then array['costs.view']
    when 'labour_rates' then array['costs.view']
    when 'material_prices' then array['costs.view']
    when 'pack_preferred_suppliers' then array['costs.view']
    when 'pricing_settings' then array['costs.view']
    when 'product_prices' then array['costs.view']
    when 'service_items' then array['costs.view']
    when 'supplier_aliases' then array['costs.view']
    when 'quote_version_costs' then array['quotes.view+costs.view']
    -- sales
    when 'quotes' then array['quotes.view']
    when 'quote_versions' then array['quotes.view']
    when 'client_portal_links' then array['quotes.view']
    when 'contract_templates' then array['quotes.view']
    when 'approvals' then array['quotes.view', 'approvals.decide', 'purchases.view']
    when 'clients' then array['clients.view']
    when 'surveys' then array['clients.view']
    when 'survey_rooms' then array['clients.view']
    when 'service_requests' then array['clients.view']
    -- projects
    when 'client_notes' then array['projects.view']
    when 'maintenance_requests' then array['projects.view']
    when 'progress_updates' then array['projects.view']
    when 'project_sites' then array['projects.view', 'projects.manage']
    when 'project_stages' then array['projects.view']
    when 'site_visits' then array['projects.view']
    when 'schedule_entries' then array['schedule.view']
    when 'teams' then array['schedule.view']
    when 'team_members' then array['schedule.view']
    -- purchases and stock
    when 'purchases' then array['purchases.view']
    when 'purchase_lines' then array['purchases.view']
    when 'inventory_items' then array['purchases.view']
    when 'inventory_movements' then array['purchases.view']
    when 'suppliers' then array['catalogue.view', 'purchases.view']
    -- catalogue
    when 'brands' then array['catalogue.view']
    when 'equivalence_groups' then array['catalogue.view']
    when 'materials' then array['catalogue.view']
    when 'pricing_templates' then array['catalogue.view']
    when 'product_packs' then array['catalogue.view']
    when 'products' then array['catalogue.view']
    when 'service_material_recipes' then array['catalogue.view']
    when 'service_stages' then array['catalogue.view']
    when 'services' then array['catalogue.view']
    when 'spec_templates' then array['catalogue.view']
    when 'system_components' then array['catalogue.view']
    when 'system_variants' then array['catalogue.view']
    when 'systems' then array['catalogue.view']
    when 'wa_messages' then array['inbox.manage']
    when 'wa_threads' then array['inbox.manage']
  end
$$;

-- Does the signed-in user read this audit row's table? An approval's purchases.view way holds only for
-- a purchase's approval, as on the approvals table itself.
create or replace function private.audit_row_ok(p_org uuid, p_table text, p_row jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(bool_or(
           (way <> 'purchases.view' or p_table <> 'approvals' or p_row ->> 'entity' = 'purchase')
           and not exists (
             select 1 from unnest(string_to_array(nullif(way, ''), '+')) as perm
             where not private.has_permission(p_org, perm))
           and private.is_member(p_org)), false)
  from unnest(private.audit_table_rule(p_table)) as way
$$;

revoke all on function private.audit_table_rule(text) from public;
revoke all on function private.audit_row_ok(uuid, text, jsonb) from public;
grant execute on function private.audit_row_ok(uuid, text, jsonb) to authenticated;

create policy audit_log_table_permission on public.audit_log as restrictive for select to authenticated
  using ((select private.audit_row_ok(organization_id, table_name, coalesce(after, before))));
