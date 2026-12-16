-- =============================================================================
-- Piece 2c-1 (Abdulaziz's sheet, Dec 2026): a subcontractor's VAT in «ضريبة المشتريات»
--   * A voucher counts when it carries his tax invoice (invoice_number, VAT > 0 — its `vat` follows
--     his invoice's VAT, capped by what the voucher may carry), dated on or after the company's own VAT
--     registration (organizations.vat_since, Riyadh day). His invoice's date (else the voucher's day)
--     decides the quarter. A voucher without his invoice never counts; a cancelled one is gone from
--     subcontractor_payments, so it drops out by itself.
--   * subcontractor_payments.invoice_set_at — when his invoice was last written or changed (database
--     only): a closed quarter covers the vouchers whose invoice was written before it was closed (as
--     purchases recorded before it); one written after shows as late on that quarter.
--   * The closing keeps its parts (expected_purchases / expected_subs) and waits for vouchers being
--     written. A voucher a closed quarter covers can't be cancelled, nor its invoice / VAT / date
--     changed, until the quarter is reopened (Abdulaziz's recommendation, waiting for Saleh's word).
--   * The project's cost is untouched: his work is counted before VAT while the company is registered.
--   * Reviews: his vouchers' recount keeps a covered voucher as it stands (only a registration / basis change
--     that would move it is refused); the stamps take the clock's moment (a voucher waiting for a closing
--     comes after it); invoices already on vouchers are taken as written now (late on a quarter closed before).
-- Non-destructive: new columns (backfilled), functions replaced, new triggers.
-- =============================================================================

alter table public.subcontractor_payments add column invoice_set_at timestamptz;
comment on column public.subcontractor_payments.invoice_set_at is 'set by the database: when his invoice (number / VAT / date) was last written';
-- vouchers carrying his invoice so far: taken as written now (bug-hunter: quarters closed before this
-- counted no subcontractor; such a voucher shows as late on its quarter, never as already recovered)
update public.subcontractor_payments set invoice_set_at = now() where invoice_number is not null;

alter table public.input_vat_periods add column expected_purchases numeric(14, 2) not null default 0 check (expected_purchases >= 0);
alter table public.input_vat_periods add column expected_subs numeric(14, 2) not null default 0 check (expected_subs >= 0);
-- the company's VAT registration day when the quarter was closed: its subcontractors' vouchers were counted
-- from it, and only those are covered by it (Munira: the closing and the lock follow one rule; removing the
-- VAT number later changes nothing). Null = not registered then (no voucher counted).
alter table public.input_vat_periods add column vat_since date;
-- quarters closed before: purchases only (no voucher was counted; their invoices are taken as written now below)
update public.input_vat_periods r set expected_purchases = r.expected,
  vat_since = (select (o.vat_since at time zone 'Asia/Riyadh')::date from public.organizations o where o.id = r.organization_id);

-- the claimable tax of one voucher's quarter (null = not claimable): his invoice, VAT, on or after our registration
create or replace function private.sub_voucher_vat_quarter(p public.subcontractor_payments)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select date_trunc('quarter', coalesce(p.invoice_date, p.paid_on))::date
  from public.organizations o
  where o.id = p.organization_id and p.invoice_number is not null and p.vat > 0 and o.vat_since is not null
    and coalesce(p.invoice_date, p.paid_on) >= (o.vat_since at time zone 'Asia/Riyadh')::date
$$;
revoke all on function private.sub_voucher_vat_quarter(public.subcontractor_payments) from public;

-- a closed quarter covers this voucher: his invoice with VAT, written before the closing, dated on or after the
-- registration day saved with it — exactly what the closing counted (Munira); the company's registration now
-- doesn't matter (removing its VAT number never unlocks it — integration review)
create or replace function private.sub_voucher_closed(p public.subcontractor_payments)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p.invoice_number is not null and p.vat > 0 and exists (
    select 1 from public.input_vat_periods r
    where r.organization_id = p.organization_id and r.period = date_trunc('quarter', coalesce(p.invoice_date, p.paid_on))::date
      and r.vat_since is not null and coalesce(p.invoice_date, p.paid_on) >= r.vat_since
      and p.invoice_set_at <= r.closed_at)
$$;
revoke all on function private.sub_voucher_closed(public.subcontractor_payments) from public;

