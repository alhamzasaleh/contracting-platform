-- Cancelling a subcontractor's payment voucher (Abdulaziz's sheet, piece 1 — approved by Saleh,
-- Dec 2026): the owner only, with a reason. The voucher keeps its SP number and is shown «ملغى»
-- with the reason (internal: his page says «ملغى» and the day only), who and when; it leaves every total by moving to its own table
-- (subcontractor_payments_void), so each reader of subcontractor_payments — his account, the cap,
-- stage dues, cash movements, Qoyod backfill, his page — no longer counts it without being rewritten.
-- Qoyod: jobs not sent yet are withdrawn; a WhatsApp «paid» still queued is dropped.

create table public.subcontractor_payments_void (
  id uuid primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  agreement_id uuid not null references public.subcontractor_agreements (id) on delete cascade,
  number text not null,
  paid_on date not null,
  amount numeric(14,2) not null,
  method text not null,
  reference text,
  note text,
  proof_path text,
  proof_type text,
  earned_then numeric(14,2),
  paid_before numeric(14,2),
  -- the dialog's key goes with it: «حفظ» again from that dialog never records it anew (Munira)
  client_key uuid,
  created_at timestamptz not null,
  created_by uuid references auth.users (id) on delete set null,
  cancelled_at timestamptz not null default now(),
  cancelled_by uuid references auth.users (id) on delete set null,
  reason text not null check (char_length(btrim(reason)) between 3 and 300),
  unique (organization_id, number)
);
create index subcontractor_payments_void_agreement_idx on public.subcontractor_payments_void (agreement_id);
alter table public.subcontractor_payments_void enable row level security;
revoke all on public.subcontractor_payments_void from anon;
-- users read only (RLS); written only by cancel_sub_payment
grant select on public.subcontractor_payments_void to authenticated;
grant all on public.subcontractor_payments_void to service_role;
create policy subcontractor_payments_void_select on public.subcontractor_payments_void for select to authenticated
  using (((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')))
         or (select private.has_permission(organization_id, 'finance.view')));
create policy subcontractor_payments_void_project_scope on public.subcontractor_payments_void as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, private.agreement_contract(agreement_id)))
  with check (private.can_access_contract(organization_id, private.agreement_contract(agreement_id)));
select private.enable_audit('public.subcontractor_payments_void');

