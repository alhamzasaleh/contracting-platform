-- Piece 5ج-1 (Abdulaziz's sheet, Dec 2026): money a subcontractor gives back — a receipt voucher SR-.
-- * recorded on one agreement (one project) when we are owed: paid to him + repair deductions taken off him
--   − his work − earlier receipts, on that agreement AND over his whole account (Saleh: «نقداً فقط إذا ما بقي له شي»)
-- * a receipt counts as a payment taken back everywhere his balance is read: his balance, the payday
--   (sub_pay_due), what is left of a stage payment (mark_sub_due), the agreement's cap, «paid him more» alerts,
--   later vouchers' «paid before»; the bank / box get it in (cash_movements kind `sub_refund`)
-- * the project's cost never moves (his work doesn't)
-- * no VAT on it (not a tax document); his credit note (5ج-2) reflects the VAT
-- * cancelled by the owner with a reason; its line stays «ملغى» and moves nothing; a voucher whose
--   cancellation would leave more received than paid on its agreement is refused («cancel SR- first»)
-- * no user writes: record_sub_receipt / cancel_sub_receipt only

create table public.subcontractor_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  number text not null,
  subcontractor_id uuid not null references public.subcontractors (id) on delete restrict,
  agreement_id uuid not null references public.subcontractor_agreements (id) on delete restrict,
  contract_id uuid not null references public.contracts (id) on delete restrict,
  received_on date not null,
  amount numeric(14, 2) not null check (amount > 0),
  method text not null check (method in ('cash', 'transfer')),
  reference text check (reference is null or char_length(reference) between 1 and 80),
  proof_path text,
  proof_type text check (proof_type is null or proof_type in ('image/jpeg', 'image/png', 'application/pdf')),
  -- what it settles: money paid ahead of his work (refund), a repair cost taken off him (repair), or both (mixed)
  about text not null check (about in ('refund', 'repair', 'mixed')),
  -- the part of it that gave back money paid ahead of his work on its day (the rest a repair cost) — Munira:
  -- one receipt may hold both, and only this part is money against his work (offsets, his credit note)
  refund_part numeric(14, 2) not null default 0 check (refund_part >= 0),
  check (refund_part <= amount),
  client_key uuid,
  -- his account on its day, fixed when entered (like a voucher's)
  earned_then numeric(14, 2) not null default 0,
  paid_before numeric(14, 2) not null default 0,
  received_before numeric(14, 2) not null default 0,
  taken_then numeric(14, 2) not null default 0,
  status text not null default 'live' check (status in ('live', 'cancelled')),
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) between 3 and 300),
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  constraint subcontractor_receipts_org_number_key unique (organization_id, number),
  constraint subcontractor_receipts_proof check ((proof_path is null) = (proof_type is null) and (proof_path is null or method = 'transfer'))
);
create unique index subcontractor_receipts_client_key on public.subcontractor_receipts (organization_id, client_key) where client_key is not null;
create unique index subcontractor_receipts_proof_path on public.subcontractor_receipts (proof_path) where proof_path is not null;
create index subcontractor_receipts_agreement on public.subcontractor_receipts (agreement_id) where status = 'live';
create index subcontractor_receipts_sub on public.subcontractor_receipts (subcontractor_id) where status = 'live';
create index subcontractor_receipts_contract on public.subcontractor_receipts (contract_id);

create trigger subcontractor_receipts_number before insert on public.subcontractor_receipts
  for each row execute function private.assign_document_number('sub_receipt');
create trigger subcontractor_receipts_lock_number before update of number on public.subcontractor_receipts
  for each row execute function private.lock_number();

alter table public.subcontractor_receipts enable row level security;
-- read like his vouchers (finance.view, or purchases.view + costs.view), within the viewer's projects
create policy subcontractor_receipts_select on public.subcontractor_receipts for select to authenticated
  using (((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')))
         or (select private.has_permission(organization_id, 'finance.view')));
create policy subcontractor_receipts_project_scope on public.subcontractor_receipts as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, contract_id))
  with check (private.can_access_contract(organization_id, contract_id));
revoke all on public.subcontractor_receipts from public, anon, authenticated;
grant select on public.subcontractor_receipts to authenticated;
grant all on public.subcontractor_receipts to service_role;
select private.enable_audit('public.subcontractor_receipts');

