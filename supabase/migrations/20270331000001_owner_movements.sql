-- Piece 5د-1 (Abdulaziz's sheet, Dec 2026): the owner's own money in and out of the company — «جاري المالك».
-- * four kinds: drawing (out), advance to himself (out, owed back), advance repaid (in, the oldest first), deposit (in)
-- * a voucher numbered OD- by the database; one sequence for the four; never reused
-- * the owner alone records, cancels and reads them (private.is_owner): no user writes, no other reader
-- * the bank / box follow it (cash_movements kind `owner`): finance.view sees its amount and day only, no number
-- * a repayment never above what is owed; an advance a repayment relies on can't be cancelled
-- * no project's cost, no VAT, no invoice: an individual establishment's owner account

create table public.owner_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  number text not null,
  kind text not null check (kind in ('drawing', 'advance', 'repay', 'deposit')),
  account text not null check (account in ('bank', 'cash')),
  amount numeric(14, 2) not null check (amount > 0),
  moved_on date not null,
  reference text check (reference is null or char_length(reference) between 1 and 80),
  note text check (note is null or char_length(note) between 1 and 300),
  -- an advance only: when he means to give it back (a reminder, never expected cash)
  due_on date,
  client_key uuid,
  status text not null default 'live' check (status in ('live', 'cancelled')),
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) between 3 and 300),
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  constraint owner_movements_org_number_key unique (organization_id, number),
  constraint owner_movements_due check (due_on is null or (kind = 'advance' and due_on >= moved_on)),
  constraint owner_movements_cancelled check ((status = 'cancelled') = (cancel_reason is not null))
);
create unique index owner_movements_client_key on public.owner_movements (organization_id, client_key) where client_key is not null;
create index owner_movements_org_day on public.owner_movements (organization_id, moved_on) where status = 'live';

create trigger owner_movements_number before insert on public.owner_movements
  for each row execute function private.assign_document_number('owner_movement');
create trigger owner_movements_lock_number before update of number on public.owner_movements
  for each row execute function private.lock_number();

alter table public.owner_movements enable row level security;
create policy owner_movements_select on public.owner_movements for select to authenticated
  using ((select private.is_owner(organization_id)));
revoke all on public.owner_movements from public, anon, authenticated;
grant select on public.owner_movements to authenticated;
grant all on public.owner_movements to service_role;
select private.enable_audit('public.owner_movements');

