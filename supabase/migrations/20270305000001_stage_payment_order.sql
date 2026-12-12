-- Owner, Dec 2026: «ما اقدر اغلق مرحله ويوجد مرحله سابقه لم تغلق، او دفعه الثالثه قبل ماتدفع الي قبلها».
-- (a) a stage goes to the client only once every earlier stage of the contract was sent to him or confirmed;
-- (b) a schedule payment is recorded only once every earlier schedule payment is paid;
-- (c) a schedule payment is asked for by hand only once every earlier one was asked for.
-- Measurement settlements and additional works stay outside the order. Non-destructive.

create or replace function private.stage_order_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.status = 'awaiting_client' and old.status is distinct from 'awaiting_client'
     and exists (
       select 1 from public.project_stages e
       where e.contract_id = new.contract_id and e.seq < new.seq and e.status not in ('awaiting_client', 'confirmed')
     ) then
    raise exception 'earlier stage open' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.stage_order_guard() from public;

drop trigger if exists project_stages_order_guard on public.project_stages;
create trigger project_stages_order_guard before update on public.project_stages
  for each row execute function private.stage_order_guard();

-- an earlier schedule payment with something left to pay
create or replace function private.earlier_payment_unpaid(p public.contract_payments)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p.kind = 'schedule' and exists (
    select 1 from public.contract_payments e
    where e.contract_id = p.contract_id and e.kind = 'schedule' and e.seq < p.seq
      and e.status <> 'paid' and e.amount - coalesce(e.paid_amount, 0) > 0.005
  )
$$;
revoke all on function private.earlier_payment_unpaid(public.contract_payments) from public;

create or replace function public.record_client_payment(p_payment uuid, p_paid_on date, p_amount numeric, p_method text, p_reference text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.contract_payments;
  v_total numeric;
begin
  select * into p from public.contract_payments where id = p_payment for update;
  if p.id is null or not private.has_permission(p.organization_id, 'finance.manage')
     or not private.can_access_contract(p.organization_id, p.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_paid_on is null or p_paid_on > current_date + 1
     or p_method not in ('transfer', 'cash', 'cheque', 'card') or char_length(p_reference) > 80 then
    raise exception 'invalid payment' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contracts c where c.id = p.contract_id and c.status = 'accepted') then
    raise exception 'the contract isn''t accepted' using errcode = '22023';
  end if;
  if p.status = 'paid' then
    raise exception 'already paid' using errcode = '22023';
  end if;
  if private.earlier_payment_unpaid(p) then
    raise exception 'earlier payment unpaid' using errcode = '22023';
  end if;
  v_total := coalesce(p.paid_amount, 0) + p_amount;
  if v_total > p.amount + 0.005 then
    raise exception 'more than the amount due' using errcode = '22023';
  end if;
  update public.contract_payments
  set paid_amount = v_total, paid_at = p_paid_on, paid_method = p_method, paid_reference = nullif(trim(p_reference), ''),
      requested_at = coalesce(requested_at, now()),
      status = case when v_total >= amount - 0.005 then 'paid' else 'requested' end
  where id = p.id;
  return case when v_total >= p.amount - 0.005 then 'paid' else 'partial' end;
end;
$$;

create or replace function private.payment_request_block(p public.contract_payments)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not exists (select 1 from public.contracts c where c.id = p.contract_id and c.status = 'accepted') then 'the contract isn''t accepted'
    -- stage payments follow the client's confirmation, unless the project has no such stage
    when p.due_event = 'signing'
         or (p.due_event not in ('material_supply', 'custom')
             and exists (select 1 from public.project_stages s where s.contract_id = p.contract_id and s.payment_event = p.due_event))
      then 'stage payments are requested when the client confirms the stage'
    when p.status <> 'pending' then 'already requested'
    when p.kind = 'schedule' and exists (
      select 1 from public.contract_payments e
      where e.contract_id = p.contract_id and e.kind = 'schedule' and e.seq < p.seq
        and e.status = 'pending' and e.amount > 0.005
    ) then 'earlier payment not requested'
  end
$$;
revoke all on function private.payment_request_block(public.contract_payments) from public;

create or replace function public.request_contract_payment(p_payment uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.contract_payments;
  v_block text;
begin
  select * into p from public.contract_payments where id = p_payment for update;
  if p.id is null
     or not (private.has_permission(p.organization_id, 'finance.manage') or private.has_permission(p.organization_id, 'quotes.manage'))
     or not private.can_access_contract(p.organization_id, p.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_block := private.payment_request_block(p);
  if v_block is not null then
    raise exception '%', v_block using errcode = '22023';
  end if;
  update public.contract_payments set status = 'requested' where id = p.id;
end;
$$;