-- 1) the number SR- -----------------------------------------------------------------------------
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
  end
$$;

-- 2) one rule for «paid to him, net» -------------------------------------------------------------
-- what he received back from us and gave back: live receipts
create or replace function private.sub_received(p_sub uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(r.amount), 0) from public.subcontractor_receipts r where r.subcontractor_id = p_sub and r.status = 'live'
$$;
revoke all on function private.sub_received(uuid) from public;

create or replace function private.agreement_received(p_agreement uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(r.amount), 0) from public.subcontractor_receipts r where r.agreement_id = p_agreement and r.status = 'live'
$$;
revoke all on function private.agreement_received(uuid) from public;

-- what he gave back on an agreement for money paid beyond his work (the refund part of his receipts); money he gave
-- back for a repair belongs to the deduction, never to his work (Munira)
create or replace function private.agreement_refunded(p_agreement uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(r.refund_part), 0) from public.subcontractor_receipts r
  where r.agreement_id = p_agreement and r.status = 'live'
$$;
revoke all on function private.agreement_refunded(uuid) from public;

-- what counts as paid to him on one agreement: vouchers + approved repair deductions − live receipts
create or replace function private.agreement_paid_net(p_agreement uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = p_agreement), 0)
       + coalesce((select sum(b.amount) from public.subcontractor_backcharges b where b.agreement_id = p_agreement and b.status = 'approved'), 0)
       - private.agreement_received(p_agreement)
$$;
revoke all on function private.agreement_paid_net(uuid) from public;

-- the same over his whole account
create or replace function private.sub_paid_net(p_sub uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(p.amount) from public.subcontractor_payments p join public.subcontractor_agreements a on a.id = p.agreement_id
                   where a.subcontractor_id = p_sub), 0)
       + private.sub_backcharged(p_sub)
       - private.sub_received(p_sub)
$$;
revoke all on function private.sub_paid_net(uuid) from public;

-- what we are owed by him (≥ 0): on one agreement / over every agreement of his
create or replace function private.agreement_owed_us(p_agreement uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, private.agreement_paid_net(p_agreement)
                     - coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = p_agreement), 0))
$$;
revoke all on function private.agreement_owed_us(uuid) from public;

