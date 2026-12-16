-- Piece 5أ (Abdulaziz's sheet, Dec 2026): «استلمتها» / «ما وصلتني بعد» on the subcontractor's own page.
-- His answer on a voucher (SP-) is kept apart from the voucher: nothing about his money moves and the voucher
-- row (with its VAT / link triggers) is never written. Keyed by the voucher's id with no foreign key, so a
-- cancelled voucher (moved to subcontractor_payments_void with the same id) keeps the answer given before.

create table public.subcontractor_payment_acks (
  payment_id uuid primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  agreement_id uuid not null,
  contract_id uuid references public.contracts (id) on delete cascade,
  subcontractor_id uuid not null references public.subcontractors (id) on delete cascade,
  status text not null check (status in ('received', 'reported')),
  received_at timestamptz,
  reported_at timestamptz,
  note text check (note is null or char_length(note) between 3 and 300),
  -- the device of his latest answer (staff see it as «iPhone · Safari»); the IP is kept apart (below)
  user_agent text check (user_agent is null or char_length(user_agent) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  check ((status = 'received') = (received_at is not null)),
  check (status = 'received' or reported_at is not null)
);
create index subcontractor_payment_acks_sub_idx on public.subcontractor_payment_acks (subcontractor_id);
create index subcontractor_payment_acks_contract_idx on public.subcontractor_payment_acks (contract_id);
alter table public.subcontractor_payment_acks enable row level security;
-- written only by the page's function (service role); staff read it like his vouchers
revoke all on public.subcontractor_payment_acks from public, anon, authenticated;
grant select on public.subcontractor_payment_acks to authenticated;
grant all on public.subcontractor_payment_acks to service_role;

-- The evidence of each answer (IP, device, the link it came through), one row per answer so a
-- confirmation after a report never writes over the report's. Never shown on a screen (PDPL: least data),
-- out of the API (schema private), read by nobody but the database.
create table private.subcontractor_payment_ack_evidence (
  id bigint generated always as identity primary key,
  payment_id uuid not null,
  status text not null check (status in ('received', 'reported')),
  ip text check (ip is null or char_length(ip) <= 64),
  user_agent text check (user_agent is null or char_length(user_agent) <= 500),
  link_id uuid,
  at timestamptz not null default now()
);
create index subcontractor_payment_ack_evidence_payment_idx on private.subcontractor_payment_ack_evidence (payment_id);
revoke all on private.subcontractor_payment_ack_evidence from public, anon, authenticated;
create policy subcontractor_payment_acks_select on public.subcontractor_payment_acks for select to authenticated
  using (((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')))
         or (select private.has_permission(organization_id, 'finance.view')));
create policy subcontractor_payment_acks_project_scope on public.subcontractor_payment_acks as restrictive for all to authenticated
  using (contract_id is null or private.can_access_contract(organization_id, contract_id))
  with check (contract_id is null or private.can_access_contract(organization_id, contract_id));

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring', 'sub_payment_not_received'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring', 'sub_payment_not_received'));

-- He answers on one of his live vouchers. Null = his link isn't valid (expired / revoked / stopped).
-- received: final; a second one returns the first. reported: once, before any confirmation.
create or replace function public.subcontractor_portal_payment_ack(p_number text, p_token text, p_voucher text, p_action text,
                                                                   p_note text, p_ip text, p_user_agent text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  p public.subcontractor_payments;
  g public.subcontractor_agreements;
  s public.subcontractors;
  a public.subcontractor_payment_acks;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_after_report boolean := false;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  if p_action is null or p_action not in ('received', 'reported') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  -- his own live voucher only (a cancelled one, another's, or none: the same answer, nothing said about it)
  select x.* into p from public.subcontractor_payments x
  join public.subcontractor_agreements y on y.id = x.agreement_id
  where x.organization_id = l.organization_id and x.number = p_voucher and y.subcontractor_id = l.subcontractor_id
  for update of x;
  if p.id is null then
    raise exception 'payment not found' using errcode = '22023';
  end if;
  select * into g from public.subcontractor_agreements where id = p.agreement_id;
  select * into s from public.subcontractors where id = l.subcontractor_id;
  select * into a from public.subcontractor_payment_acks where payment_id = p.id for update;

  if p_action = 'received' then
    if a.status = 'received' then
      return jsonb_build_object('status', a.status, 'received_at', a.received_at, 'reported_at', a.reported_at, 'note', a.note);
    end if;
    if a.payment_id is null then
      insert into public.subcontractor_payment_acks (payment_id, organization_id, agreement_id, contract_id, subcontractor_id, status, received_at, user_agent)
      values (p.id, p.organization_id, p.agreement_id, g.contract_id, s.id, 'received', now(), left(p_user_agent, 500))
      returning * into a;
    else
      v_after_report := true;
      update public.subcontractor_payment_acks set status = 'received', received_at = now(), user_agent = left(p_user_agent, 500)
      where payment_id = p.id returning * into a;
    end if;
  else
    if a.status = 'received' then
      raise exception 'already received' using errcode = '22023';
    elsif a.status = 'reported' then
      raise exception 'already reported' using errcode = '22023';
    end if;
    if v_note is not null and char_length(v_note) not between 3 and 300 then
      raise exception 'invalid note' using errcode = '22023';
    end if;
    insert into public.subcontractor_payment_acks (payment_id, organization_id, agreement_id, contract_id, subcontractor_id, status, reported_at, note, user_agent)
    values (p.id, p.organization_id, p.agreement_id, g.contract_id, s.id, 'reported', now(), v_note, left(p_user_agent, 500))
    returning * into a;
  end if;
  insert into private.subcontractor_payment_ack_evidence (payment_id, status, ip, user_agent, link_id)
  values (p.id, a.status, left(p_ip, 64), left(p_user_agent, 500), l.id);

  -- his own action in the audit log (not a staff member); the device, never the IP
  insert into public.audit_log (organization_id, actor_id, action, table_name, record_id, after)
  values (p.organization_id, null, 'subcontractor_payment_' || case when p_action = 'received' then 'received' else 'not_received' end,
          'subcontractor_payment_acks', p.id::text,
          jsonb_build_object('voucher', p.number, 'subcontractor', s.name, 'amount', p.amount, 'status', a.status, 'note', a.note,
                             'user_agent', a.user_agent, 'contract_id', g.contract_id, 'agreement_id', g.id));
  -- finance hears of a report, and of a confirmation after one (a plain confirmation tells nobody)
  if p_action = 'reported' or v_after_report then
    perform private.notify(p.organization_id, 'finance.manage', 'sub_payment_not_received',
      jsonb_build_object('name', s.name, 'number', s.number, 'voucher', p.number, 'amount', p.amount, 'note', a.note,
                         'received', v_after_report, 'contract', (select c.number from public.contracts c where c.id = g.contract_id)),
      '/projects/subcontractors/' || s.number, 'sub_ack:' || p.id || ':' || a.status, g.contract_id, 'costs.view');
  end if;
  return jsonb_build_object('status', a.status, 'received_at', a.received_at, 'reported_at', a.reported_at, 'note', a.note);
end;
$$;
revoke all on function public.subcontractor_portal_payment_ack(text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_payment_ack(text, text, text, text, text, text, text) to service_role;

-- His answers on his live vouchers, by voucher number (his page and his printed copies). Null = link not valid.
create or replace function public.subcontractor_portal_payment_acks(p_number text, p_token text)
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
    select jsonb_agg(jsonb_build_object('voucher', x.number, 'status', a.status, 'received_at', a.received_at, 'reported_at', a.reported_at, 'note', a.note)
                     order by x.number)
    from public.subcontractor_payment_acks a
    join public.subcontractor_payments x on x.id = a.payment_id
    where a.subcontractor_id = l.subcontractor_id and a.organization_id = l.organization_id), '[]'::jsonb);
end;
$$;
revoke all on function public.subcontractor_portal_payment_acks(text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_payment_acks(text, text) to service_role;

-- the audit log: his answers read like his vouchers, by the voucher's project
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
    ('subcontractor_payment_acks', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_agreements', array['purchases.view+costs.view']),
    ('subcontractor_work', array['purchases.view+costs.view']),
    ('subcontractor_dues', array['purchases.view+costs.view']),
    ('subcontractor_backcharges', array['purchases.view+costs.view', 'finance.view']),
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

