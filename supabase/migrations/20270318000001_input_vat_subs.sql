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
-- Non-destructive: new columns (backfilled), functions replaced, new triggers.
-- =============================================================================

alter table public.subcontractor_payments add column invoice_set_at timestamptz;
comment on column public.subcontractor_payments.invoice_set_at is 'set by the database: when his invoice (number / VAT / date) was last written';
-- vouchers carrying his invoice so far: written when the voucher was made (no better record)
update public.subcontractor_payments set invoice_set_at = created_at where invoice_number is not null;

alter table public.input_vat_periods add column expected_purchases numeric(14, 2) not null default 0 check (expected_purchases >= 0);
alter table public.input_vat_periods add column expected_subs numeric(14, 2) not null default 0 check (expected_subs >= 0);
-- quarters closed before: purchases only
update public.input_vat_periods set expected_purchases = expected;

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

-- a closed quarter covers this voucher (claimable, his invoice written before the closing)
create or replace function private.sub_voucher_closed(p public.subcontractor_payments)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.input_vat_periods r
                 where r.organization_id = p.organization_id and r.period = private.sub_voucher_vat_quarter(p)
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
    new.invoice_set_at := case when new.invoice_number is not null then now() end;
    return new;
  end if;
  if (new.invoice_number, new.invoice_vat, new.invoice_date) is distinct from (old.invoice_number, old.invoice_vat, old.invoice_date) then
    if private.sub_voucher_closed(old) then
      raise exception 'voucher in a closed quarter' using errcode = '55000';
    end if;
    new.invoice_set_at := case when new.invoice_number is not null then now() end;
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
  if exists (select 1 from public.input_vat_periods where organization_id = p_org and period = p_period) then
    raise exception 'this quarter is closed already' using errcode = '22023';
  end if;
  select * into v_parts from private.input_vat_parts(p_org, p_period);
  if p_recovered > v_parts.purchases + v_parts.subs + 0.005 then
    raise exception 'recovered more than the quarter''s tax' using errcode = '22023';
  end if;
  begin
    insert into public.input_vat_periods (organization_id, period, expected, expected_purchases, expected_subs, recovered, recovered_on, note)
    values (p_org, p_period, v_parts.purchases + v_parts.subs, v_parts.purchases, v_parts.subs, p_recovered, p_on, nullif(btrim(coalesce(p_note, '')), ''))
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