-- after the VAT trigger (name order): stamps when his invoice is written; a covered voucher stays as it is
create or replace function private.sub_payment_invoice_set()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- the moment written, not the transaction's start: one waiting for a closing comes after it (bug-hunter)
    new.invoice_set_at := case when new.invoice_number is not null then clock_timestamp() end;
    return new;
  end if;
  if (new.invoice_number, new.invoice_vat, new.invoice_date) is distinct from (old.invoice_number, old.invoice_vat, old.invoice_date) then
    if private.sub_voucher_closed(old) then
      raise exception 'voucher in a closed quarter' using errcode = '55000';
    end if;
    new.invoice_set_at := case when new.invoice_number is not null then clock_timestamp() end;
  else
    new.invoice_set_at := old.invoice_set_at;
  end if;
  if new.vat is distinct from old.vat and private.sub_voucher_closed(old) then
    raise exception 'voucher in a closed quarter' using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function private.sub_payment_invoice_set() from public;
create trigger subcontractor_payments_zz_invoice_set before insert or update on public.subcontractor_payments
  for each row execute function private.sub_payment_invoice_set();

create or replace function private.sub_payment_closed_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.sub_voucher_closed(old) then
    raise exception 'voucher in a closed quarter' using errcode = '55000';
  end if;
  return old;
end;
$$;
revoke all on function private.sub_payment_closed_delete() from public;
create trigger subcontractor_payments_closed_quarter before delete on public.subcontractor_payments
  for each row execute function private.sub_payment_closed_delete();

-- the two parts of a quarter's claimable tax
create or replace function private.input_vat_parts(p_org uuid, p_period date, out purchases numeric, out subs numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select coalesce(sum(p.vat), 0) from public.purchases p
     where p.organization_id = p_org and p.status = 'recorded' and p.vat > 0 and p.supplier_vat is not null
       and date_trunc('quarter', private.purchase_tax_day(p))::date = p_period),
    (select coalesce(sum(v.vat), 0) from public.subcontractor_payments v
     where v.organization_id = p_org and private.sub_voucher_vat_quarter(v) = p_period)
$$;
revoke all on function private.input_vat_parts(uuid, date) from public;