create or replace function private.sub_balance(p_sub uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  -- earned − paid (net): > 0 we owe him, < 0 he owes us
  select coalesce((select sum(w.amount) from public.subcontractor_work w join public.subcontractor_agreements a on a.id = w.agreement_id
                   where a.subcontractor_id = p_sub), 0)
       - private.sub_paid_net(p_sub)
$$;
revoke all on function private.sub_balance(uuid) from public;

-- 3) recording one ---------------------------------------------------------------------------------
create or replace function public.record_sub_receipt(p_agreement uuid, p_day date, p_amount numeric, p_method text,
                                                     p_reference text default null, p_key uuid default null,
                                                     p_proof_path text default null, p_proof_type text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  r public.subcontractor_receipts;
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_here numeric;
  v_all numeric;
  v_ahead numeric;
  v_byday numeric;
  v_ext text;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  if g.id is null or not private.has_permission(g.organization_id, 'finance.manage')
     or not private.can_access_contract(g.organization_id, g.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- the same dialog sent again after a lost answer: the receipt it made, never a second one
  if p_key is not null then
    select * into r from public.subcontractor_receipts where organization_id = g.organization_id and client_key = p_key;
    if r.id is not null then
      if r.agreement_id = g.id and r.received_on = p_day and r.amount = p_amount and r.method = p_method then
        return r.number;
      end if;
      raise exception 'key changed' using errcode = '22023';
    end if;
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 100000000 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;
  if p_day is null or p_day > (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'future date' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('cash', 'transfer') then
    raise exception 'invalid method' using errcode = '22023';
  end if;
  if v_ref is not null and char_length(v_ref) > 80 then
    raise exception 'invalid reference' using errcode = '22023';
  end if;
  -- serialised with every payment / receipt of his (payments lock their agreement): all his agreements, in order
  perform 1 from public.subcontractor_agreements a where a.subcontractor_id = g.subcontractor_id order by a.id for update;
  v_here := private.agreement_owed_us(g.id);
  v_all := greatest(0, -private.sub_balance(g.subcontractor_id));
  if p_amount > v_all + 0.005 then
    -- what he is owed over his other projects covers it (or nothing is owed at all); the figure only to
    -- someone who sees all his projects (it is his whole account)
    raise exception 'more than he owes us:%', case when private.sees_every_project(g.organization_id) then to_char(v_all, 'FM999999999990.00') else '' end using errcode = '22023';
  end if;
  if p_amount > v_here + 0.005 then
    raise exception 'more than owed here:%', to_char(v_here, 'FM999999999990.00') using errcode = '22023';
  end if;
  -- and by its own day: money paid to him (and repairs taken off him) by then, less what he gave back by then
  -- and all his work — a receipt never predates the money it returns (Munira, 5ج-1); checked again on the day
  -- of every later receipt, which counts this one too (Munira, round 2: one dated back slipped under them)
  select min(coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id and p.paid_on <= d.day), 0)
             + private.sub_taken_at(g.id, d.day, now())
             - coalesce((select sum(x.amount) from public.subcontractor_receipts x where x.agreement_id = g.id and x.status = 'live' and x.received_on <= d.day), 0))
    into v_byday
  from (select p_day as day
        union select x.received_on from public.subcontractor_receipts x where x.agreement_id = g.id and x.status = 'live' and x.received_on > p_day) d;
  v_byday := v_byday - coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = g.id), 0);
  if p_amount > greatest(v_byday, 0) + 0.005 then
    raise exception 'more than owed that day:%', to_char(greatest(v_byday, 0), 'FM999999999990.00') using errcode = '22023';
  end if;
  if p_proof_path is not null then
    v_ext := case p_proof_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'application/pdf' then 'pdf' end;
    if p_method <> 'transfer' or v_ext is null
       or p_proof_path !~ ('^' || g.organization_id::text || '/' || g.contract_id::text || '/subr-[0-9a-f-]{36}\.' || v_ext || '$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'transfer-proofs' and o.name = p_proof_path)
       or exists (select 1 from public.subcontractor_receipts x where x.proof_path = p_proof_path) then
      raise exception 'invalid proof file' using errcode = '22023';
    end if;
  elsif p_proof_type is not null then
    raise exception 'invalid proof file' using errcode = '22023';
  end if;
  -- money he was paid ahead of his work on it (else what is owed is a repair cost taken off him)
  v_ahead := greatest(0, coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id), 0)
                        - private.agreement_refunded(g.id)
                        - coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = g.id), 0));
  insert into public.subcontractor_receipts (organization_id, subcontractor_id, agreement_id, contract_id, received_on, amount, method, reference,
                                             proof_path, proof_type, about, refund_part, client_key, earned_then, paid_before, received_before, taken_then, created_by)
  values (g.organization_id, g.subcontractor_id, g.id, g.contract_id, p_day, p_amount, p_method, v_ref,
          p_proof_path, p_proof_type,
          case when v_ahead < 0.005 then 'repair' when v_ahead >= p_amount - 0.005 then 'refund' else 'mixed' end, least(p_amount, round(v_ahead, 2)), p_key,
          -- his account on its day, as a voucher's (by its date, as far as was entered)
          (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = g.id and w.work_date <= p_day),
          (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p where p.agreement_id = g.id and p.paid_on <= p_day),
          (select coalesce(sum(x.amount), 0) from public.subcontractor_receipts x where x.agreement_id = g.id and x.status = 'live' and x.received_on <= p_day),
          private.sub_taken_at(g.id, p_day, now()),
          auth.uid())
  returning * into r;
  return r.number;
end;
$$;
revoke all on function public.record_sub_receipt(uuid, date, numeric, text, text, uuid, text, text) from public, anon;
grant execute on function public.record_sub_receipt(uuid, date, numeric, text, text, uuid, text, text) to authenticated;

