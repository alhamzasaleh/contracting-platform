-- Piece 4ز (Abdulaziz's sheet, Dec 2026; Saleh: «موافق على التوصيات»): a maintenance request that isn't the
-- subcontractor's defect (new work, or damage by the client's use — `covered = false`) becomes paid extra work:
--   * the client: an additional-works addendum (AD-) on the same contract, linked to the request
--     (`addenda.maintenance_request_id`, one live addendum per request), no extra days — the addendum's own
--     approval, acceptance, payment, invoice and receipt as today;
--   * the subcontractor: once the client accepted that addendum (never before — §3.8), staff offer him a work
--     order (`subcontractor_orders`: his price only, never the client's) which he accepts or declines from his
--     page; accepting opens a lump, weekly agreement on the same contract (his VAT by piece 2a), declining needs
--     a reason and staff may offer it to another;
--   * his cost (before the VAT we recover) is the addendum's estimated other cost, so the project's estimate
--     and the order's margin read it; his recorded work is the project's actual cost as for any agreement.
-- WhatsApp `sub_order` (no numbers). Staff are told his answer (`sub_order_answer`).

-- 1) the addendum names its request ----------------------------------------------------------------------
alter table public.addenda add column maintenance_request_id uuid references public.maintenance_requests (id) on delete set null;
create unique index addenda_one_per_request on public.addenda (maintenance_request_id)
  where maintenance_request_id is not null and status not in ('rejected', 'cancelled');

create or replace function private.addendum_maintenance_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.maintenance_requests;
begin
  if tg_op = 'UPDATE' and new.maintenance_request_id is not distinct from old.maintenance_request_id then
    -- the days alone changed on a linked addendum (its editor in the project file): still none (Munira)
    if new.maintenance_request_id is not null and new.extra_days <> 0 then
      raise exception 'no extra days for a repair order' using errcode = '22023';
    end if;
    return new;
  end if;
  -- set when the addendum is made (or while it is still a draft); a request never moves once sent
  if tg_op = 'UPDATE' and old.status <> 'draft' then
    raise exception 'addendum request locked' using errcode = '22023';
  end if;
  if new.maintenance_request_id is null then
    return new;
  end if;
  select * into r from public.maintenance_requests where id = new.maintenance_request_id;
  if r.id is null or r.organization_id <> new.organization_id or r.contract_id <> new.contract_id then
    raise exception 'request not of this contract' using errcode = '22023';
  end if;
  -- an open request only (the card offers no more; Munira)
  if r.status not in ('open', 'in_progress') then
    raise exception 'request closed' using errcode = '22023';
  end if;
  -- only work the warranty doesn't cover is paid by the client
  if r.covered then
    raise exception 'request covered' using errcode = '22023';
  end if;
  if new.extra_days <> 0 then
    raise exception 'no extra days for a repair order' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.addendum_maintenance_link() from public;
create trigger addenda_maintenance_link before insert or update of maintenance_request_id, extra_days on public.addenda
  for each row execute function private.addendum_maintenance_link();

-- a request with a live addendum can't become «covered by the warranty» (the client was asked to pay it)
create or replace function private.maintenance_covered_addendum()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.covered and not old.covered and exists (
    select 1 from public.addenda a where a.maintenance_request_id = new.id and a.status not in ('rejected', 'cancelled')) then
    raise exception 'request has an addendum' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.maintenance_covered_addendum() from public;
create trigger maintenance_requests_covered_addendum before update of covered on public.maintenance_requests
  for each row execute function private.maintenance_covered_addendum();

-- 2) the order to the subcontractor -------------------------------------------------------------------
create table public.subcontractor_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contract_id uuid not null references public.contracts (id) on delete restrict,
  addendum_id uuid not null references public.addenda (id) on delete restrict,
  maintenance_id uuid references public.maintenance_requests (id) on delete set null,
  subcontractor_id uuid not null references public.subcontractors (id) on delete restrict,
  scope text not null check (char_length(scope) between 5 and 1000),
  -- his price as the agreement will carry it: with or before his VAT (piece 2a)
  amount numeric(12, 2) not null check (amount > 0),
  price_includes_vat boolean not null default false,
  status text not null default 'offered' check (status in ('offered', 'accepted', 'declined', 'withdrawn')),
  answered_at timestamptz,
  decline_reason text check (char_length(decline_reason) between 3 and 500),
  withdraw_reason text check (char_length(withdraw_reason) between 3 and 500),
  withdrawn_at timestamptz,
  withdrawn_by uuid references auth.users (id) on delete set null,
  agreement_id uuid references public.subcontractor_agreements (id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  check (status <> 'accepted' or agreement_id is not null)
);
create index subcontractor_orders_addendum_idx on public.subcontractor_orders (addendum_id, created_at);
create index subcontractor_orders_sub_idx on public.subcontractor_orders (subcontractor_id, created_at desc);
create index subcontractor_orders_contract_idx on public.subcontractor_orders (contract_id);
-- one live order per addendum (offered / accepted)
create unique index subcontractor_orders_one_live on public.subcontractor_orders (addendum_id) where status in ('offered', 'accepted');

