-- Piece 4هـ-2 (Abdulaziz's sheet, Saleh's decision, Dec 2026): when a subcontractor declined to repair a
-- defect in his work within the warranty and someone else repaired it, its cost is taken off what we owe
-- him — by hand, approved by the owner, never automatically.
--   * `subcontractor_backcharges`: one live deduction per request and subcontractor, only after he
--     declined that request (4هـ-1's record is the proof), the request resolved / closed, covered by the
--     warranty, amount ≤ the request's recorded cost (all live deductions on it together).
--   * recorded with finance.manage + costs.view + project access; the owner's own is approved at once,
--     anyone else's waits for approvals.decide (bell `sub_backcharge`, the home approvals card).
--   * an approved one counts like a payment: his balance, the oldest-first payday (sub_pay_due), the
--     «fell due» amount (mark_sub_due), the payment cap; and lowers the project's subcontractor cost.
--   * a VAT-registered subcontractor is refused until Saleh says which tax document goes with it.
--   * cancelled by the owner with a reason; its line stays «ملغى» and moves nothing.

create table public.subcontractor_backcharges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  subcontractor_id uuid not null references public.subcontractors (id) on delete restrict,
  agreement_id uuid not null references public.subcontractor_agreements (id) on delete restrict,
  contract_id uuid not null references public.contracts (id) on delete restrict,
  maintenance_id uuid not null references public.maintenance_requests (id) on delete restrict,
  forward_id uuid not null references public.maintenance_forwards (id) on delete restrict,
  amount numeric(14, 2) not null check (amount > 0),
  note text check (note is null or char_length(note) between 1 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null,
  auto boolean not null default false,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) between 3 and 300),
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);
create unique index subcontractor_backcharges_live on public.subcontractor_backcharges (maintenance_id, subcontractor_id)
  where status in ('pending', 'approved');
create index subcontractor_backcharges_sub on public.subcontractor_backcharges (subcontractor_id) where status = 'approved';
create index subcontractor_backcharges_contract on public.subcontractor_backcharges (contract_id);

alter table public.subcontractor_backcharges enable row level security;
-- read like his vouchers (finance.view, or purchases.view + costs.view), within the viewer's projects
create policy subcontractor_backcharges_select on public.subcontractor_backcharges for select to authenticated
  using (((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')))
         or (select private.has_permission(organization_id, 'finance.view')));
create policy subcontractor_backcharges_project_scope on public.subcontractor_backcharges as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, contract_id))
  with check (private.can_access_contract(organization_id, contract_id));
revoke all on public.subcontractor_backcharges from public, anon, authenticated;
grant select on public.subcontractor_backcharges to authenticated;
grant all on public.subcontractor_backcharges to service_role;
select private.enable_audit('public.subcontractor_backcharges');

-- what is taken off a subcontractor's balance: his approved deductions
create or replace function private.sub_backcharged(p_sub uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(b.amount), 0) from public.subcontractor_backcharges b where b.subcontractor_id = p_sub and b.status = 'approved'
$$;
revoke all on function private.sub_backcharged(uuid) from public;

-- the owner (and approvals.decide holders who see the project) told of one waiting
create or replace function private.backcharge_notify(b public.subcontractor_backcharges)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mr text;
  v_c text;
  v_name text;
begin
  select m.number into v_mr from public.maintenance_requests m where m.id = b.maintenance_id;
  select c.number into v_c from public.contracts c where c.id = b.contract_id;
  select s.name into v_name from public.subcontractors s where s.id = b.subcontractor_id;
  perform private.notify(b.organization_id, 'approvals.decide', 'sub_backcharge',
    -- approval_id: the bell decides it in place (decideFromDashboard falls back to decide_sub_backcharge)
    jsonb_build_object('number', v_mr, 'contract', v_c, 'name', v_name, 'amount', b.amount, 'approval_id', b.id),
    '/maintenance?r=' || v_mr, 'sub_backcharge:' || b.id, b.contract_id, 'costs.view');
end;
$$;
revoke all on function private.backcharge_notify(public.subcontractor_backcharges) from public;