-- 4) cancelling one (the owner only, with a reason) -------------------------------------------------
create or replace function public.cancel_sub_receipt(p_id uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.subcontractor_receipts;
  g public.subcontractor_agreements;
  v_cap numeric;
begin
  select * into r from public.subcontractor_receipts where id = p_id;
  if r.id is null or not private.is_owner(r.organization_id) or not private.can_access_contract(r.organization_id, r.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 300 then
    raise exception 'reason required' using errcode = '22023';
  end if;
  perform 1 from public.subcontractor_agreements where id = r.agreement_id for update;
  select * into r from public.subcontractor_receipts where id = p_id for update;
  if r.status <> 'live' then
    raise exception 'already cancelled' using errcode = '22023';
  end if;
  -- a voucher paid in the room it made would leave his vouchers over the agreement (Munira, 5ج-1)
  select * into g from public.subcontractor_agreements where id = r.agreement_id;
  v_cap := case when g.status = 'closed' and g.schedule = 'stages'
                then (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = g.id)
                else private.agreement_value_vat(g.id) end;
  if coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id), 0)
     + coalesce((select sum(b.amount) from public.subcontractor_backcharges b where b.agreement_id = g.id and b.status = 'approved'), 0)
     - (private.agreement_received(g.id) - r.amount) > v_cap + 0.005 then
    raise exception 'a payment relies on it:%', coalesce((select p.number from public.subcontractor_payments p
                                                           where p.agreement_id = g.id and p.created_at > r.created_at
                                                           order by p.created_at desc limit 1), '') using errcode = '22023';
  end if;
  update public.subcontractor_receipts set status = 'cancelled', cancel_reason = btrim(p_reason), cancelled_at = now(), cancelled_by = auth.uid()
  where id = r.id;
  -- the WhatsApp not sent yet (one being sent right now is left to the sender)
  update public.client_messages set status = 'failed', last_error = 'receipt_cancelled'
  where organization_id = r.organization_id and dedupe_key = 'sub_refund:' || r.id and status = 'queued'
    and (claimed_until is null or claimed_until < now());
  -- the vouchers that counted it (dated on its day or after, entered after it) count it no more
  perform set_config('app.sub_void', 'on', true);
  update public.subcontractor_payments x set paid_before = x.paid_before + r.amount
  where x.agreement_id = r.agreement_id and x.paid_before is not null
    and x.paid_on >= r.received_on and x.created_at > r.created_at;
  perform set_config('app.sub_void', 'off', true);
  -- and the receipts after it that counted it
  update public.subcontractor_receipts x set received_before = x.received_before - r.amount
  where x.agreement_id = r.agreement_id and x.id <> r.id and x.status = 'live'
    and x.received_on >= r.received_on and x.created_at > r.created_at;
  return r.number;
end;
$$;
revoke all on function public.cancel_sub_receipt(uuid, text) from public, anon;
grant execute on function public.cancel_sub_receipt(uuid, text) to authenticated;

-- users never write a receipt (the functions above are definer; this keeps even a future grant honest)
create or replace function private.guard_sub_receipt()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.amount, new.agreement_id, new.received_on, new.method) is distinct from (old.amount, old.agreement_id, old.received_on, old.method) then
    raise exception 'receipts never change' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and old.status = 'cancelled' then
    raise exception 'already cancelled' using errcode = '22023';
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function private.guard_sub_receipt() from public;
create trigger subcontractor_receipts_a_guard before insert or update or delete on public.subcontractor_receipts
  for each row execute function private.guard_sub_receipt();

-- a voucher's cancellation that would leave more received back than paid on its agreement: the receipt first
create or replace function private.sub_payment_receipt_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last text;
begin
  -- by each receipt's day: the vouchers dated by then (this one left out) less all his work — what was paid ahead
  -- of it — must still cover what he gave back by then (Munira, 5ج-1 round 2: compared with the paid alone it let
  -- a receipt stand above the advance)
  select r.number into v_last from public.subcontractor_receipts r
  where r.agreement_id = old.agreement_id and r.status = 'live' and r.received_on >= old.paid_on
    and (select coalesce(sum(x.amount), 0) from public.subcontractor_receipts x
         where x.agreement_id = old.agreement_id and x.status = 'live' and x.received_on <= r.received_on)
      > (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p
         where p.agreement_id = old.agreement_id and p.id <> old.id and p.paid_on <= r.received_on)
        + private.sub_taken_at(old.agreement_id, r.received_on, now())
        - (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = old.agreement_id) + 0.005
  order by r.received_on desc, r.created_at desc limit 1;
  if v_last is not null then
    raise exception 'cancel the receipt first:%', v_last using errcode = '22023';
  end if;
  return old;