create or replace function private.input_vat_expected(p_org uuid, p_period date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select x.purchases + x.subs from private.input_vat_parts(p_org, p_period) x
$$;
revoke all on function private.input_vat_expected(uuid, date) from public;

create or replace function public.close_input_vat_period(p_org uuid, p_period date, p_recovered numeric, p_on date, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_parts record;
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
  -- purchases being recorded and vouchers being written now finish first, so the expected tax includes
  -- everything the closing covers
  lock table public.purchases in share mode;
  lock table public.subcontractor_payments in share mode;
  -- the registration day it counts by and saves stays the same meanwhile (Munira)
  perform 1 from public.organizations where id = p_org for share;
  if exists (select 1 from public.input_vat_periods where organization_id = p_org and period = p_period) then
    raise exception 'this quarter is closed already' using errcode = '22023';
  end if;
  select * into v_parts from private.input_vat_parts(p_org, p_period);
  if p_recovered > v_parts.purchases + v_parts.subs + 0.005 then
    raise exception 'recovered more than the quarter''s tax' using errcode = '22023';
  end if;
  begin
    -- closed at the moment after the locks (a voucher written while it waited stamps after it)
    insert into public.input_vat_periods (organization_id, period, expected, expected_purchases, expected_subs, recovered, recovered_on, note, closed_at, vat_since)
    values (p_org, p_period, v_parts.purchases + v_parts.subs, v_parts.purchases, v_parts.subs, p_recovered, p_on, nullif(btrim(coalesce(p_note, '')), ''), clock_timestamp(),
            (select (o.vat_since at time zone 'Asia/Riyadh')::date from public.organizations o where o.id = p_org))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'this quarter is closed already' using errcode = '22023';
  end;
  return v_id;
end;
$$;
revoke all on function public.close_input_vat_period(uuid, date, numeric, date, text) from public, anon;
grant execute on function public.close_input_vat_period(uuid, date, numeric, date, text) to authenticated;

-- The vouchers carrying a subcontractor's VAT for the «ضريبة المشتريات» tab and the accountant's file
-- (finance.view + purchases.view — the tab's own guard; agreements' RLS asks costs.view, so their project
-- and subcontractor come through here). Only projects the caller can see; amounts only (no rates or work).
create or replace function public.input_vat_vouchers(p_org uuid)
returns table (id uuid, number text, contract_id uuid, sub_number text, sub_name text, sub_vat text,
               invoice_number text, invoice_date date, paid_on date, invoice_set_at timestamptz,
               taxable numeric, vat numeric, invoice_review boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.has_permission(p_org, 'finance.view') and private.has_permission(p_org, 'purchases.view')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  select v.id, v.number, g.contract_id, s.number, s.name, s.vat_number, v.invoice_number, v.invoice_date, v.paid_on,
         v.invoice_set_at, v.taxable, v.vat, v.invoice_review
  from public.subcontractor_payments v
  join public.subcontractor_agreements g on g.id = v.agreement_id
  join public.subcontractors s on s.id = g.subcontractor_id
  where v.organization_id = p_org and v.vat > 0
    and (g.contract_id is null or private.can_access_contract(p_org, g.contract_id))
  order by coalesce(v.invoice_date, v.paid_on), v.number;
end;
$$;
revoke all on function public.input_vat_vouchers(uuid) from public, anon;
grant execute on function public.input_vat_vouchers(uuid) to authenticated;

-- His vouchers' VAT worked out again (2b) — a voucher a closed VAT quarter covers keeps its figures, as one in
-- Qoyod does: automatic recounts (a lower VAT rate, new work, a stage received) never trip on it; only a
-- registration / basis change that would move it is refused (reopen the quarter first). Integration review.
create or replace function private.sub_vat_recompute(p_agreement uuid, p_all boolean default false, p_strict boolean default false, p_free uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p record;
  v_paid numeric := 0;
  v_taxable numeric := 0;
  v_vat numeric := 0;
  v_qoyod boolean;
  r record;
  v_rate numeric;
  v_cap numeric;
  v_eff numeric;
  v_eff_taxable numeric;
  v_closed boolean;
begin
  -- serialised with payments on the agreement, and with the Qoyod worker claiming their jobs
  perform 1 from public.subcontractor_agreements where id = p_agreement for update;
  perform 1 from public.qoyod_sync_jobs j
  where j.entity_id in (select x.id from public.subcontractor_payments x where x.agreement_id = p_agreement) for update;
  v_rate := private.sub_vat_rate((select g.organization_id from public.subcontractor_agreements g where g.id = p_agreement));
  perform set_config('app.sub_vat', 'on', true);
  for p in select x.id, x.amount, x.paid_on, x.taxable, x.vat, x.invoice_number, x.invoice_vat, x.invoice_vat_estimate,
                  x.invoice_review, x.invoice_vat_now from public.subcontractor_payments x
           where x.agreement_id = p_agreement order by x.paid_on, x.created_at, x.id
  loop
    v_paid := v_paid + p.amount;
    v_qoyod := not p_all and private.sub_payment_in_qoyod(p.id);
    -- a closed VAT quarter covers it (piece 2c-1): kept as it stands, like one in Qoyod
    v_closed := not p_all and not v_qoyod and private.sub_voucher_closed((select x from public.subcontractor_payments x where x.id = p.id));
    select * into r from private.sub_payment_share(p_agreement, v_paid, p.paid_on, p.amount, v_taxable, v_vat);
    -- a voucher with his invoice: its VAT = his invoice's, never above what it may carry that day
    if p.invoice_vat is not null then
      v_cap := private.sub_invoice_vat_cap(p_agreement, p.paid_on, p.amount);
      v_eff := least(p.invoice_vat, v_cap);
      v_eff_taxable := case when v_eff > 0 and v_rate > 0 then least(p.amount, round(v_eff * (100 + v_rate) / v_rate, 2)) else 0 end;
    end if;
    if v_closed then
      if p.invoice_vat is not null then
        v_cap := private.sub_invoice_vat_cap(p_agreement, p.paid_on, p.amount);
        v_eff := least(p.invoice_vat, v_cap);
        v_eff_taxable := case when v_eff > 0 and v_rate > 0 then least(p.amount, round(v_eff * (100 + v_rate) / v_rate, 2)) else 0 end;
        -- a registration / basis change that would move it: reopen the quarter first
        if p_strict and (v_eff is distinct from p.vat or v_eff_taxable is distinct from p.taxable) then
          raise exception 'voucher in a closed quarter' using errcode = '55000';
        end if;
        if p.invoice_vat_estimate is not null
           and (r.vat is distinct from p.invoice_vat_now or (r.vat is distinct from p.invoice_vat_estimate) <> p.invoice_review) then
          update public.subcontractor_payments set invoice_vat_now = r.vat, invoice_review = (r.vat is distinct from p.invoice_vat_estimate)
          where id = p.id;
        end if;
      end if;
      v_taxable := v_taxable + p.taxable;
      v_vat := v_vat + p.vat;
      continue;
    end if;
    if v_qoyod then
      -- in Qoyod a voucher with his invoice is judged by its invoice, not by our recount (Munira, round 11)
      if p_strict and p.invoice_vat is not null and (v_eff is distinct from p.vat or v_eff_taxable is distinct from p.taxable) then
        raise exception 'vat change in qoyod' using errcode = '55000';
      end if;
      -- in Qoyod its VAT stays as on his invoice, but a change of its work still asks for his note
      -- («راجع فاتورته» — Abdulaziz's match: the case that most needs a credit / debit note)
      if p.invoice_vat is not null and p.invoice_vat_estimate is not null
         and (r.vat is distinct from p.invoice_vat_now or (r.vat is distinct from p.invoice_vat_estimate) <> p.invoice_review) then
        update public.subcontractor_payments set invoice_vat_now = r.vat, invoice_review = (r.vat is distinct from p.invoice_vat_estimate)
        where id = p.id;
      end if;
      if p.invoice_vat is null then
        -- sent without his invoice: Qoyod has it with no VAT (billSource), so ours says 0 too and nothing
        -- in our recount can change Qoyod (Munira, round 12); the chain still counts what it covers
        if p.vat <> 0 or p.taxable <> 0 then
          update public.subcontractor_payments set vat = 0, taxable = 0 where id = p.id;
        end if;
        v_taxable := v_taxable + r.taxable;
        v_vat := v_vat + r.vat;
        continue;
      end if;
      v_taxable := v_taxable + p.taxable;
      v_vat := v_vat + p.vat;
      continue;
    end if;
    if p.invoice_vat is not null then
      -- his invoice's VAT: kept; the estimate it was taken against is noted once. Flagged «راجع فاتورته»
      -- while the work's VAT differs from that estimate, or his invoice carries more than the voucher may
      -- (his registration date moved after it) — then only what it may carries counts.
      if p.invoice_vat_estimate is null then
        update public.subcontractor_payments set invoice_vat_estimate = r.vat, invoice_vat_now = r.vat,
          vat = v_eff, taxable = v_eff_taxable, invoice_review = p.invoice_vat > v_cap
        where id = p.id;
      elsif r.vat is distinct from p.invoice_vat_now or v_eff is distinct from p.vat or v_eff_taxable is distinct from p.taxable
            or (r.vat is distinct from p.invoice_vat_estimate or p.invoice_vat > v_cap) <> p.invoice_review then
        update public.subcontractor_payments set invoice_vat_now = r.vat, vat = v_eff, taxable = v_eff_taxable,
          invoice_review = (r.vat is distinct from p.invoice_vat_estimate or p.invoice_vat > v_cap)
        where id = p.id;
      end if;
      v_taxable := v_taxable + v_eff_taxable;
      v_vat := v_vat + v_eff;
      continue;
    end if;
    -- earned_vat is frozen at insert with earned_then (the line it stands next to — Munira, round 5)
    if r.taxable is distinct from p.taxable or r.vat is distinct from p.vat then
      update public.subcontractor_payments set taxable = r.taxable, vat = r.vat where id = p.id;
    end if;
    v_taxable := v_taxable + r.taxable;
    v_vat := v_vat + r.vat;
  end loop;
  perform set_config('app.sub_vat', 'off', true);
end;
$$;
revoke all on function private.sub_vat_recompute(uuid, boolean, boolean, uuid) from public;

-- which of his vouchers a closed VAT quarter covers, for the subcontractor's card (the vouchers' readers): cancelling it or changing his invoice waits for the quarter's reopening
create or replace function public.sub_vouchers_closed(p_org uuid)
returns table (id uuid, period date)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- the vouchers' own readers (finance.view, or purchases.view + costs.view): never the field supervisor
  if not (private.has_permission(p_org, 'finance.view') or (private.has_permission(p_org, 'purchases.view') and private.has_permission(p_org, 'costs.view'))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.input_vat_periods r where r.organization_id = p_org) then
    return;
  end if;
  return query
  select v.id, date_trunc('quarter', coalesce(v.invoice_date, v.paid_on))::date
  from public.subcontractor_payments v
  join public.subcontractor_agreements g on g.id = v.agreement_id
  where v.organization_id = p_org and v.invoice_number is not null and v.vat > 0
    and private.can_access_contract(p_org, g.contract_id) and private.sub_voucher_closed(v);
end;
$$;
revoke all on function public.sub_vouchers_closed(uuid) from public, anon;
grant execute on function public.sub_vouchers_closed(uuid) to authenticated;
