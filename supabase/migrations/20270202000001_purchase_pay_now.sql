-- =============================================================================
-- «مدفوعة الآن» (owner, Nov 2026): a supplier invoice paid on the spot is recorded with its
-- payment in one step — public.submit_purchase_paid(purchase, day, bank | cash), finance.manage.
-- Above the approval limit the choice waits on the purchase (pay_now_on / pay_now_from) and the
-- database records the payment when the purchase is approved, so it is never lost. Users never
-- write the choice by hand; editing the purchase back to draft drops it.
-- Non-destructive: two nullable columns, one function, two triggers.
-- =============================================================================

alter table public.purchases
  add column if not exists pay_now_on date,
  add column if not exists pay_now_from text check (pay_now_from in ('bank', 'cash')),
  add constraint purchases_pay_now_pair check ((pay_now_on is null) = (pay_now_from is null));

-- only submit_purchase_paid (definer, as the table owner) writes the choice; back to draft drops it
create or replace function private.guard_purchase_pay_now()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- rejected, cancelled or edited back to draft: the waiting choice goes (submit_purchase_paid sets it again)
  if tg_op = 'UPDATE' and new.status in ('draft', 'rejected', 'cancelled') and old.status is distinct from new.status then
    new.pay_now_on := null;
    new.pay_now_from := null;
    return new;
  end if;
  if current_user in ('authenticated', 'anon') and (
     (tg_op = 'INSERT' and (new.pay_now_on is not null or new.pay_now_from is not null))
     or (tg_op = 'UPDATE' and (new.pay_now_on is distinct from old.pay_now_on or new.pay_now_from is distinct from old.pay_now_from))) then
    raise exception 'the payment on record is set through submit_purchase_paid' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger purchases_pay_now_guard before insert or update on public.purchases
  for each row execute function private.guard_purchase_pay_now();

-- recorded (at once, or when approved) with a waiting choice → paid as chosen
create or replace function private.purchase_pay_on_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'recorded' and old.status is distinct from 'recorded' and new.pay_now_on is not null and new.paid_on is null then
    update public.purchases
    set paid_on = new.pay_now_on, paid_from = new.pay_now_from, pay_now_on = null, pay_now_from = null
    where id = new.id;
  end if;
  return null;
end;
$$;
create trigger purchases_pay_on_record after update of status on public.purchases
  for each row execute function private.purchase_pay_on_record();

create or replace function public.submit_purchase_paid(p_id uuid, p_date date, p_from text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.purchases;
  v_status text;
begin
  select * into p from public.purchases where id = p_id for update;
  if p.id is null or not private.has_permission(p.organization_id, 'finance.manage')
     or (p.contract_id is not null and not private.can_access_contract(p.organization_id, p.contract_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- an invoice date is needed: Qoyod dates the bill by it, and the payment can't come before its bill
  if p_date is null or p_date > (now() at time zone 'Asia/Riyadh')::date or p_from is null or p_from not in ('bank', 'cash')
     or p.invoice_date is null or p_date < p.invoice_date then
    raise exception 'invalid payment' using errcode = '22023';
  end if;
  if p.status not in ('draft', 'rejected') then
    raise exception 'already submitted' using errcode = '22023';
  end if;
  -- the choice first: recording (now, or on approval) pays it
  update public.purchases set pay_now_on = p_date, pay_now_from = p_from where id = p_id;
  v_status := public.submit_purchase(p_id);
  -- the approver sees that approving also records the supplier's payment
  if v_status = 'pending_approval' then
    update public.approvals set details = details || jsonb_build_object('pay_now_on', p_date, 'pay_now_from', p_from)
    where entity = 'purchase' and entity_id = p_id and status = 'pending';
  end if;
  return v_status;
end;
$$;
revoke all on function public.submit_purchase_paid(uuid, date, text) from public, anon;
grant execute on function public.submit_purchase_paid(uuid, date, text) to authenticated, service_role;