alter table public.subcontractor_orders enable row level security;
revoke all on public.subcontractor_orders from anon, authenticated;
grant select on public.subcontractor_orders to authenticated;
-- his price is a cost: read like his agreements
create policy subcontractor_orders_select on public.subcontractor_orders for select to authenticated
  using ((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')));
create policy subcontractor_orders_project_scope on public.subcontractor_orders as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, contract_id))
  with check (private.can_access_contract(organization_id, contract_id));
select private.enable_audit('public.subcontractor_orders');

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

-- his price is a cost: its audit rows only with costs.view
create or replace function private.audit_cost_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['quote_versions', 'quote_version_costs', 'quote_sub_terms', 'pricing_templates', 'pricing_settings', 'service_items',
               'labour_rates', 'consumption_rates', 'extra_cost_items', 'material_prices', 'product_prices',
               'pack_preferred_suppliers', 'supplier_aliases', 'addendum_costs', 'subcontractor_agreements',
               'subcontractor_work', 'subcontractor_dues', 'maintenance_requests', 'inventory_movements',
               'subcontractor_agreement_versions', 'subcontractor_orders']
$$;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring', 'sub_payment_not_received', 'sub_agreement_signed', 'owner_advance', 'sub_order_answer'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring', 'sub_payment_not_received', 'sub_agreement_signed', 'owner_advance', 'sub_order_answer'));


-- WhatsApp to him (no numbers, his price only)
alter table public.client_messages drop constraint if exists client_messages_kind_check;
alter table public.client_messages add constraint client_messages_kind_check check (kind in (
  'receipt', 'maintenance_done', 'maintenance_received', 'maintenance_closed', 'maintenance_rejected',
  'payment_request', 'payment_late', 'transfer_rejected', 'stage_done', 'stage_final', 'measurement', 'addendum',
  'survey_booked', 'request_declined', 'partner_paid', 'sub_paid',
  'maintenance_update', 'stage_received', 'handover_done', 'warranty_ending', 'credit_due', 'refund_paid',
  'quote_pending', 'contract_pending', 'partner_reward_due', 'sub_agreement', 'salary_paid', 'document_expiry',
  'stage_update', 'sub_due', 'sub_warranty', 'sub_agreement_sign', 'sub_refund', 'sub_order'));