end;
$$;
revoke all on function private.sub_payment_receipt_guard() from public;
create trigger subcontractor_payments_receipt_guard before delete on public.subcontractor_payments
  for each row execute function private.sub_payment_receipt_guard();

-- a receipt's own account line counted them: a voucher cancelled / a repair deduction cancelled come off it
-- (as cancelling a voucher corrects the later vouchers — Munira, 5ج-1)
create or replace function private.sub_receipt_snap_on_void()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.subcontractor_receipts x set paid_before = x.paid_before - old.amount
  where x.agreement_id = old.agreement_id and x.status = 'live' and x.received_on >= old.paid_on and x.created_at > old.created_at;
  return old;
end;
$$;
revoke all on function private.sub_receipt_snap_on_void() from public;
create trigger subcontractor_payments_receipt_snap after delete on public.subcontractor_payments
  for each row execute function private.sub_receipt_snap_on_void();

create or replace function private.sub_receipt_snap_on_backcharge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'approved' and new.status is distinct from 'approved' and old.decided_at is not null then
    update public.subcontractor_receipts x set taken_then = greatest(0, x.taken_then - old.amount)
    where x.agreement_id = old.agreement_id and x.status = 'live'
      and x.received_on >= (old.decided_at at time zone 'Asia/Riyadh')::date and x.created_at > old.decided_at;
  end if;
  return new;
end;
$$;
revoke all on function private.sub_receipt_snap_on_backcharge() from public;
create trigger subcontractor_backcharges_receipt_snap after update of status on public.subcontractor_backcharges
  for each row execute function private.sub_receipt_snap_on_backcharge();

-- an agreement holding a receipt stays on its project (as with payments, cancelled vouchers and work; latest 20270315000003)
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
          or exists (select 1 from public.subcontractor_work w where w.agreement_id = old.id)
          or exists (select 1 from public.subcontractor_receipts r where r.agreement_id = old.id)) then
    raise exception 'agreement has records' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.guard_agreement_contract() from public, anon, authenticated;

-- 5) every reader of his balance takes receipts off what he was paid -------------------------------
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
    -- vouchers + approved repair deductions − money he gave back (piece 5ج-1)
    select private.sub_paid_net(p_sub) as v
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
  -- (piece 4d); repair deductions count as paid, money he gave back is taken off what he was paid (piece 5ج-1)
  select least(d.amount, greatest(private.sub_balance((select g.subcontractor_id from public.subcontractor_agreements g where g.id = d.agreement_id)), 0))
  into v_left;
  if v_left <= 0.005 then
    return;
  end if;
  select c.number into v_number from public.contracts c where c.id = d.contract_id;
  select s.name, s.number, s.phone, s.is_active into v_sub from public.subcontractor_agreements a join public.subcontractors s on s.id = a.subcontractor_id where a.id = d.agreement_id;
  perform private.notify(d.organization_id, 'finance.manage', 'subcontractor_due',
    jsonb_build_object('number', v_number, 'name', v_sub.name, 'amount', round(v_left, 2), 'seq', d.seq, 'stage', d.stage,
                       'payday', private.next_payday((now() at time zone 'Asia/Riyadh')::date, private.org_sub_payday(d.organization_id))),
    '/purchases/subcontractors?s=' || v_sub.number, 'sub_due:' || d.id, d.contract_id, 'costs.view');
  if v_sub.is_active then
    perform private.message_to(d.organization_id, null, v_sub.phone, v_sub.name, 'sub_due',
      jsonb_build_object('amount', round(v_left, 2), 'event', d.event, 'stage', d.stage, 'project', v_number,
                         'payday', private.next_payday((now() at time zone 'Asia/Riyadh')::date, private.org_sub_payday(d.organization_id))),
      'sub_due_wa:' || d.id);
  end if;
end;
$$;

-- the agreement's cap: money he gave back makes room again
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
  -- approved repair deductions take room like a payment (4هـ-2); money he gave back frees it (5ج-1)
  v_others := v_others + coalesce((select sum(b.amount) from public.subcontractor_backcharges b where b.agreement_id = g.id and b.status = 'approved'), 0)
            - private.agreement_received(g.id);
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

