-- =============================================================================
-- Purchase VAT («ضريبة المشتريات», owner, Dec 2026)
--   1. Whether a purchase's VAT is part of its cost is fixed when it is recorded (purchases.vat_in_cost,
--      written only by the database): registering for VAT later never changes past projects' cost.
--      Expense lines used to follow the company's current status; materials were already frozen.
--   2. A quarter closed as «حصّلتها» (input_vat_periods: the claimable tax expected then and what came
--      back) lowers the cost of the projects whose purchases carried that tax as cost.
-- Non-destructive: a new column (backfilled), a new table, functions replaced.
-- =============================================================================

alter table public.purchases add column vat_in_cost boolean;

-- purchases recorded so far: what post_purchase did when they were recorded — with material lines, read from
-- their stock movements (the cost spread VAT over the lines when the company had no VAT number); without,
-- the company's status today (no better record)
update public.purchases p set vat_in_cost = p.vat > 0 and case
    when exists (select 1 from public.purchase_lines l where l.purchase_id = p.id and l.kind = 'material' and l.quantity > 0)
      then exists (select 1 from public.purchase_lines l
                   join public.inventory_movements m on m.purchase_line_id = l.id
                   where l.purchase_id = p.id and l.kind = 'material' and l.quantity > 0
                     and m.unit_cost > round(l.amount / l.quantity, 4) + 0.0001)
    else o.vat_number is null
  end
from public.organizations o
where o.id = p.organization_id and p.status = 'recorded';