-- record a deduction (finance.manage + costs.view + the project)
create or replace function public.record_sub_backcharge(p_request uuid, p_sub uuid, p_amount numeric, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.maintenance_requests;
  s public.subcontractors;
  v_forward uuid;
  v_last text;
  v_agreement uuid;
  v_live numeric;
  v_owner boolean;
  b public.subcontractor_backcharges;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into m from public.maintenance_requests where id = p_request for update;
  if m.id is null or not private.has_permission(m.organization_id, 'finance.manage') or not private.has_permission(m.organization_id, 'costs.view')
     or not private.can_access_contract(m.organization_id, m.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or char_length(coalesce(v_note, '')) > 500 then
    raise exception 'invalid backcharge' using errcode = '22023';
  end if;
  if m.status not in ('resolved', 'closed') then
    raise exception 'repair not done' using errcode = '22023';
  end if;
  -- covered by the warranty on a contract with one (the company paid for it)
  if not m.covered or coalesce((select c.warranty_months from public.contracts c where c.id = m.contract_id), 0) <= 0 then
    raise exception 'request not covered' using errcode = '22023';
  end if;
  -- he declined this very request (4هـ-1's record): the proof that he was asked — and it is his LAST word on
  -- it: asked again and accepted / finished, nothing is taken off him (bug-hunter, criterion 7)
  select f.id, f.status into v_forward, v_last from public.maintenance_forwards f
  where f.maintenance_id = m.id and f.subcontractor_id = p_sub
  order by f.created_at desc limit 1;
  if v_forward is null or v_last <> 'declined' then
    raise exception 'he did not decline it' using errcode = '22023';
  end if;
  select * into s from public.subcontractors where id = p_sub and organization_id = m.organization_id;
  -- his tax document waits for Saleh's word (Abdulaziz's Q1): no deduction for a VAT-registered one yet
  if s.vat_number is not null then
    raise exception 'registered subcontractor awaits the tax document' using errcode = '22023';
  end if;
  -- his agreement on that project: the running one, else his latest there
  select a.id into v_agreement from public.subcontractor_agreements a
  where a.contract_id = m.contract_id and a.subcontractor_id = p_sub
  order by (a.status = 'active') desc, a.created_at desc limit 1;
  if v_agreement is null then
    raise exception 'subcontractor not on this project' using errcode = '22023';
  end if;
  if exists (select 1 from public.subcontractor_backcharges x where x.maintenance_id = m.id and x.subcontractor_id = p_sub and x.status in ('pending', 'approved')) then
    raise exception 'already deducted' using errcode = '22023';
  end if;
  -- never more than the repair cost us: every live deduction on this request together
  select coalesce(sum(x.amount), 0) into v_live from public.subcontractor_backcharges x where x.maintenance_id = m.id and x.status in ('pending', 'approved');
  if coalesce(m.cost, 0) <= 0 or v_live + p_amount > m.cost + 0.005 then
    raise exception 'more than the repair cost' using errcode = '22023';
  end if;
  v_owner := private.is_owner(m.organization_id);
  insert into public.subcontractor_backcharges (organization_id, subcontractor_id, agreement_id, contract_id, maintenance_id, forward_id, amount, note,
                                                status, decided_at, decided_by, auto, created_by)
  values (m.organization_id, p_sub, v_agreement, m.contract_id, m.id, v_forward, p_amount, v_note,
          case when v_owner then 'approved' else 'pending' end, case when v_owner then now() end, case when v_owner then auth.uid() end, v_owner, auth.uid())
  returning * into b;
  if not v_owner then
    perform private.backcharge_notify(b);
  end if;
  return b.id;
end;
$$;
revoke all on function public.record_sub_backcharge(uuid, uuid, numeric, text) from public, anon;
grant execute on function public.record_sub_backcharge(uuid, uuid, numeric, text) to authenticated;

-- the owner's decision on one waiting (approvals.decide + costs.view + the project)
create or replace function public.decide_sub_backcharge(p_id uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.subcontractor_backcharges;
begin
  select * into b from public.subcontractor_backcharges where id = p_id for update;
  if b.id is null or not private.has_permission(b.organization_id, 'approvals.decide') or not private.has_permission(b.organization_id, 'costs.view')
     or not private.can_access_contract(b.organization_id, b.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if b.status <> 'pending' then
    raise exception 'already decided' using errcode = '22023';
  end if;
  -- approving re-checks what recording checked (Munira): the repair done, covered, and his LAST word on the
  -- request a refusal — reopened and sent to him again, he may have fixed it himself
  if p_approve then
    if not exists (select 1 from public.maintenance_requests m where m.id = b.maintenance_id and m.status in ('resolved', 'closed') and m.covered) then
      raise exception 'repair not done' using errcode = '22023';
    end if;
    if coalesce((select f.status from public.maintenance_forwards f where f.maintenance_id = b.maintenance_id and f.subcontractor_id = b.subcontractor_id
                 order by f.created_at desc limit 1), '') <> 'declined' then
      raise exception 'he did not decline it' using errcode = '22023';
    end if;
  end if;
  -- registered since it was recorded: it waits for the tax document like a new one (bug-hunter)
  if p_approve and exists (select 1 from public.subcontractors s where s.id = b.subcontractor_id and s.vat_number is not null) then
    raise exception 'registered subcontractor awaits the tax document' using errcode = '22023';
  end if;
  update public.subcontractor_backcharges
  set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now(), decided_by = auth.uid()
  where id = b.id;
end;
$$;
revoke all on function public.decide_sub_backcharge(uuid, boolean) from public, anon;
grant execute on function public.decide_sub_backcharge(uuid, boolean) to authenticated;

-- withdraw one waiting (finance.manage), or cancel an approved one (the owner only), with a reason
create or replace function public.cancel_sub_backcharge(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.subcontractor_backcharges;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into b from public.subcontractor_backcharges where id = p_id for update;
  if b.id is null or not private.can_access_contract(b.organization_id, b.contract_id)
     or not (case b.status when 'approved' then private.is_owner(b.organization_id)
                           when 'pending' then private.has_permission(b.organization_id, 'finance.manage') and private.has_permission(b.organization_id, 'costs.view')
                           else false end) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 300 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  update public.subcontractor_backcharges
  set status = 'cancelled', cancel_reason = v_reason, cancelled_at = now(), cancelled_by = auth.uid()
  where id = b.id;
  -- an approved one cancelled: the vouchers that counted it count it no more, so «left after» stays his
  -- statement's (Munira) — as cancelling a voucher lowers paid_before of the later ones
  if b.status = 'approved' then
    perform set_config('app.sub_taken', 'on', true);
    update public.subcontractor_payments p set taken_then = private.sub_taken_at(p.agreement_id, p.paid_on, p.created_at)
    where p.agreement_id = b.agreement_id and p.taken_then > 0;
    perform set_config('app.sub_taken', 'off', true);
  end if;
end;
$$;
revoke all on function public.cancel_sub_backcharge(uuid, text) from public, anon;
grant execute on function public.cancel_sub_backcharge(uuid, text) to authenticated;

-- the repair's cost never goes under what was taken off him for it
create or replace function private.maintenance_cost_backcharged()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.cost is distinct from old.cost or new.covered is distinct from old.covered then
    if exists (select 1 from public.subcontractor_backcharges b where b.maintenance_id = new.id and b.status in ('pending', 'approved'))
       and (not new.covered or coalesce(new.cost, 0) + 0.005 < (select sum(b.amount) from public.subcontractor_backcharges b where b.maintenance_id = new.id and b.status in ('pending', 'approved'))) then
      raise exception 'cost below the deduction' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
create trigger maintenance_requests_backcharged before update on public.maintenance_requests
  for each row execute function private.maintenance_cost_backcharged();

-- his page and statement (service role): the deductions approved or cancelled after approval — no MR number,
-- no repairer; the project as the client · its name
create or replace function public.subcontractor_portal_backcharges(p_number text, p_token text)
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
    -- which request it was for, in the words he was sent (his declined forward — Sara: else he calls to ask);
    -- never our MR number nor who repaired it
    select jsonb_agg(jsonb_build_object('id', b.id, 'agreement_id', b.agreement_id, 'amount', b.amount, 'status', b.status,
                                        'on', (b.decided_at at time zone 'Asia/Riyadh')::date, 'at', b.decided_at,
                                        'cancelled_on', (b.cancelled_at at time zone 'Asia/Riyadh')::date,
                                        'forward_id', f.id, 'about', left(f.body, 80))
                     order by b.decided_at)
    from public.subcontractor_backcharges b
    left join lateral (select x.id, x.body from public.maintenance_forwards x
                       where x.maintenance_id = b.maintenance_id and x.subcontractor_id = b.subcontractor_id and x.status = 'declined'
                       order by x.created_at desc limit 1) f on true
    where b.subcontractor_id = l.subcontractor_id and (b.status = 'approved' or (b.status = 'cancelled' and b.decided_at is not null))
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.subcontractor_portal_backcharges(text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_backcharges(text, text) to service_role;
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

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge'));


create or replace function private.sub_pay_due(p_sub uuid, p_wd int, p_today date)
returns table (due numeric, late numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with lines as (
    select w.id, w.amount, w.work_date,
           private.next_payday(greatest(w.work_date, (w.created_at at time zone 'Asia/Riyadh')::date), p_wd) as payday
    from public.subcontractor_work w
    join public.subcontractor_agreements a on a.id = w.agreement_id
    where a.subcontractor_id = p_sub
  ), paid as (
    -- an approved repair deduction covers his oldest work like a payment (piece 4هـ-2)
    select coalesce(sum(p.amount), 0) + private.sub_backcharged(p_sub) as v
    from public.subcontractor_payments p
    join public.subcontractor_agreements a on a.id = p.agreement_id
    where a.subcontractor_id = p_sub
  ), run as (
    select l.payday, l.amount, sum(l.amount) over (order by l.payday, l.work_date, l.id) as cum from lines l
  ), rest as (
    select r.payday, greatest(0, least(r.amount, r.cum - (select v from paid))) as v from run r
  )
  select coalesce(sum(v) filter (where payday <= p_today), 0), coalesce(sum(v) filter (where payday < p_today), 0) from rest
$$;

create or replace function private.mark_sub_due(p_due uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.subcontractor_dues;
  v_work uuid;
  v_number text;
  v_sub record;
  v_left numeric;
begin
  select * into d from public.subcontractor_dues where id = p_due for update;
  if d.id is null or d.due_at is not null then
    return;
  end if;
  perform set_config('app.sub_due', 'on', true);
  insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount, note, auto)
  values (d.organization_id, d.agreement_id, (now() at time zone 'Asia/Riyadh')::date, d.percent, d.amount,
          'الدفعة ' || d.seq || ' · ' || case when d.event = 'signing' then 'عند الموافقة على العرض' else 'عند استلام العميل مرحلة ' || d.stage end, true)
  returning id into v_work;
  perform set_config('app.sub_due', '', true);
  update public.subcontractor_dues set due_at = now(), work_id = v_work where id = d.id;
  -- what is left to pay him of it: his payments cover his work oldest first over ALL his agreements
  -- (piece 4d's rule; Munira / Abdulaziz, Dec 2026) — this line is the newest, so it is covered last:
  -- an advance on another project covers it, an older debt elsewhere is paid before it
  select least(d.amount, greatest(
           (select coalesce(sum(w.amount), 0) from public.subcontractor_work w join public.subcontractor_agreements a on a.id = w.agreement_id
             where a.subcontractor_id = (select g.subcontractor_id from public.subcontractor_agreements g where g.id = d.agreement_id))
         - (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p join public.subcontractor_agreements a on a.id = p.agreement_id
             where a.subcontractor_id = (select g.subcontractor_id from public.subcontractor_agreements g where g.id = d.agreement_id))
         -- an approved repair deduction counts like a payment (piece 4هـ-2)
         - private.sub_backcharged((select g.subcontractor_id from public.subcontractor_agreements g where g.id = d.agreement_id)), 0))
  into v_left;
  if v_left <= 0.005 then
    return;
  end if;
  select c.number into v_number from public.contracts c where c.id = d.contract_id;
  select s.name, s.number, s.phone, s.is_active into v_sub from public.subcontractor_agreements a join public.subcontractors s on s.id = a.subcontractor_id where a.id = d.agreement_id;
  -- paid on the first payday after today (piece 4d): «يُصرف الخميس …»
  perform private.notify(d.organization_id, 'finance.manage', 'subcontractor_due',
    jsonb_build_object('number', v_number, 'name', v_sub.name, 'amount', round(v_left, 2), 'seq', d.seq, 'stage', d.stage,
                       'payday', private.next_payday((now() at time zone 'Asia/Riyadh')::date, private.org_sub_payday(d.organization_id))),
    '/purchases/subcontractors?s=' || v_sub.number, 'sub_due:' || d.id, d.contract_id, 'costs.view');
  -- piece 4و: he is told too, on WhatsApp (automatic sending on, a number WhatsApp reaches — message_to
  -- checks both), with what is left of it and its payday; never our numbers (the project is read when sent)
  if v_sub.is_active then
    perform private.message_to(d.organization_id, null, v_sub.phone, v_sub.name, 'sub_due',
      jsonb_build_object('amount', round(v_left, 2), 'event', d.event, 'stage', d.stage, 'project', v_number,
                         'payday', private.next_payday((now() at time zone 'Asia/Riyadh')::date, private.org_sub_payday(d.organization_id))),
      'sub_due_wa:' || d.id);
  end if;
end;
$$;

create or replace function private.cap_sub_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_others numeric;
  v_cap numeric;
begin
  select * into g from public.subcontractor_agreements where id = new.agreement_id for update;
  select coalesce(sum(p.amount), 0) into v_others from public.subcontractor_payments p where p.agreement_id = g.id and p.id <> new.id;
  -- an approved repair deduction on this agreement takes room like a payment (piece 4هـ-2)
  v_others := v_others + coalesce((select sum(b.amount) from public.subcontractor_backcharges b where b.agreement_id = g.id and b.status = 'approved'), 0);
  -- open: up to the agreement's value with his VAT (more than is due is a warning on screen);
  -- a closed stages agreement (a cancelled order): up to what he earned
  v_cap := case when g.status = 'closed' and g.schedule = 'stages'
                then (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = g.id)
                else private.agreement_value_vat(g.id) end;
  if v_others + new.amount > v_cap + 0.005 then
    if g.status = 'closed' and g.schedule = 'stages' then
      raise exception 'more than he earned on a closed agreement' using errcode = '22023';
    end if;
    raise exception 'more than the agreement' using errcode = '22023';
  end if;
  return new;
end;
$$;

create or replace function private.project_actuals(p_contract uuid)
returns table (materials numeric, subcontractors numeric, labour numeric, maintenance numeric, commission numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(m.quantity * m.unit_cost) from public.inventory_movements m where m.contract_id = p_contract), 0)
    + coalesce((select sum(l.amount * case when not coalesce(p.vat_in_cost, false) or p.subtotal = 0 then 1 else p.total / p.subtotal end)
                from public.purchases p
                join public.purchase_lines l on l.purchase_id = p.id and l.kind = 'expense'
                where p.contract_id = p_contract and p.status = 'recorded'), 0)
    + coalesce((select sum(e.amount) from public.petty_cash_entries e where e.contract_id = p_contract and e.kind = 'expense'), 0)
    - private.contract_vat_recovered(p_contract),
    coalesce((select sum(w.net + case when o.vat_since is not null and (o.vat_since at time zone 'Asia/Riyadh')::date <= w.work_date then 0 else w.vat end)
              from public.subcontractor_work w
              join public.subcontractor_agreements g on g.id = w.agreement_id
              join public.organizations o on o.id = g.organization_id
              where g.contract_id = p_contract), 0)
    -- a repair cost taken back from the subcontractor who declined it (piece 4هـ-2)
    - coalesce((select sum(b.amount) from public.subcontractor_backcharges b where b.contract_id = p_contract and b.status = 'approved'), 0),
    private.project_labour(p_contract),
    coalesce((select sum(r.cost) from public.maintenance_requests r where r.contract_id = p_contract and r.covered), 0),
    coalesce((select sum(k.amount) from public.commission_payments k where k.contract_id = p_contract), 0)
$$;

-- his voucher prints his account on its day (piece 1): what was taken off him for repairs by then counts too
-- (bug-hunter: «left after this voucher» read 480.00 where his statement says 0). Approved deductions decided
-- on or before the voucher's day (Riyadh), fixed when it is entered like earned_then / paid_before.
alter table public.subcontractor_payments add column taken_then numeric(14,2) not null default 0;
-- approved deductions on an agreement a voucher counts: decided on or before its day, and by the time it was entered
create or replace function private.sub_taken_at(p_agreement uuid, p_day date, p_at timestamptz)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(b.amount), 0) from public.subcontractor_backcharges b
  where b.agreement_id = p_agreement and b.status = 'approved' and b.decided_at <= p_at
    and (b.decided_at at time zone 'Asia/Riyadh')::date <= p_day
$$;
revoke all on function private.sub_taken_at(uuid, date, timestamptz) from public;

create or replace function private.sub_payment_taken()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- only cancelling a deduction recounts it (users never write it)
    if coalesce(current_setting('app.sub_taken', true), '') <> 'on' then
      new.taken_then := old.taken_then;
    end if;
    return new;
  end if;
  new.taken_then := private.sub_taken_at(new.agreement_id, new.paid_on, now());
  return new;
end;
$$;
revoke all on function private.sub_payment_taken() from public;
create trigger subcontractor_payments_taken before insert or update of taken_then on public.subcontractor_payments
  for each row execute function private.sub_payment_taken();

-- his copy of the voucher carries it too (the latest definition, 20270317000002, with taken_then)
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
                           'earned_then', p.earned_then, 'paid_before', p.paid_before, 'taken_then', p.taken_then, 'cancelled', null,
                           'vat', p.vat, 'taxable', p.taxable, 'rate', private.sub_vat_rate(o.id), 'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date,
                           'earned_vat', p.earned_vat)
      else
        jsonb_build_object('number', v.number, 'paid_on', v.paid_on, 'amount', v.amount, 'method', v.method, 'reference', v.reference, 'note', v.note,
                           'earned_then', null, 'paid_before', null, 'taken_then', null, 'vat', v.vat, 'taxable', v.taxable, 'invoice_number', v.invoice_number, 'invoice_date', v.invoice_date,
                           'cancelled', jsonb_build_object('on', (v.cancelled_at at time zone 'Asia/Riyadh')::date))
      end,
    'subcontractor', (select jsonb_build_object('number', s.number, 'name', s.name, 'iban', s.iban, 'vat_number', s.vat_number) from public.subcontractors s where s.id = g.subcontractor_id),
    'agreement', (select jsonb_build_object('contract', c.number, 'client', cl.name, 'title', c.title, 'scope', g.scope, 'schedule', g.schedule)
                  from public.contracts c join public.clients cl on cl.id = c.client_id where c.id = g.contract_id));
end;
$$;
revoke all on function public.subcontractor_portal_voucher(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_voucher(text, text, text) to service_role;



-- A subcontractor's answer on a warranty request and a repair deduction carry the request's MR- number:
-- their project is the contract's, as for a maintenance request (integration review). Copied from
-- 20270302000001_notification_feed.sql, only v_doc changed.
create or replace function private.notification_project(p_org uuid, p_user uuid, p_kind text, p_params jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_doc text := case when p_kind in ('maintenance_request', 'maintenance_sub_reply', 'sub_backcharge') then p_params ->> 'contract' else p_params ->> 'number' end;
  v_contract uuid;
  v_title text;
  v_perms text[];
begin
  if v_doc is null or p_user is null then return null; end if;
  if v_doc like 'Q-%' then
    select q.title into v_title from public.quotes q where q.organization_id = p_org and q.number = v_doc;
    if v_title is null then return null; end if;
    v_perms := private.member_permissions(p_org, p_user);
    if not ('quotes.view' = any (coalesce(v_perms, '{}'))) then return null; end if;
    return nullif(btrim(v_title), '');
  end if;
  if v_doc like 'C-%' then
    select c.id, c.title into v_contract, v_title from public.contracts c where c.organization_id = p_org and c.number = v_doc;
  elsif v_doc like 'AD-%' then
    select c.id, c.title into v_contract, v_title from public.addenda a join public.contracts c on c.id = a.contract_id where a.organization_id = p_org and a.number = v_doc;
  elsif v_doc like 'PO-%' then
    select c.id, c.title into v_contract, v_title from public.purchases p join public.contracts c on c.id = p.contract_id where p.organization_id = p_org and p.number = v_doc;
  else
    return null;
  end if;
  if v_title is null or btrim(v_title) = '' then return null; end if;
  v_perms := private.member_permissions(p_org, p_user);
  if not (coalesce(v_perms, '{}') && array['quotes.view', 'finance.view', 'projects.view']) then return null; end if;
  if not private.member_can_access(p_org, p_user, v_contract) then return null; end if;
  return btrim(v_title);
end;
$$;
revoke all on function private.notification_project(uuid, uuid, text, jsonb) from public, anon, authenticated;


-- «paid him more than he earned» alerts (a measurement sheet trimming his work, a cancelled order) count an
-- approved repair deduction like a payment (integration review). Copied from 20270305000006 and
-- 20270314000002, only v_paid changed.
create or replace function private.measure_subcontractors(p_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.contract_measurements;
  g record;
  w record;
  v_delta numeric;
  v_total numeric;
  v_prior numeric;
  v_new numeric;
  v_cut numeric;
  v_paid numeric;
  v_earned numeric;
  v_flagged int := 0;
  v_adjusted int := 0;
  v_trimmed boolean;
  v_number text;
begin
  select * into m from public.contract_measurements where id = p_id;
  select coalesce(sum((l ->> 'diff_area')::numeric), 0) into v_delta from jsonb_array_elements(m.lines) l;
  select coalesce(sum((w2 ->> 'area')::numeric), 0) into v_total
  from jsonb_array_elements(coalesce(private.contract_measure_basis(m.contract_id) -> 'work_types', '[]'::jsonb)) w2;
  select coalesce(sum((l ->> 'diff_area')::numeric), 0) into v_prior
  from public.contract_measurements x, jsonb_array_elements(x.lines) l
  where x.contract_id = m.contract_id and x.status = 'approved' and x.id <> m.id;
  select number into v_number from public.contracts where id = m.contract_id;

  perform set_config('app.measure_sub', 'on', true);
  for g in select a.*, s.name as sub_name, s.number as sub_number
           from public.subcontractor_agreements a join public.subcontractors s on s.id = a.subcontractor_id
           where a.contract_id = m.contract_id and a.status = 'active' and a.basis = 'per_m2'
           order by a.created_at for update of a loop
    if v_total > 0 and abs(coalesce(g.quantity_m2, 0) - (v_total + v_prior)) <= 0.01 then
      continue when v_delta = 0;
      v_adjusted := v_adjusted + 1;
      v_new := greatest(round(coalesce(g.quantity_m2, 0) + v_delta, 2), 0);
      -- work recorded above the new area, newest first
      select coalesce(sum(quantity_m2), 0) - v_new into v_cut from public.subcontractor_work where agreement_id = g.id;
      v_trimmed := v_cut > 0.005;
      for w in select id, quantity_m2 from public.subcontractor_work where agreement_id = g.id
               order by work_date desc, created_at desc loop
        exit when v_cut <= 0.005;
        if w.quantity_m2 <= v_cut + 0.005 then
          delete from public.subcontractor_work where id = w.id;
          v_cut := v_cut - w.quantity_m2;
        else
          update public.subcontractor_work set quantity_m2 = round(w.quantity_m2 - v_cut, 2),
            note = left(concat_ws(' · ', note, 'عُدّل حسب كشف القياس ' || m.number), 500)
          where id = w.id;
          v_cut := 0;
        end if;
      end loop;
      update public.subcontractor_agreements set quantity_m2 = v_new where id = g.id;
      select coalesce(sum(amount), 0) into v_paid from public.subcontractor_payments where agreement_id = g.id;
      -- a repair cost taken off him counts like a payment (piece 4هـ-2, integration review)
      v_paid := v_paid + (select coalesce(sum(b.amount), 0) from public.subcontractor_backcharges b where b.agreement_id = g.id and b.status = 'approved');
      select coalesce(sum(amount), 0) into v_earned from public.subcontractor_work where agreement_id = g.id;
      if v_trimmed and v_paid > v_earned + 0.005 then
        perform private.notify(m.organization_id, 'finance.manage', 'agreement_review',
          jsonb_build_object('number', v_number, 'addendum', m.number, 'name', g.sub_name, 'overpaid', round(v_paid - v_earned, 2)),
          '/purchases/subcontractors?s=' || g.sub_number, 'sub_overpaid:' || g.id || ':' || m.id, m.contract_id);
      end if;
    elsif exists (select 1 from jsonb_array_elements(m.lines) l where (l ->> 'diff_area')::numeric <> 0) then
      update public.subcontractor_agreements set review_measurement_id = m.id where id = g.id;
      v_flagged := v_flagged + 1;
    end if;
  end loop;
  perform set_config('app.measure_sub', '', true);
  if v_adjusted > 0 then
    perform private.notify(m.organization_id, 'purchases.manage', 'agreement_review',
      jsonb_build_object('number', v_number, 'addendum', m.number, 'adjusted', v_adjusted, 'area', v_delta),
      '/purchases/subcontractors', 'sub_adjusted:' || m.id, m.contract_id);
  end if;
  return v_flagged;
end;
$$;
revoke all on function private.measure_subcontractors(uuid) from public;

create or replace function private.sub_dues_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g record;
  v_paid numeric;
  v_earned numeric;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    for g in select a.id, a.organization_id, s.name, s.number from public.subcontractor_agreements a
             join public.subcontractors s on s.id = a.subcontractor_id
             where a.contract_id = new.id and a.schedule = 'stages' loop
      -- what wasn't due goes; the advance (due on acceptance, no work behind it) stops being his:
      -- what he was paid of it stays our credit with him (owner, Dec 2026). Stages the client
      -- received stay earned.
      delete from public.subcontractor_work w using public.subcontractor_dues d
        where d.agreement_id = g.id and d.event = 'signing' and w.id = d.work_id;
      delete from public.subcontractor_dues where agreement_id = g.id and (due_at is null or event = 'signing');
      update public.subcontractor_agreements set status = 'closed' where id = g.id;
      select coalesce(sum(amount), 0) into v_paid from public.subcontractor_payments where agreement_id = g.id;
      -- a repair cost taken off him counts like a payment (piece 4هـ-2, integration review)
      v_paid := v_paid + (select coalesce(sum(b.amount), 0) from public.subcontractor_backcharges b where b.agreement_id = g.id and b.status = 'approved');
      select coalesce(sum(amount), 0) into v_earned from public.subcontractor_work where agreement_id = g.id;
      if v_paid > v_earned + 0.005 then
        perform private.notify(g.organization_id, 'finance.manage', 'agreement_review',
          jsonb_build_object('number', new.number, 'name', g.name, 'overpaid', round(v_paid - v_earned, 2), 'cancelled', true),
          '/purchases/subcontractors?s=' || g.number, 'sub_overpaid_cancel:' || g.id, new.id, 'costs.view');
      end if;
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function private.sub_dues_on_cancel() from public;


-- a VAT registration dated on or before an approved deduction: it was taken without VAT, so it would be
-- wrong after the fact (Munira) — refused, cancel the deduction first (as «vat date has vouchers»)
create or replace function private.sub_vat_since_backcharge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.vat_number is not null and new.vat_since is not null
     and (tg_op = 'INSERT' or old.vat_number is null or new.vat_since is distinct from old.vat_since)
     and exists (select 1 from public.subcontractor_backcharges b where b.subcontractor_id = new.id and b.status = 'approved'
                 and (b.decided_at at time zone 'Asia/Riyadh')::date >= new.vat_since) then
    raise exception 'vat date has backcharges' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.sub_vat_since_backcharge() from public;
-- after subcontractors_vat_since (before triggers fire by name), which fills the day
create trigger subcontractors_vat_zz_backcharge before update of vat_number, vat_since on public.subcontractors
  for each row execute function private.sub_vat_since_backcharge();