-- a voucher's «paid before»: the vouchers dated on or before its day, less the money he gave back by then
create or replace function private.sub_payment_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.earned_then := old.earned_then;
    -- only cancelling an earlier voucher / a receipt corrects «paid before»
    if coalesce(current_setting('app.sub_void', true), '') <> 'on' then
      new.paid_before := old.paid_before;
    end if;
    return new;
  end if;
  new.created_at := now();
  perform 1 from public.subcontractor_agreements where id = new.agreement_id for update;
  new.earned_then := (select coalesce(sum(w.amount), 0) from public.subcontractor_work w
                      where w.agreement_id = new.agreement_id and w.work_date <= new.paid_on);
  new.paid_before := (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p
                      where p.agreement_id = new.agreement_id and p.paid_on <= new.paid_on)
                   - (select coalesce(sum(r.amount), 0) from public.subcontractor_receipts r
                      where r.agreement_id = new.agreement_id and r.status = 'live' and r.received_on <= new.paid_on);
  return new;
end;
$$;

-- «paid him more than he earned» after a measurement sheet trims his work: money he gave back counts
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
      v_paid := private.agreement_paid_net(g.id);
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
      delete from public.subcontractor_work w using public.subcontractor_dues d
        where d.agreement_id = g.id and d.event = 'signing' and w.id = d.work_id;
      delete from public.subcontractor_dues where agreement_id = g.id and (due_at is null or event = 'signing');
      update public.subcontractor_agreements set status = 'closed' where id = g.id;
      v_paid := private.agreement_paid_net(g.id);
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

-- 6) the bank / the box: money in ------------------------------------------------------------------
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
  select v.recovered_on, 'bank', v.recovered, 'vat_refund', null::text
  from public.input_vat_periods v
  where v.organization_id = p_org and v.recovered > 0 and v.recovered_on > p_since;
end;
$$;

-- 7) his page link: a receipt is a movement on his account (piece 4ح's rule: +90 days on a live link) --
create trigger subcontractor_receipts_zz_link after insert on public.subcontractor_receipts
  for each row execute function private.sub_link_on_movement();

-- the reminder before his link ends counts money he gave back
create or replace function public.run_sub_link_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  m record;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_n int := 0;
begin
  for r in
    select l.id as link_id, s.id as sub, s.organization_id as org, s.name, s.number,
           ((l.expires_at - interval '1 millisecond') at time zone 'Asia/Riyadh')::date as last_day
    from public.subcontractor_portal_links l
    join public.subcontractors s on s.id = l.subcontractor_id
    where l.revoked_at is null and l.expires_at > now() and s.is_active
      and ((l.expires_at - interval '1 millisecond') at time zone 'Asia/Riyadh')::date between v_today and v_today + 7
      and (
        exists (select 1 from public.subcontractor_agreements g where g.subcontractor_id = s.id and g.status = 'active')
        or exists (select 1 from public.maintenance_forwards f where f.subcontractor_id = s.id and f.status in ('sent', 'accepted'))
        or abs(private.sub_balance(s.id)) > 0.005
      )
  loop
    for m in
      select ms.user_id from public.memberships ms
      where ms.organization_id = r.org and ms.status = 'active'
        and 'purchases.manage' = any (private.member_permissions(r.org, ms.user_id))
        and 'costs.view' = any (private.member_permissions(r.org, ms.user_id))
        and not exists (select 1 from public.subcontractor_agreements g where g.subcontractor_id = r.sub
                        and not private.member_can_access(r.org, ms.user_id, g.contract_id))
    loop
      perform private.notify_member(r.org, m.user_id, 'sub_link_expiring',
        jsonb_build_object('name', r.name, 'number', r.number, 'day', r.last_day),
        '/projects/subcontractors/' || r.number || '#sub-link', 'sub_link_expiring:' || r.link_id || ':' || r.last_day);
      v_n := v_n + 1;
    end loop;
  end loop;
  return v_n;
end;
$$;

-- 8) the audit log: read like his vouchers, by their project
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
    ('subcontractor_agreement_versions', array['purchases.view+costs.view']),
    ('subcontractor_agreements', array['purchases.view+costs.view']),
    ('subcontractor_work', array['purchases.view+costs.view']),
    ('subcontractor_dues', array['purchases.view+costs.view']),
    ('subcontractor_backcharges', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_receipts', array['purchases.view+costs.view', 'finance.view']),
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


-- 9) WhatsApp: he paid us, the proof is his (sheet ق8): sent with his page's «valid until» when it opens
alter table public.client_messages drop constraint if exists client_messages_kind_check;
alter table public.client_messages add constraint client_messages_kind_check check (kind in (
  'receipt', 'maintenance_done', 'maintenance_received', 'maintenance_closed', 'maintenance_rejected',
  'payment_request', 'payment_late', 'transfer_rejected', 'stage_done', 'stage_final', 'measurement', 'addendum',
  'survey_booked', 'request_declined', 'partner_paid', 'sub_paid',
  'maintenance_update', 'stage_received', 'handover_done', 'warranty_ending', 'credit_due', 'refund_paid',
  'quote_pending', 'contract_pending', 'partner_reward_due', 'sub_agreement', 'salary_paid', 'document_expiry',
  'stage_update', 'sub_due', 'sub_warranty', 'sub_agreement_sign', 'sub_refund'));

