-- His tax invoice's file on a voucher to a subcontractor (Saleh, 17 Dec 2026: «هل في مكان ارفع فيه صورة
-- الفاتوره الضريبيه بعد ما ادفع؟» → «اي اضيفهم»). Optional: a photo or PDF of the invoice he issued for
-- the payment, attached when paying or any time later — beside its invoice number. The server uploads the
-- file to the private bucket transfer-proofs at <org>/<contract>/subinv-<uuid>.<ext> (the bucket's
-- policies: finance.view + project access), then public.set_sub_invoice_file names it. One file per voucher;
-- a new one replaces it (the function returns the old path, the server removes it). The file is kept in a
-- table of its own, so a cancelled voucher (moved to subcontractor_payments_void with the same id) keeps it.
-- Allowed whatever Qoyod has: it is a document attached, no figure changes.
-- Non-destructive: one new table, one function, one audit line.

create table public.subcontractor_invoice_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- the voucher (no foreign key: a cancelled voucher moves to subcontractor_payments_void with its id)
  payment_id uuid not null unique,
  agreement_id uuid not null references public.subcontractor_agreements (id) on delete restrict,
  contract_id uuid not null references public.contracts (id) on delete restrict,
  path text not null unique,
  file_type text not null check (file_type in ('image/jpeg', 'image/png', 'application/pdf')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);
create index subcontractor_invoice_files_contract on public.subcontractor_invoice_files (contract_id);

alter table public.subcontractor_invoice_files enable row level security;
create policy subcontractor_invoice_files_select on public.subcontractor_invoice_files for select to authenticated
  using (((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')))
         or (select private.has_permission(organization_id, 'finance.view')));
create policy subcontractor_invoice_files_project_scope on public.subcontractor_invoice_files as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, contract_id))
  with check (private.can_access_contract(organization_id, contract_id));
revoke all on public.subcontractor_invoice_files from public, anon, authenticated;
grant select on public.subcontractor_invoice_files to authenticated;
grant all on public.subcontractor_invoice_files to service_role;
select private.enable_audit('public.subcontractor_invoice_files');

-- Attach / replace (p_path) or remove (null) the file of a live voucher. finance.manage + the project.
-- Returns the path it replaced or removed (null when none), for the server to delete that file.
create or replace function public.set_sub_invoice_file(p_payment uuid, p_path text, p_type text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.subcontractor_payments;
  g public.subcontractor_agreements;
  v_old public.subcontractor_invoice_files;
  v_ext text;
begin
  select * into p from public.subcontractor_payments where id = p_payment and method <> 'offset';
  if p.id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into g from public.subcontractor_agreements where id = p.agreement_id;
  if g.id is null or g.contract_id is null or not private.is_member(p.organization_id)
     or not private.has_permission(p.organization_id, 'finance.manage')
     or not private.can_access_contract(p.organization_id, g.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- serialised with another attach of the same voucher (and with its cancellation)
  perform 1 from public.subcontractor_payments where id = p.id for update;
  if not found then
    raise exception 'payment cancelled' using errcode = '22023';
  end if;
  select * into v_old from public.subcontractor_invoice_files where payment_id = p.id;
  if p_path is null then
    if p_type is not null then
      raise exception 'invalid file' using errcode = '22023';
    end if;
    delete from public.subcontractor_invoice_files where payment_id = p.id;
    return v_old.path;
  end if;
  -- sent again after a lost answer: already this file
  if v_old.path = p_path and v_old.file_type = p_type then
    return null;
  end if;
  v_ext := case p_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'application/pdf' then 'pdf' end;
  if v_ext is null
     or p_path !~ ('^' || p.organization_id::text || '/' || g.contract_id::text || '/subinv-[0-9a-f-]{36}\.' || v_ext || '$')
     or not exists (select 1 from storage.objects o where o.bucket_id = 'transfer-proofs' and o.name = p_path)
     or exists (select 1 from public.subcontractor_invoice_files x where x.path = p_path and x.payment_id <> p.id) then
    raise exception 'invalid file' using errcode = '22023';
  end if;
  insert into public.subcontractor_invoice_files (organization_id, payment_id, agreement_id, contract_id, path, file_type, created_by)
  values (p.organization_id, p.id, g.id, g.contract_id, p_path, p_type, auth.uid())
  on conflict (payment_id) do update set path = excluded.path, file_type = excluded.file_type, created_at = now(), created_by = excluded.created_by;
  return v_old.path;
end;
$$;
revoke all on function public.set_sub_invoice_file(uuid, text, text) from public, anon;
grant execute on function public.set_sub_invoice_file(uuid, text, text) to authenticated;

-- the audit log shows these rows to who reads his vouchers (the table's own select policy)
create or replace function private.audit_rules()
returns table (tbl text, ways text[])
language sql
immutable
set search_path = ''
as $$
  values
    ('booking_settings', array['']),
    -- the owner's own money (piece 5د-1): the owner alone, a way of its own (audit_visible)
    ('owner_movements', array['owner']),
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
    ('subcontractor_payments_void', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_payment_acks', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_agreement_versions', array['purchases.view+costs.view']),
    ('subcontractor_agreements', array['purchases.view+costs.view']),
    ('subcontractor_work', array['purchases.view+costs.view']),
    ('subcontractor_dues', array['purchases.view+costs.view']),
    ('subcontractor_orders', array['purchases.view+costs.view']),
    ('subcontractor_backcharges', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_receipts', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_credit_notes', array['purchases.view+costs.view', 'finance.view']),
    -- the file of his tax invoice on a voucher (Saleh, Dec 2026): read like his vouchers
    ('subcontractor_invoice_files', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_portal_links', array['purchases.manage']),
    ('subcontractors', array['purchases.view']),
    ('service_subcontractors', array['catalogue.view']),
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
    ('quote_sub_terms', array['quotes.view+costs.view']),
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
    ('maintenance_forwards', array['projects.view']),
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