-- Qoyod: what the voucher already sent there (set out in Abdulaziz's sheet)
create or replace function private.sub_payment_void_qoyod(p public.subcontractor_payments)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- withdrawn only when surely never in Qoyod (Abdulaziz's sheet, Dec 2026): queued and never
  -- claimed by the worker, or stopped before reaching Qoyod (missing:…). Anything else may be there:
  -- its reversal (journal entry / debit note read from Qoyod itself) isn't built yet, so the
  -- cancellation is refused rather than leave Qoyod saying the money went out.
  if exists (select 1 from public.qoyod_sync_jobs j
             where j.entity_id = p.id
               and not ((j.status = 'queued' and j.first_claimed_at is null)
                        or (j.status = 'failed' and coalesce(j.last_error, '') like 'missing:%'))) then
    raise exception 'sent to qoyod' using errcode = '55000';
  end if;
end;
$$;
revoke all on function private.sub_payment_void_qoyod(public.subcontractor_payments) from public;

create or replace function public.cancel_sub_payment(p_payment uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.subcontractor_payments;
begin
  select * into p from public.subcontractor_payments where id = p_payment;
  -- a page opened before the cancellation: said as such (Munira)
  if p.id is null and exists (select 1 from public.subcontractor_payments_void v where v.id = p_payment and private.is_owner(v.organization_id)) then
    raise exception 'already cancelled' using errcode = '22023';
  end if;
  if p.id is null or not private.is_owner(p.organization_id)
     or not private.can_access_contract(p.organization_id, private.agreement_contract(p.agreement_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 300 then
    raise exception 'reason required' using errcode = '22023';
  end if;
  -- serialised with payments on the same agreement (the cap and the snapshot lock it too)
  perform 1 from public.subcontractor_agreements where id = p.agreement_id for update;
  select * into p from public.subcontractor_payments where id = p_payment for update;
  if p.id is null then
    raise exception 'already cancelled' using errcode = '22023';
  end if;
  -- Qoyod: the jobs are locked against the worker, then withdrawn only when surely never sent
  perform 1 from public.qoyod_sync_jobs j where j.entity_id = p.id for update;
  perform private.sub_payment_void_qoyod(p);
  delete from public.qoyod_sync_jobs j where j.entity_id = p.id;
  -- the «paid» WhatsApp not sent yet
  -- (one being sent right now is left to the sender — bug-hunter)
  update public.client_messages set status = 'failed', last_error = 'voucher_cancelled'
  where organization_id = p.organization_id and dedupe_key = 'sp:' || p.id and status = 'queued'
    and (claimed_until is null or claimed_until < now());
  insert into public.subcontractor_payments_void (id, organization_id, agreement_id, number, paid_on, amount, method, reference, note,
                                                  proof_path, proof_type, earned_then, paid_before, client_key, created_at, created_by, cancelled_by, reason)
  values (p.id, p.organization_id, p.agreement_id, p.number, p.paid_on, p.amount, p.method, p.reference, p.note,
          p.proof_path, p.proof_type, p.earned_then, p.paid_before, p.client_key, p.created_at, p.created_by, auth.uid(), btrim(p_reason));
  delete from public.subcontractor_payments where id = p.id;
  -- the vouchers recorded after it no longer count it as paid before them (Munira)
  perform set_config('app.sub_void', 'on', true);
  update public.subcontractor_payments x set paid_before = greatest(x.paid_before - p.amount, 0)
  -- the vouchers that counted it (private.sub_payment_snapshot): dated on its day or after it AND entered
  -- after it — a voucher entered before one dated back never counted it (Munira)
  where x.agreement_id = p.agreement_id and x.paid_before is not null
    and x.paid_on >= p.paid_on and x.created_at > p.created_at;
  perform set_config('app.sub_void', 'off', true);
  return p.number;
end;
$$;
revoke all on function public.cancel_sub_payment(uuid, text) from public, anon;
grant execute on function public.cancel_sub_payment(uuid, text) to authenticated;

-- the audit log reads the cancelled vouchers like the vouchers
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
    ('subcontractor_payments_void', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_agreements', array['purchases.view+costs.view']),
    ('subcontractor_work', array['purchases.view+costs.view']),
    ('subcontractor_dues', array['purchases.view+costs.view']),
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
  elsif p_table in ('subcontractor_payments', 'subcontractor_work', 'subcontractor_payments_void') then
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

-- his page: the vouchers cancelled on his projects, said «ملغى» (no amount counted); the owner's
-- reason stays internal (staff notes never reach his page — 20270306000005)
create or replace function public.subcontractor_portal_voids(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('agreement_id', v.agreement_id, 'number', v.number, 'paid_on', v.paid_on, 'amount', v.amount,
                                                       'cancelled_at', (v.cancelled_at at time zone 'Asia/Riyadh')::date) order by v.paid_on)
                   from public.subcontractor_payments_void v join public.subcontractor_agreements a on a.id = v.agreement_id
                   where v.organization_id = l.organization_id and a.subcontractor_id = l.subcontractor_id), '[]'::jsonb);
end;
$$;
revoke all on function public.subcontractor_portal_voids(text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_voids(text, text) to service_role;

-- an agreement with a cancelled voucher keeps its project too (bug-hunter): the voucher stays printed on it
create or replace function private.guard_agreement_contract()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.contract_id is distinct from old.contract_id
     and (exists (select 1 from public.subcontractor_payments p where p.agreement_id = old.id)
          or exists (select 1 from public.subcontractor_payments_void v where v.agreement_id = old.id)
          or exists (select 1 from public.subcontractor_work w where w.agreement_id = old.id)) then
    raise exception 'agreement has records' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.guard_agreement_contract() from public, anon, authenticated;

-- His copy of a cancelled voucher (integration review, Dec 2026): the link he may already hold opens it
-- stamped «ملغى» with its day — never the owner's reason (an internal note) — instead of «not found».
-- `schedule` names the account line of a stages agreement («الدفعات المستحقة حتى تاريخه»).
create or replace function public.subcontractor_portal_voucher(p_number text, p_token text, p_voucher text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  p public.subcontractor_payments;
  v public.subcontractor_payments_void;
  g public.subcontractor_agreements;
  o public.organizations;
  a_id uuid;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null or p_voucher is null or char_length(p_voucher) > 30 then
    return null;
  end if;
  select x.* into p from public.subcontractor_payments x join public.subcontractor_agreements a on a.id = x.agreement_id
  where x.number = p_voucher and x.organization_id = l.organization_id and a.subcontractor_id = l.subcontractor_id;
  if p.id is null then
    select x.* into v from public.subcontractor_payments_void x join public.subcontractor_agreements a on a.id = x.agreement_id
    where x.number = p_voucher and x.organization_id = l.organization_id and a.subcontractor_id = l.subcontractor_id;
    if v.id is null then
      return null;
    end if;
  end if;
  a_id := coalesce(p.agreement_id, v.agreement_id);
  select * into g from public.subcontractor_agreements where id = a_id;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'cr_number', o.cr_number, 'vat_number', o.vat_number, 'phone', o.phone,
                              'city', o.city, 'address', o.address, 'signatory_name', o.signatory_name, 'signatory_title', o.signatory_title, 'logo_path', o.logo_path, 'brand', o.brand),
    'voucher', case when p.id is not null then
        jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'reference', p.reference, 'note', p.note,
                           'earned_then', p.earned_then, 'paid_before', p.paid_before, 'cancelled', null)
      else
        jsonb_build_object('number', v.number, 'paid_on', v.paid_on, 'amount', v.amount, 'method', v.method, 'reference', v.reference, 'note', v.note,
                           'earned_then', null, 'paid_before', null,
                           'cancelled', jsonb_build_object('on', (v.cancelled_at at time zone 'Asia/Riyadh')::date))
      end,
    'subcontractor', (select jsonb_build_object('number', s.number, 'name', s.name, 'iban', s.iban) from public.subcontractors s where s.id = g.subcontractor_id),
    'agreement', (select jsonb_build_object('contract', c.number, 'client', cl.name, 'title', c.title, 'scope', g.scope, 'schedule', g.schedule)
                  from public.contracts c join public.clients cl on cl.id = c.client_id where c.id = g.contract_id));
end;
$$;
revoke all on function public.subcontractor_portal_voucher(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_voucher(text, text, text) to service_role;

-- A payment dialog whose voucher was cancelled while its answer was lost: «حفظ» again must not record
-- it a second time (Munira, Dec 2026). The key of a cancelled voucher is refused.
create unique index subcontractor_payments_void_key on public.subcontractor_payments_void (organization_id, client_key) where client_key is not null;

create or replace function private.sub_payment_key_cancelled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.client_key is not null and exists (
    select 1 from public.subcontractor_payments_void v where v.organization_id = new.organization_id and v.client_key = new.client_key
  ) then
    raise exception 'payment cancelled' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.sub_payment_key_cancelled() from public, anon, authenticated;

create trigger subcontractor_payments_key_cancelled
  before insert on public.subcontractor_payments
  for each row execute function private.sub_payment_key_cancelled();