create or replace function private.wa_sub_refund()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
begin
  select sc.phone, sc.name, c.number as project into s
  from public.subcontractors sc join public.contracts c on c.id = new.contract_id
  where sc.id = new.subcontractor_id;
  -- never our numbers: the project is read when sent (message_to checks automatic sending and his number)
  perform private.message_to(new.organization_id, null, s.phone, s.name, 'sub_refund',
    jsonb_build_object('amount', new.amount, 'project', s.project), 'sub_refund:' || new.id);
  return null;
end;
$$;
revoke all on function private.wa_sub_refund() from public;
-- after the link's extension (zz_link): the «valid until» is read when sent anyway
create trigger subcontractor_receipts_zzz_wa after insert on public.subcontractor_receipts
  for each row execute function private.wa_sub_refund();

-- until when his page opens, read when the message is sent (piece 4ح) — the receipt too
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
  if m.id is null or m.kind not in ('sub_paid', 'sub_agreement', 'sub_warranty', 'sub_agreement_sign', 'sub_refund') then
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

-- 10) his page: the receipts on each agreement and the receipt itself ------------------------------
create or replace function public.subcontractor_portal_receipt(p_number text, p_token text, p_receipt text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  r public.subcontractor_receipts;
  o public.organizations;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null or p_receipt is null or char_length(p_receipt) > 30 then
    return null;
  end if;
  select * into r from public.subcontractor_receipts x
  where x.number = p_receipt and x.organization_id = l.organization_id and x.subcontractor_id = l.subcontractor_id;
  if r.id is null then
    return null;
  end if;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'cr_number', o.cr_number, 'vat_number', o.vat_number, 'phone', o.phone,
                              'city', o.city, 'address', o.address, 'signatory_name', o.signatory_name, 'signatory_title', o.signatory_title, 'logo_path', o.logo_path, 'brand', o.brand),
    -- no cancel reason, no staff, no proof file on his copy
    'receipt', jsonb_build_object('number', r.number, 'received_on', r.received_on, 'amount', r.amount, 'method', r.method, 'reference', r.reference,
                                  'about', r.about, 'earned_then', r.earned_then, 'paid_before', r.paid_before, 'received_before', r.received_before,
                                  'taken_then', r.taken_then,
                                  'cancelled', case when r.status = 'cancelled' then jsonb_build_object('on', (r.cancelled_at at time zone 'Asia/Riyadh')::date) end),
    'subcontractor', (select jsonb_build_object('number', s.number, 'name', s.name, 'vat_number', s.vat_number) from public.subcontractors s where s.id = r.subcontractor_id),
    'agreement', (select jsonb_build_object('contract', c.number, 'client', cl.name, 'title', c.title, 'scope', g.scope, 'schedule', g.schedule)
                  from public.subcontractor_agreements g join public.contracts c on c.id = g.contract_id join public.clients cl on cl.id = c.client_id
                  where g.id = r.agreement_id));