-- users never write it (a draft's value is dropped; the database sets it when recording)
create or replace function private.guard_vat_in_cost()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.vat_in_cost := case when tg_op = 'UPDATE' then old.vat_in_cost else null end;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_vat_in_cost() from public;
grant execute on function private.guard_vat_in_cost() to authenticated, service_role;
create trigger purchases_vat_in_cost before insert or update on public.purchases for each row execute function private.guard_vat_in_cost();

create or replace function private.post_purchase(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.purchases;
  l public.purchase_lines;
  v_vat_reg boolean;
  v_factor numeric := 1;
begin
  select * into p from public.purchases where id = p_id for update;
  select o.vat_number is not null into v_vat_reg from public.organizations o where o.id = p.organization_id;
  -- without a VAT number, VAT is part of the cost: spread it over the lines
  if not v_vat_reg and p.subtotal > 0 then
    v_factor := p.total / p.subtotal;
  end if;
  for l in select * from public.purchase_lines where purchase_id = p_id and kind = 'material' order by seq loop
    insert into public.inventory_movements (organization_id, item_id, contract_id, kind, quantity, unit_cost, purchase_line_id, note)
    values (p.organization_id, l.item_id, p.contract_id, 'purchase', l.quantity, round(l.amount / l.quantity * v_factor, 4), l.id, p.number);
  end loop;
  -- the same decision for the expense lines, kept with the purchase
  update public.purchases set status = 'recorded', recorded_at = now(), vat_in_cost = (not v_vat_reg and p.vat > 0) where id = p_id;
end;
$$;
revoke all on function private.post_purchase(uuid) from public;

-- -----------------------------------------------------------------------------
-- Quarters closed as «حصّلتها»
-- -----------------------------------------------------------------------------
create table public.input_vat_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  period date not null check (period = date_trunc('quarter', period)::date),
  expected numeric(14, 2) not null check (expected >= 0),
  recovered numeric(14, 2) not null check (recovered >= 0),
  recovered_on date not null,
  note text check (note is null or char_length(note) <= 500),
  closed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  unique (organization_id, period)
);
alter table public.input_vat_periods enable row level security;
create policy input_vat_periods_select on public.input_vat_periods for select to authenticated
  using ((select private.has_permission(organization_id, 'finance.view')) or (select private.has_permission(organization_id, 'costs.view')));
grant select on public.input_vat_periods to authenticated;
create trigger input_vat_periods_created_by before insert on public.input_vat_periods for each row execute function private.set_created_by();
select private.enable_audit('public.input_vat_periods');

-- the tax point of a purchase: its invoice date, else the Riyadh day it was recorded
create or replace function private.purchase_tax_day(p public.purchases)
returns date
language sql
stable
set search_path = ''
as $$
  select coalesce(p.invoice_date, (p.recorded_at at time zone 'Asia/Riyadh')::date)
$$;

-- claimable tax of a quarter not yet covered by a closing (VAT shown on an invoice with the supplier's VAT number)
create or replace function private.input_vat_expected(p_org uuid, p_period date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(p.vat), 0) from public.purchases p
  where p.organization_id = p_org and p.status = 'recorded' and p.vat > 0 and p.supplier_vat is not null
    and date_trunc('quarter', private.purchase_tax_day(p))::date = p_period
$$;
revoke all on function private.input_vat_expected(uuid, date) from public;

-- owner, or a member whose project scope is «all»
create or replace function private.sees_every_project(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.memberships m where m.organization_id = p_org and m.user_id = auth.uid() and m.status = 'active'
                 and (m.role = 'owner' or m.project_scope = 'all'))
$$;
revoke all on function private.sees_every_project(uuid) from public;

create or replace function public.close_input_vat_period(p_org uuid, p_period date, p_recovered numeric, p_on date, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_expected numeric;
  v_id uuid;
begin
  if not private.has_permission(p_org, 'finance.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_period is null or p_period <> date_trunc('quarter', p_period)::date or (p_period + interval '3 months')::date > v_today then
    raise exception 'only a quarter that has ended can be closed' using errcode = '22023';
  end if;
  -- the expected tax covers every project, and closing changes every project's cost
  if not private.sees_every_project(p_org) then
    raise exception 'closing needs every project' using errcode = '42501';
  end if;
  if p_on is null or p_on > v_today or p_on < (p_period + interval '3 months')::date or p_recovered is null or p_recovered < 0 then
    raise exception 'invalid input' using errcode = '22023';
  end if;
  -- purchases being recorded now finish first, so the expected tax includes every purchase the closing covers
  lock table public.purchases in share mode;
  if exists (select 1 from public.input_vat_periods where organization_id = p_org and period = p_period) then
    raise exception 'this quarter is closed already' using errcode = '22023';
  end if;
  v_expected := private.input_vat_expected(p_org, p_period);
  if p_recovered > v_expected + 0.005 then
    raise exception 'recovered more than the quarter''s tax' using errcode = '22023';
  end if;
  begin
    insert into public.input_vat_periods (organization_id, period, expected, recovered, recovered_on, note)
    values (p_org, p_period, v_expected, p_recovered, p_on, nullif(btrim(coalesce(p_note, '')), ''))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'this quarter is closed already' using errcode = '22023';
  end;
  return v_id;
end;
$$;
revoke all on function public.close_input_vat_period(uuid, date, numeric, date, text) from public, anon;
grant execute on function public.close_input_vat_period(uuid, date, numeric, date, text) to authenticated;

create or replace function public.reopen_input_vat_period(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select organization_id into v_org from public.input_vat_periods where id = p_id for update;
  if v_org is null or not private.has_permission(v_org, 'finance.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not private.sees_every_project(v_org) then
    raise exception 'closing needs every project' using errcode = '42501';
  end if;
  delete from public.input_vat_periods where id = p_id;
end;
$$;
revoke all on function public.reopen_input_vat_period(uuid) from public, anon;
grant execute on function public.reopen_input_vat_period(uuid) to authenticated;

-- the part of a project's purchased quantity of an item still on it (moved out → its cost, tax included, went with it)
create or replace function private.item_retained(p_contract uuid, p_item uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when coalesce(b, 0) > 0 then least(1, greatest(0, coalesce(n, 0) / b)) else 0 end
  from (select sum(m.quantity) as n, sum(m.quantity) filter (where m.kind = 'purchase') as b
        from public.inventory_movements m where m.contract_id = p_contract and m.item_id = p_item) x
$$;
revoke all on function private.item_retained(uuid, uuid) from public;

-- a project's share of the recovered tax that had been carried as its cost: the tax of its expense lines,
-- and of its material lines in the share of the material still on the project (one rule for the app and the alerts)
create or replace function private.contract_vat_recovered(p_contract uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select round(coalesce(sum(
    p.vat / p.subtotal * least(1, case when r.expected > 0 then r.recovered / r.expected else 0 end)
    * (coalesce((select sum(l.amount) from public.purchase_lines l where l.purchase_id = p.id and l.kind = 'expense'), 0)
       + coalesce((select sum(l.amount * private.item_retained(p.contract_id, l.item_id)) from public.purchase_lines l
                   where l.purchase_id = p.id and l.kind = 'material'), 0))
  ), 0), 2)
  from public.purchases p
  join public.input_vat_periods r on r.organization_id = p.organization_id
    and r.period = date_trunc('quarter', private.purchase_tax_day(p))::date
    and p.recorded_at <= r.closed_at
  where p.contract_id = p_contract and p.status = 'recorded' and p.vat_in_cost and p.vat > 0 and p.subtotal > 0 and p.supplier_vat is not null
$$;
revoke all on function private.contract_vat_recovered(uuid) from public;

-- the same per project for the app's cost pages (finance.view / costs.view, the caller's projects)
create or replace function public.project_vat_recovered(p_org uuid)
returns table (contract_id uuid, amount numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.has_permission(p_org, 'finance.view') or private.has_permission(p_org, 'costs.view')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.input_vat_periods where organization_id = p_org) then
    return;
  end if;
  return query
  select c.id, x.v from public.contracts c
  cross join lateral (select private.contract_vat_recovered(c.id) as v) x
  where c.organization_id = p_org and private.can_access_contract(p_org, c.id) and x.v > 0
    and exists (select 1 from public.purchases p where p.contract_id = c.id and p.vat_in_cost);
end;
$$;
revoke all on function public.project_vat_recovered(uuid) from public, anon;
grant execute on function public.project_vat_recovered(uuid) to authenticated;

-- actual cost: expense lines use the decision kept with the purchase; recovered VAT comes off the materials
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
    coalesce((select sum(w.amount) from public.subcontractor_work w
              join public.subcontractor_agreements g on g.id = w.agreement_id where g.contract_id = p_contract), 0),
    private.project_labour(p_contract),
    coalesce((select sum(r.cost) from public.maintenance_requests r where r.contract_id = p_contract and r.covered), 0),
    coalesce((select sum(k.amount) from public.commission_payments k where k.contract_id = p_contract), 0)
$$;
revoke all on function private.project_actuals(uuid) from public;

-- the recovered tax enters the bank (balances follow the money)
create or replace function public.cash_movements(p_org uuid, p_since date)
returns table (day date, account text, amount numeric, kind text, number text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hr boolean := private.has_permission(p_org, 'hr.view');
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
  -- purchase VAT recovered (a quarter closed as «حصّلتها»)
  select v.recovered_on, 'bank', v.recovered, 'vat_refund', null::text
  from public.input_vat_periods v
  where v.organization_id = p_org and v.recovered > 0 and v.recovered_on > p_since;
end;
$$;