create or replace function private.document_prefix(p_doc_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_doc_type
    when 'client' then 'CL'
    when 'request' then 'R'
    when 'survey' then 'SV'
    when 'quote' then 'Q'
    when 'contract' then 'C'
    when 'project' then 'P'
    when 'purchase' then 'PO'
    when 'invoice' then 'INV'
    when 'addendum' then 'AD'
    when 'maintenance' then 'MR'
    when 'receipt' then 'RV'
    when 'marketer' then 'MK'
    when 'payment_voucher' then 'PV'
    when 'measurement' then 'MS'
    when 'credit_note' then 'CN'
    when 'subcontractor' then 'SC'
    when 'sub_payment' then 'SP'
    when 'material' then 'MT'
    when 'supplier' then 'SU'
    when 'sub_agreement' then 'SA'
    when 'sub_receipt' then 'SR'
    when 'owner_movement' then 'OD'
  end
$$;

-- what each live advance still owes, the oldest paid back first (one rule = ownerAdvances() in the app)
create or replace function private.owner_advances_due(p_org uuid)
returns table (id uuid, number text, moved_on date, due_on date, amount numeric, left_amount numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with adv as (
    select a.id, a.number, a.moved_on, a.due_on, a.amount, a.created_at,
           sum(a.amount) over (order by a.moved_on, a.created_at, a.id) as upto
    from public.owner_movements a
    where a.organization_id = p_org and a.status = 'live' and a.kind = 'advance'
  ), paid as (
    select coalesce(sum(r.amount), 0) as back from public.owner_movements r
    where r.organization_id = p_org and r.status = 'live' and r.kind = 'repay'
  )
  select adv.id, adv.number, adv.moved_on, adv.due_on, adv.amount,
         least(adv.amount, greatest(0, adv.upto - paid.back))::numeric(14, 2)
  from adv cross join paid
  where adv.upto - paid.back > 0.005
  order by adv.moved_on, adv.created_at, adv.id
$$;
revoke all on function private.owner_advances_due(uuid) from public;

create or replace function public.record_owner_movement(p_org uuid, p_kind text, p_account text, p_amount numeric, p_day date,
                                                        p_reference text default null, p_note text default null,
                                                        p_due date default null, p_key uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.owner_movements;
  v_owed numeric;
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_org is null or not private.is_owner(p_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- the same dialog sent again after a lost answer: the movement it made, never a second one
  if p_key is not null then
    select * into m from public.owner_movements where organization_id = p_org and client_key = p_key;
    if m.id is not null then
      if m.kind = p_kind and m.account = p_account and m.amount = p_amount and m.moved_on = p_day then
        return m.number;
      end if;
      raise exception 'key changed' using errcode = '22023';
    end if;
  end if;
  if p_kind is null or p_kind not in ('drawing', 'advance', 'repay', 'deposit') then
    raise exception 'invalid kind' using errcode = '22023';
  end if;
  if p_account is null or p_account not in ('bank', 'cash') then
    raise exception 'invalid account' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 100000000 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;
  if p_day is null or p_day > (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'future date' using errcode = '22023';
  end if;
  if p_due is not null and (p_kind <> 'advance' or p_due < p_day) then
    raise exception 'invalid due date' using errcode = '22023';
  end if;
  if (v_ref is not null and char_length(v_ref) > 80) or (v_note is not null and char_length(v_note) > 300) then
    raise exception 'invalid text' using errcode = '22023';
  end if;
  -- serialised with every other movement of the owner (a repayment against what is owed, a cancellation)
  perform pg_advisory_xact_lock(hashtext('owner_movements:' || p_org::text));
  -- the same key sent twice at once: the second waits for the lock, then finds the first (Munira)
  if p_key is not null then
    select * into m from public.owner_movements where organization_id = p_org and client_key = p_key;
    if m.id is not null then
      if m.kind = p_kind and m.account = p_account and m.amount = p_amount and m.moved_on = p_day then
        return m.number;
      end if;
      raise exception 'key changed' using errcode = '22023';
    end if;
  end if;
  if p_kind = 'repay' then
    select coalesce(sum(d.left_amount), 0) into v_owed from private.owner_advances_due(p_org) d;
    if p_amount > v_owed + 0.005 then
      raise exception 'more than owed:%', to_char(v_owed, 'FM999999999990.00') using errcode = '22023';
    end if;
    -- money can't come back before it went out: never before the oldest advance still owed (Munira)
    if p_day < (select min(d.moved_on) from private.owner_advances_due(p_org) d) then
      raise exception 'repay before advance' using errcode = '22023';
    end if;
  end if;
  insert into public.owner_movements (organization_id, kind, account, amount, moved_on, reference, note, due_on, client_key, created_by)
  values (p_org, p_kind, p_account, p_amount, p_day, v_ref, v_note, p_due, p_key, auth.uid())
  returning * into m;
  return m.number;
end;
$$;
revoke all on function public.record_owner_movement(uuid, text, text, numeric, date, text, text, date, uuid) from public, anon;
grant execute on function public.record_owner_movement(uuid, text, text, numeric, date, text, text, date, uuid) to authenticated;

create or replace function public.cancel_owner_movement(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.owner_movements;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_back numeric;
  v_lent numeric;
  v_last text;
begin
  select * into m from public.owner_movements where id = p_id;
  if m.id is null or not private.is_owner(m.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'reason required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('owner_movements:' || m.organization_id::text));
  select * into m from public.owner_movements where id = p_id for update;
  if m.status = 'cancelled' then
    raise exception 'already cancelled' using errcode = '22023';
  end if;
  -- an advance whose cancellation would leave more repaid than lent: the latest repayment first
  if m.kind = 'advance' then
    select coalesce(sum(x.amount) filter (where x.kind = 'repay'), 0), coalesce(sum(x.amount) filter (where x.kind = 'advance'), 0)
      into v_back, v_lent
    from public.owner_movements x where x.organization_id = m.organization_id and x.status = 'live' and x.id <> m.id;
    if v_back > v_lent + 0.005 then
      select x.number into v_last from public.owner_movements x
      where x.organization_id = m.organization_id and x.status = 'live' and x.kind = 'repay'
      order by x.moved_on desc, x.created_at desc limit 1;
      raise exception 'cancel the repayment first:%', v_last using errcode = '22023';
    end if;
  end if;
  update public.owner_movements set status = 'cancelled', cancel_reason = v_reason, cancelled_at = now(), cancelled_by = auth.uid()
  where id = m.id;
end;
$$;
revoke all on function public.cancel_owner_movement(uuid, text) from public, anon;
grant execute on function public.cancel_owner_movement(uuid, text) to authenticated;

-- the bank / box read it (copied from 20270328000001_sub_receipts.sql)
create or replace function public.cash_movements(p_org uuid, p_since date)
returns table (day date, account text, amount numeric, kind text, number text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hr boolean := private.has_permission(p_org, 'hr.view');
  v_owner boolean := private.is_owner(p_org);
begin
  if not private.has_permission(p_org, 'finance.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  select r.paid_on, case when r.method = 'cash' then 'cash' else 'bank' end, r.amount, 'receipt'::text,
         case when private.can_access_contract(p_org, r.contract_id) then r.number end
  from public.client_receipts r
  where r.organization_id = p_org and r.paid_on > p_since
  union all
  select coalesce(p.paid_on, p.pay_now_on), coalesce(p.paid_from, p.pay_now_from), -p.total, 'purchase',
         case when p.contract_id is null or private.can_access_contract(p_org, p.contract_id) then p.number end
  from public.purchases p
  where p.organization_id = p_org
    and (p.paid_on is not null or (p.status = 'pending_approval' and p.pay_now_on is not null))
    and coalesce(p.paid_on, p.pay_now_on) > p_since
  union all
  select s.paid_on, case when s.method = 'cash' then 'cash' else 'bank' end, -s.amount, 'subcontractor',
         case when private.can_access_contract(p_org, a.contract_id) then s.number end
  from public.subcontractor_payments s
  join public.subcontractor_agreements a on a.id = s.agreement_id
  where s.organization_id = p_org and s.paid_on > p_since
  union all
  -- money a subcontractor gave back (piece 5ج-1)
  select x.received_on, case when x.method = 'cash' then 'cash' else 'bank' end, x.amount, 'sub_refund',
         case when private.can_access_contract(p_org, x.contract_id) then x.number end
  from public.subcontractor_receipts x
  where x.organization_id = p_org and x.status = 'live' and x.received_on > p_since
  union all
  select v.paid_on, case when v.method = 'cash' then 'cash' else 'bank' end, -v.amount, 'reward',
         case when private.can_access_contract(p_org, v.contract_id) then v.number end
  from public.commission_payments v
  where v.organization_id = p_org and v.paid_on > p_since
  union all
  select m.refunded_at, case when m.refunded_method = 'cash' then 'cash' else 'bank' end, -m.credit_amount, 'refund',
         case when private.can_access_contract(p_org, m.contract_id) then m.number end
  from public.contract_measurements m
  where m.organization_id = p_org and m.refunded_at is not null and m.credit_amount > 0
    and m.refunded_at > p_since
  union all
  select pr.paid_on, 'bank', -coalesce((select sum(l.net) from public.payroll_lines l where l.run_id = pr.id), 0),
         case when v_hr then 'payroll' else 'other' end, case when v_hr then to_char(pr.month, 'YYYY-MM') end
  from public.payroll_runs pr
  where pr.organization_id = p_org and pr.status = 'paid' and pr.paid_on is not null and pr.paid_on > p_since
  union all
  select a.given_on, 'bank', -a.amount, case when v_hr then 'advance' else 'other' end, null::text
  from public.employee_advances a
  where a.organization_id = p_org and a.given_on > p_since
  union all
  select e.entry_date, x.account,
         case
           when e.kind = 'topup' then case when x.account = 'cash' then e.amount else -e.amount end
           when e.kind = 'return' then case when x.account = 'cash' then -e.amount else e.amount end
           else -e.amount
         end,
         'petty_' || e.kind, null::text
  from public.petty_cash_entries e
  cross join lateral (select unnest(case when e.kind = 'expense' then array['cash'] else array['bank', 'cash'] end) as account) x
  where e.organization_id = p_org and e.entry_date > p_since
  union all
  -- the owner's own money in and out (piece 5د-1): its amount and day for finance, its number for the owner only
  select o.moved_on, o.account, case when o.kind in ('drawing', 'advance') then -o.amount else o.amount end, 'owner', case when v_owner then o.number end
  from public.owner_movements o
  where o.organization_id = p_org and o.status = 'live' and o.moved_on > p_since
  union all
  select v.recovered_on, 'bank', v.recovered, 'vat_refund', null::text
  from public.input_vat_periods v
  where v.organization_id = p_org and v.recovered > 0 and v.recovered_on > p_since;
end;
$$;

-- the audit log: its rows for the owner alone (copied from 20270329000001_sub_credit_notes.sql)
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

-- (copied from 20270309000001_audit_table_permissions.sql)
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
    -- «owner» is no permission: the owner's own role (piece 5د-1)
    where (p.perm = 'owner' and o.role = 'owner') or (p.perm <> 'owner' and private.has_permission(o.org, p.perm))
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