end;
$$;
revoke all on function public.subcontractor_portal_receipt(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_receipt(text, text, text) to service_role;

-- his page lists the receipts on each agreement (the latest definition, 20270327000001, + refunds)
create or replace function public.subcontractor_portal_view(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  s public.subcontractors;
  o public.organizations;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  select * into s from public.subcontractors where id = l.subcontractor_id;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'phone', o.phone, 'logo_path', o.logo_path, 'brand', o.brand),
    'subcontractor', jsonb_build_object('number', s.number, 'name', s.name, 'vat_number', s.vat_number, 'vat_since', s.vat_since, 'vat_since_estimated', s.vat_since_estimated),
    'vat_rate', coalesce((select ps.vat_percent from public.pricing_settings ps where ps.organization_id = o.id), 15),
    'buyer', jsonb_build_object('name', o.name, 'legal_name', o.legal_name, 'vat_number', o.vat_number, 'cr_number', o.cr_number, 'address', o.address, 'city', o.city),
    'expires_at', l.expires_at,
    'payday', private.org_sub_payday(o.id),
    'agreements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'number', g.number, 'contract', c.number, 'client', cl.name, 'title', c.title, 'city', coalesce(c.site_city, cl.city), 'district', coalesce(c.site_district, cl.district),
        'scope', g.scope, 'basis', g.basis, 'rate', g.rate, 'quantity_m2', g.quantity_m2, 'schedule', g.schedule, 'status', g.status, 'created_at', g.created_at,
        'price_includes_vat', g.price_includes_vat, 'vat_review', g.vat_review,
        'sign', (select jsonb_build_object('status', v.status, 'version', v.version, 'sent_at', v.sent_at, 'signed_at', v.signed_at,
                                           'signed_name', v.signed_name, 'remarked', v.remark is not null)
                 from private.sub_agreement_shown(g.id) v where v.id is not null),
        'changed', private.sub_agreement_changed(g.id),
        -- his warranty only once he signed it, with the months he signed
        'warranty', (select jsonb_build_object('months', (sv.terms ->> 'warranty_months')::int,
                                               'handover_on', (private.handover_at(c.id) at time zone 'Asia/Riyadh')::date,
                                               'ends_on', private.warranty_end(c.id))
                     from public.subcontractor_agreement_versions sv
                     where sv.agreement_id = g.id and sv.status = 'signed' and coalesce((sv.terms ->> 'warranty_months')::int, 0) > 0
                       and c.status <> 'cancelled'
                     order by sv.version desc limit 1),
        'work', coalesce((select jsonb_agg(jsonb_build_object('work_date', w.work_date, 'quantity_m2', w.quantity_m2, 'percent', w.percent, 'amount', w.amount, 'net', coalesce(w.net, w.amount), 'vat', coalesce(w.vat, 0),
                                                        'recorded', (w.created_at at time zone 'Asia/Riyadh')::date) order by w.work_date, w.created_at)
                          from public.subcontractor_work w where w.agreement_id = g.id), '[]'::jsonb),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'proof', p.proof_path is not null, 'at', p.created_at,
                                                 'vat', p.vat, 'taxable', p.taxable, 'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date,
                                                 'estimated', p.vat > 0 and p.invoice_number is null) order by p.paid_on, p.created_at)
                              from public.subcontractor_payments p where p.agreement_id = g.id), '[]'::jsonb),
        -- money he gave back (piece 5ج-1): live and cancelled ones, never the reason nor who
        'refunds', coalesce((select jsonb_agg(jsonb_build_object('number', r.number, 'received_on', r.received_on, 'amount', r.amount, 'method', r.method,
                                                'about', r.about, 'at', r.created_at, 'status', r.status,
                                                'cancelled_on', (r.cancelled_at at time zone 'Asia/Riyadh')::date) order by r.received_on, r.created_at)
                             from public.subcontractor_receipts r where r.agreement_id = g.id), '[]'::jsonb),
        'dues', coalesce((select jsonb_agg(jsonb_build_object('seq', d.seq, 'percent', d.percent, 'amount', d.amount, 'event', d.event, 'stage', d.stage, 'due_at', d.due_at) order by d.seq)
                          from public.subcontractor_dues d where d.agreement_id = g.id), '[]'::jsonb))
        order by g.created_at desc)
      from public.subcontractor_agreements g
      join public.contracts c on c.id = g.contract_id
      join public.clients cl on cl.id = c.client_id
      where g.subcontractor_id = s.id), '[]'::jsonb));
end;
$$;
revoke all on function public.subcontractor_portal_view(text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_view(text, text) to service_role;