-- until when his page opens, read when the message is sent (piece 4ح) — the work order too (piece 4ز)
create or replace function public.client_message_sub_link(p_message uuid)
returns table (found boolean, until date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  m public.client_messages;
  v_ref text;
  v_sub uuid;
begin
  select * into m from public.client_messages where id = p_message;
  if m.id is null or m.kind not in ('sub_paid', 'sub_agreement', 'sub_warranty', 'sub_agreement_sign', 'sub_refund', 'sub_order') then
    return query select false, null::date;
    return;
  end if;
  v_ref := substring(coalesce(m.dedupe_key, '') from ':([0-9a-f-]{36})$');
  if v_ref is not null then
    if m.kind = 'sub_paid' then
      select g.subcontractor_id into v_sub from public.subcontractor_payments p join public.subcontractor_agreements g on g.id = p.agreement_id where p.id = v_ref::uuid;
      if v_sub is null then
        select g.subcontractor_id into v_sub from public.subcontractor_payments_void p join public.subcontractor_agreements g on g.id = p.agreement_id where p.id = v_ref::uuid;
      end if;
    elsif m.kind = 'sub_order' then
      select o.subcontractor_id into v_sub from public.subcontractor_orders o where o.id = v_ref::uuid;
    elsif m.kind = 'sub_refund' then
      select r.subcontractor_id into v_sub from public.subcontractor_receipts r where r.id = v_ref::uuid;
    elsif m.kind in ('sub_agreement', 'sub_agreement_sign') then
      select g.subcontractor_id into v_sub from public.subcontractor_agreements g where g.id = v_ref::uuid;
    else
      select f.subcontractor_id into v_sub from public.maintenance_forwards f where f.id = v_ref::uuid;
    end if;
  end if;
  return query select v_sub is not null, case when v_sub is null then null else private.sub_link_until(v_sub) end;
end;
$$;
revoke all on function public.client_message_sub_link(uuid) from public, anon, authenticated;
grant execute on function public.client_message_sub_link(uuid) to service_role;

-- 3) his figures: what he is paid (with his VAT when registered today) and what it costs us (before it)
create or replace function private.sub_order_split(p_sub uuid, p_org uuid, p_includes boolean, p_amount numeric, p_day date,
                                                   out net numeric, out vat numeric, out total numeric, out cost numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_number text;
  v_since date;
  v_rate numeric;
begin
  select s.vat_number, s.vat_since into v_number, v_since from public.subcontractors s where s.id = p_sub;
  select coalesce((select ps.vat_percent from public.pricing_settings ps where ps.organization_id = p_org), 15) into v_rate;
  if v_number is null or v_since is null or v_since > p_day or v_rate <= 0 then
    net := p_amount; vat := 0; total := p_amount;
  elsif p_includes then
    total := p_amount; net := round(p_amount / (1 + v_rate / 100), 2); vat := total - net;
  else
    net := p_amount; vat := round(p_amount * v_rate / 100, 2); total := net + vat;
  end if;
  -- what it costs us: before his VAT only when we recover it (the company is VAT-registered), else all of it —
  -- as the project's actual cost counts it (Munira)
  cost := case when exists (select 1 from public.organizations o where o.id = p_org and o.vat_number is not null) then net else total end;
end;
$$;
revoke all on function private.sub_order_split(uuid, uuid, boolean, numeric, date) from public;

-- 4) staff offer the order (the client accepted the addendum first)
create or replace function public.offer_sub_order(p_addendum uuid, p_sub uuid, p_scope text, p_amount numeric, p_includes_vat boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.addenda;
  s public.subcontractors;
  v_scope text := btrim(coalesce(p_scope, ''));
  v_includes boolean := coalesce(p_includes_vat, false);
  v_split record;
  v_id uuid;
begin
  select * into a from public.addenda where id = p_addendum for update;
  if a.id is null or not private.has_permission(a.organization_id, 'quotes.manage') or not private.has_permission(a.organization_id, 'costs.view') or not private.has_permission(a.organization_id, 'purchases.view')
     or not private.can_access_contract(a.organization_id, a.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if a.maintenance_request_id is null then
    raise exception 'addendum not from maintenance' using errcode = '22023';
  end if;
  -- §3.8: no work before the client accepted it
  if a.status <> 'accepted' then
    raise exception 'addendum not accepted' using errcode = '22023';
  end if;
  if char_length(v_scope) not between 5 and 1000 or p_amount is null or p_amount <= 0 or p_amount > 100000000 then
    raise exception 'invalid order' using errcode = '22023';
  end if;
  if private.text_has_phone(v_scope) then
    raise exception 'phone in the text' using errcode = '22023';
  end if;
  select * into s from public.subcontractors where id = p_sub and organization_id = a.organization_id;
  if s.id is null then
    raise exception 'subcontractor not found' using errcode = '22023';
  end if;
  if not s.is_active then
    raise exception 'subcontractor inactive' using errcode = '22023';
  end if;
  if exists (select 1 from public.subcontractor_orders o where o.addendum_id = a.id and o.status in ('offered', 'accepted')) then
    raise exception 'order already live' using errcode = '22023';
  end if;
  -- he answers from his page: an order he can't open is never sent
  if not exists (select 1 from public.subcontractor_portal_links l where l.subcontractor_id = s.id and l.revoked_at is null and l.expires_at > now()) then
    raise exception 'no live link' using errcode = '22023';
  end if;
  -- «with VAT» means something only for a subcontractor registered today
  select * into v_split from private.sub_order_split(s.id, a.organization_id, v_includes, p_amount, (now() at time zone 'Asia/Riyadh')::date);
  if v_split.vat = 0 then
    v_includes := false;
  end if;
  insert into public.subcontractor_orders (organization_id, contract_id, addendum_id, maintenance_id, subcontractor_id, scope, amount, price_includes_vat, created_by)
  values (a.organization_id, a.contract_id, a.id, a.maintenance_request_id, s.id, v_scope, round(p_amount, 2), v_includes, auth.uid())
  returning id into v_id;
  -- his cost before the VAT we recover is the addendum's estimated cost (the project's estimate and the margin read it)
  insert into public.addendum_costs (addendum_id, organization_id, contract_id, other_cost, created_by)
  values (a.id, a.organization_id, a.contract_id, v_split.cost, auth.uid())
  on conflict (addendum_id) do update set other_cost = excluded.other_cost, updated_at = now();
  perform private.message_to(a.organization_id, null, s.phone, s.name, 'sub_order',
    jsonb_build_object('project', (select c.number from public.contracts c where c.id = a.contract_id), 'amount', v_split.total),
    'sub_order:' || v_id);
  return v_id;
end;
$$;
revoke all on function public.offer_sub_order(uuid, uuid, text, numeric, boolean) from public, anon;
grant execute on function public.offer_sub_order(uuid, uuid, text, numeric, boolean) to authenticated;

create or replace function public.withdraw_sub_order(p_order uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.subcontractor_orders;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into o from public.subcontractor_orders where id = p_order for update;
  if o.id is null or not private.has_permission(o.organization_id, 'quotes.manage') or not private.has_permission(o.organization_id, 'costs.view') or not private.has_permission(o.organization_id, 'purchases.view')
     or not private.can_access_contract(o.organization_id, o.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  -- once he accepted it is his agreement: closed on his card like any other
  if o.status <> 'offered' then
    raise exception 'order not offered' using errcode = '22023';
  end if;
  update public.subcontractor_orders set status = 'withdrawn', withdraw_reason = v_reason, withdrawn_at = now(), withdrawn_by = auth.uid()
  where id = o.id;
  -- a message still waiting to go out never reaches him
  delete from public.client_messages m where m.kind = 'sub_order' and m.status = 'queued' and m.dedupe_key = 'sub_order:' || o.id;
end;
$$;
revoke all on function public.withdraw_sub_order(uuid, text) from public, anon;
grant execute on function public.withdraw_sub_order(uuid, text) to authenticated;

-- an addendum cancelled / rejected takes its offer back (an accepted order is his agreement already)
create or replace function private.addendum_orders_follow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('cancelled', 'rejected') and old.status is distinct from new.status then
    update public.subcontractor_orders set status = 'withdrawn', withdraw_reason = 'addendum_' || new.status, withdrawn_at = now()
    where addendum_id = new.id and status = 'offered';
  end if;
  return null;
end;
$$;
revoke all on function private.addendum_orders_follow() from public;
create trigger addenda_orders_follow after update of status on public.addenda
  for each row execute function private.addendum_orders_follow();

-- 5) staff: the orders with his name (a member reading the request may not read subcontractors)
create or replace function public.sub_order_list(p_org uuid)
returns table (id uuid, addendum_id uuid, maintenance_id uuid, contract_id uuid, subcontractor_id uuid, subcontractor_name text,
               subcontractor_number text, scope text, amount numeric, price_includes_vat boolean, net numeric, vat numeric, total numeric,
               cost numeric, status text, answered_at timestamptz, decline_reason text, withdraw_reason text, agreement_id uuid, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.addendum_id, o.maintenance_id, o.contract_id, o.subcontractor_id, s.name, s.number, o.scope, o.amount, o.price_includes_vat,
         x.net, x.vat, x.total, x.cost, o.status, o.answered_at, o.decline_reason, o.withdraw_reason, o.agreement_id, o.created_at
  from public.subcontractor_orders o
  join public.subcontractors s on s.id = o.subcontractor_id
  cross join lateral private.sub_order_split(o.subcontractor_id, o.organization_id, o.price_includes_vat, o.amount, (coalesce(o.answered_at, o.withdrawn_at, now()) at time zone 'Asia/Riyadh')::date) x
  where o.organization_id = p_org
    and private.has_permission(p_org, 'purchases.view') and private.has_permission(p_org, 'costs.view')
    and private.can_access_contract(p_org, o.contract_id)
  order by o.created_at
$$;
revoke all on function public.sub_order_list(uuid) from public, anon;
grant execute on function public.sub_order_list(uuid) to authenticated;

-- 6) his page: open offers and the last 10 answered or withdrawn; his price only
create or replace function public.subcontractor_portal_orders(p_number text, p_token text)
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
  return coalesce((
    select jsonb_agg(y.j order by y.open desc, y.at desc)
    from (
      select (o.status = 'offered') as open, o.created_at as at,
             row_number() over (partition by o.status = 'offered' order by o.created_at desc) as rn,
             jsonb_build_object('id', o.id, 'scope', o.scope, 'status', o.status, 'total', x.total, 'vat', x.vat, 'net', x.net,
                                'sent_on', (o.created_at at time zone 'Asia/Riyadh')::date,
                                'answered_on', (coalesce(o.answered_at, o.withdrawn_at) at time zone 'Asia/Riyadh')::date, 'reason', o.decline_reason,
                                'client', cl.name, 'title', c.title, 'city', coalesce(c.site_city, cl.city), 'district', coalesce(c.site_district, cl.district)) as j
      from public.subcontractor_orders o
      join public.contracts c on c.id = o.contract_id
      join public.clients cl on cl.id = c.client_id
      cross join lateral private.sub_order_split(o.subcontractor_id, o.organization_id, o.price_includes_vat, o.amount, (coalesce(o.answered_at, o.withdrawn_at, now()) at time zone 'Asia/Riyadh')::date) x
      -- a withdrawn one stays, said so: his WhatsApp may already have told him of it (Sara)
      where o.subcontractor_id = l.subcontractor_id
    ) y
    where y.open or y.rn <= 10
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.subcontractor_portal_orders(text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_orders(text, text) to service_role;

-- 7) his answer: accept → a lump, weekly agreement on the project; decline → a reason
create or replace function public.subcontractor_portal_answer_order(p_number text, p_token text, p_order uuid, p_accept boolean, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  o public.subcontractor_orders;
  s public.subcontractors;
  a public.addenda;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_agreement uuid;
  v_action text;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return false;
  end if;
  select * into o from public.subcontractor_orders where id = p_order and subcontractor_id = l.subcontractor_id for update;
  if o.id is null or o.status = 'withdrawn' then
    raise exception 'order not found' using errcode = '22023';
  end if;
  if o.status <> 'offered' then
    raise exception 'already answered' using errcode = '22023';
  end if;
  select * into s from public.subcontractors where id = o.subcontractor_id;
  if p_accept then
    select * into a from public.addenda where id = o.addendum_id;
    if a.status <> 'accepted' then
      raise exception 'order not found' using errcode = '22023';
    end if;
    if not s.is_active then
      raise exception 'subcontractor inactive' using errcode = '22023';
    end if;
    -- his price is the whole cost of the work (the order's margin counts it so): he supplies the materials (Abdulaziz's match)
    insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule, status, price_includes_vat, supplies, created_by)
    values (o.organization_id, o.subcontractor_id, o.contract_id, o.scope, 'lump', o.amount, 'weekly', 'active', o.price_includes_vat, 'sub', o.created_by)
    returning id into v_agreement;
    update public.subcontractor_orders set status = 'accepted', agreement_id = v_agreement, answered_at = now() where id = o.id;
    v_action := 'accepted';
  else
    if char_length(v_reason) not between 3 and 500 then
      raise exception 'a reason is required' using errcode = '22023';
    end if;
    update public.subcontractor_orders set status = 'declined', decline_reason = v_reason, answered_at = now() where id = o.id;
    v_action := 'declined';
  end if;
  -- his own action in the audit log (not a staff member)
  insert into public.audit_log (organization_id, actor_id, action, table_name, record_id, after)
  values (o.organization_id, null, 'subcontractor_order_' || v_action, 'subcontractor_orders', o.id::text,
          jsonb_build_object('subcontractor', s.name, 'reason', nullif(v_reason, '')));
  perform private.notify(o.organization_id, 'purchases.manage', 'sub_order_answer',
    jsonb_build_object('name', s.name, 'action', v_action, 'reason', nullif(v_reason, ''),
                       'contract', (select c.number from public.contracts c where c.id = o.contract_id)),
    '/projects/subcontractors/' || s.number, 'sub_order:' || o.id || ':' || v_action, o.contract_id, 'costs.view');
  -- an answer is a movement on his account: his link lives 90 days from now (piece 4b)
  perform private.extend_sub_link(s.id);
  return true;
end;
$$;
revoke all on function public.subcontractor_portal_answer_order(text, text, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_answer_order(text, text, uuid, boolean, text) to service_role;
