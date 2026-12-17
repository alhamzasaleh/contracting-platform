-- Piece 4هـ-3 stage B (Abdulaziz's sheet, rule 6): an approved repair deduction settles his oldest unpaid work as
-- offset entries («تسوية بالمقاصة») — rows of subcontractor_payments with method 'offset', tied to the deduction.
-- In his vouchers' VAT chain (2b) they are vouchers: they carry his VAT on the work they settle and take his
-- invoice number / VAT / date like a voucher, count in purchase VAT and are locked by a closed quarter. They are not
-- money: no SP number, no bank / box movement, no Qoyod job, no WhatsApp, no voucher print, never cancelled as a
-- voucher. His balance is unchanged by them — every balance reader keeps counting the deduction itself and leaves the
-- offsets out. What has no work to settle yet stays «لنا عنده» with no VAT, and settles the next work recorded.

alter table public.subcontractor_payments add column backcharge_id uuid references public.subcontractor_backcharges(id) on delete restrict;
alter table public.subcontractor_payments drop constraint subcontractor_payments_method_check;
alter table public.subcontractor_payments add constraint subcontractor_payments_method_check check (method in ('transfer', 'cash', 'cheque', 'offset'));
alter table public.subcontractor_payments alter column number drop not null;
alter table public.subcontractor_payments add constraint subcontractor_payments_offset_shape
  check ((method = 'offset') = (backcharge_id is not null) and (method = 'offset') = (number is null));
create index subcontractor_payments_backcharge_idx on public.subcontractor_payments (backcharge_id) where backcharge_id is not null;

-- only the database writes them (users insert vouchers through RLS; never an offset)
create or replace function private.guard_sub_offset()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.method = 'offset' and coalesce(current_setting('app.sub_offset', true), '') <> 'on' then
    raise exception 'offset entries are made by the database' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger subcontractor_payments_0_offset before insert on public.subcontractor_payments
  for each row execute function private.guard_sub_offset();

-- money-only triggers leave them out
drop trigger subcontractor_payments_number on public.subcontractor_payments;
create trigger subcontractor_payments_number before insert on public.subcontractor_payments
  for each row when (new.method <> 'offset') execute function private.assign_document_number('sub_payment');
drop trigger subcontractor_payments_qoyod on public.subcontractor_payments;
create trigger subcontractor_payments_qoyod after insert on public.subcontractor_payments
  for each row when (new.method <> 'offset') execute function private.qoyod_on_subcontractor_payment();
drop trigger subcontractor_payments_wa_paid on public.subcontractor_payments;
create trigger subcontractor_payments_wa_paid after insert on public.subcontractor_payments
  for each row when (new.method <> 'offset') execute function private.wa_sub_paid();
drop trigger subcontractor_payments_zz_link on public.subcontractor_payments;
create trigger subcontractor_payments_zz_link after insert on public.subcontractor_payments
  for each row when (new.method <> 'offset') execute function private.sub_link_on_movement();


create or replace function private.sub_paid_net(p_sub uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(p.amount) from public.subcontractor_payments p join public.subcontractor_agreements a on a.id = p.agreement_id
                   where a.subcontractor_id = p_sub and p.method <> 'offset'), 0)
       + private.sub_backcharged(p_sub)
       - private.sub_received(p_sub)
$$;

create or replace function private.agreement_paid_net(p_agreement uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = p_agreement and p.method <> 'offset'), 0)
       + coalesce((select sum(b.amount) from public.subcontractor_backcharges b where b.agreement_id = p_agreement and b.status = 'approved'), 0)
       - private.agreement_received(p_agreement)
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
  -- an offset settles work already earned (never above it): no room to check
  if new.method = 'offset' then
    return new;
  end if;
  select * into g from public.subcontractor_agreements where id = new.agreement_id for update;
  select coalesce(sum(p.amount), 0) into v_others from public.subcontractor_payments p where p.agreement_id = g.id and p.id <> new.id and p.method <> 'offset';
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
                      where p.agreement_id = new.agreement_id and p.paid_on <= new.paid_on and p.method <> 'offset')
                   - (select coalesce(sum(r.amount), 0) from public.subcontractor_receipts r
                      where r.agreement_id = new.agreement_id and r.status = 'live' and r.received_on <= new.paid_on);
  return new;
end;
$$;

create or replace function private.sub_payment_receipt_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last text;
begin
  if old.method = 'offset' then
    return old;
  end if;
  -- by each receipt's day: the vouchers dated by then (this one left out) less all his work — what was paid ahead
  -- of it — must still cover what he gave back by then (Munira, 5ج-1 round 2: compared with the paid alone it let
  -- a receipt stand above the advance)
  select r.number into v_last from public.subcontractor_receipts r
  where r.agreement_id = old.agreement_id and r.status = 'live' and r.received_on >= old.paid_on
    and (select coalesce(sum(x.amount), 0) from public.subcontractor_receipts x
         where x.agreement_id = old.agreement_id and x.status = 'live' and x.received_on <= r.received_on)
      > (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p
         where p.agreement_id = old.agreement_id and p.id <> old.id and p.paid_on <= r.received_on and p.method <> 'offset')
        + private.sub_taken_at(old.agreement_id, r.received_on, now())
        - (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = old.agreement_id) + 0.005
  order by r.received_on desc, r.created_at desc limit 1;
  if v_last is not null then
    raise exception 'cancel the receipt first:%', v_last using errcode = '22023';
  end if;
  return old;
end;
$$;

create or replace function private.sub_receipt_snap_on_void()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.method = 'offset' then
    return old;
  end if;
  update public.subcontractor_receipts x set paid_before = x.paid_before - old.amount
  where x.agreement_id = old.agreement_id and x.status = 'live' and x.received_on >= old.paid_on and x.created_at > old.created_at;
  return old;
end;
$$;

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
  select min(coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id and p.paid_on <= d.day and p.method <> 'offset'), 0)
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
  v_ahead := greatest(0, coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id and p.method <> 'offset'), 0)
                        - private.agreement_refunded(g.id)
                        - coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = g.id), 0));
  insert into public.subcontractor_receipts (organization_id, subcontractor_id, agreement_id, contract_id, received_on, amount, method, reference,
                                             proof_path, proof_type, about, refund_part, client_key, earned_then, paid_before, received_before, taken_then, created_by)
  values (g.organization_id, g.subcontractor_id, g.id, g.contract_id, p_day, p_amount, p_method, v_ref,
          p_proof_path, p_proof_type,
          case when v_ahead < 0.005 then 'repair' when v_ahead >= p_amount - 0.005 then 'refund' else 'mixed' end, least(p_amount, round(v_ahead, 2)), p_key,
          -- his account on its day, as a voucher's (by its date, as far as was entered)
          (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = g.id and w.work_date <= p_day),
          (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p where p.agreement_id = g.id and p.paid_on <= p_day and p.method <> 'offset'),
          (select coalesce(sum(x.amount), 0) from public.subcontractor_receipts x where x.agreement_id = g.id and x.status = 'live' and x.received_on <= p_day),
          private.sub_taken_at(g.id, p_day, now()),
          auth.uid())
  returning * into r;
  return r.number;
end;
$$;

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
  if coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id and p.method <> 'offset'), 0)
     + coalesce((select sum(b.amount) from public.subcontractor_backcharges b where b.agreement_id = g.id and b.status = 'approved'), 0)
     - (private.agreement_received(g.id) - r.amount) > v_cap + 0.005 then
    raise exception 'a payment relies on it:%', coalesce((select p.number from public.subcontractor_payments p
                                                           where p.agreement_id = g.id and p.created_at > r.created_at and p.method <> 'offset'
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

create or replace function public.cancel_sub_payment(p_payment uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.subcontractor_payments;
begin
  select * into p from public.subcontractor_payments where id = p_payment;
  -- a page opened before the cancellation: said as such (Munira)
  if p.id is null and exists (select 1 from public.subcontractor_payments_void v where v.id = p_payment and private.is_owner(v.organization_id)) then
    raise exception 'already cancelled' using errcode = '22023';
  end if;
  -- an offset entry goes with its deduction, never cancelled as a voucher
  if p.method = 'offset' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p.id is null or not private.is_owner(p.organization_id)
     or not private.can_access_contract(p.organization_id, private.agreement_contract(p.agreement_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 300 then
    raise exception 'reason required' using errcode = '22023';
  end if;
  -- serialised with payments on the same agreement (the cap and the snapshot lock it too)
  perform 1 from public.subcontractor_agreements where id = p.agreement_id for update;
  select * into p from public.subcontractor_payments where id = p_payment for update;
  if p.id is null then
    raise exception 'already cancelled' using errcode = '22023';
  end if;
  -- Qoyod: the jobs are locked against the worker, then withdrawn only when surely never sent
  perform 1 from public.qoyod_sync_jobs j where j.entity_id = p.id for update;
  perform private.sub_payment_void_qoyod(p);
  delete from public.qoyod_sync_jobs j where j.entity_id = p.id;
  -- the «paid» WhatsApp not sent yet
  -- (one being sent right now is left to the sender — bug-hunter)
  update public.client_messages set status = 'failed', last_error = 'voucher_cancelled'
  where organization_id = p.organization_id and dedupe_key = 'sp:' || p.id and status = 'queued'
    and (claimed_until is null or claimed_until < now());
  insert into public.subcontractor_payments_void (id, organization_id, agreement_id, number, paid_on, amount, method, reference, note,
                                                  proof_path, proof_type, earned_then, paid_before, client_key, created_at, created_by, cancelled_by, reason)
  values (p.id, p.organization_id, p.agreement_id, p.number, p.paid_on, p.amount, p.method, p.reference, p.note,
          p.proof_path, p.proof_type, p.earned_then, p.paid_before, p.client_key, p.created_at, p.created_by, auth.uid(), btrim(p_reason));
  delete from public.subcontractor_payments where id = p.id;
  -- the vouchers recorded after it no longer count it as paid before them (Munira)
  perform set_config('app.sub_void', 'on', true);
  update public.subcontractor_payments x set paid_before = greatest(x.paid_before - p.amount, 0)
  -- the vouchers that counted it (private.sub_payment_snapshot): dated on its day or after it AND entered
  -- after it — a voucher entered before one dated back never counted it (Munira)
  where x.agreement_id = p.agreement_id and x.paid_before is not null
    and x.paid_on >= p.paid_on and x.created_at > p.created_at;
  perform set_config('app.sub_void', 'off', true);
  return p.number;
end;
$$;

create or replace function private.sub_vat_since()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_from date;
  v_defaulted boolean := false;
  v_estimated boolean := tg_op = 'UPDATE' and old.vat_since_estimated;
begin
  -- a signed-in user (this trigger runs as its owner: current_user can't tell)
  if auth.uid() is not null then
    if new.vat_since_estimated and (tg_op = 'INSERT' or not old.vat_since_estimated) then
      raise exception 'the estimate flag is set by the database' using errcode = '42501';
    end if;
    -- any date a user gives (or keeps while changing it) is his certificate's
    if tg_op = 'UPDATE' and new.vat_since is distinct from old.vat_since then
      new.vat_since_estimated := false;
    end if;
  end if;
  if new.vat_number is null then
    new.vat_since := null;
    new.vat_since_estimated := false;
  elsif new.vat_since is null and tg_op = 'UPDATE' and old.vat_number is not null and old.vat_since is not null then
    -- registered already: an empty date keeps his own (never a way around the voucher check — Munira)
    new.vat_since := old.vat_since;
    new.vat_since_estimated := old.vat_since_estimated;
  elsif new.vat_since is null then
    -- a number given now without its date (read from his quote): today, nothing before it changes
    new.vat_since := v_today;
    v_defaulted := true;
  end if;
  if new.vat_since > v_today then
    raise exception 'future date' using errcode = '22023';
  end if;
  -- a date typed over a voucher would change what it covered; not the database's own estimate
  -- (corrected once from his certificate) nor today set by itself (a number read from his quote)
  if tg_op = 'UPDATE' and new.vat_since is distinct from old.vat_since and not v_estimated and not v_defaulted then
    -- a voucher on or after the earlier of the two days would read another VAT (it may cover work in between)
    v_from := least(coalesce(old.vat_since, 'infinity'::date), coalesce(new.vat_since, 'infinity'::date));
    if exists (select 1 from public.subcontractor_payments p join public.subcontractor_agreements a on a.id = p.agreement_id
               where a.subcontractor_id = new.id and p.paid_on >= v_from
                 and (p.method <> 'offset' or p.invoice_number is not null)) then
      raise exception 'vat date has vouchers' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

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
  where s.organization_id = p_org and s.paid_on > p_since and s.method <> 'offset'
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

create or replace function public.qoyod_backfill(p_org uuid, p_from date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before int;
  v_after int;
begin
  if not private.has_permission(p_org, 'settings.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_from > current_date then
    raise exception 'invalid date' using errcode = '22023';
  end if;
  select count(*) into v_before from public.qoyod_sync_jobs where organization_id = p_org;
  update public.qoyod_settings set sync_from = p_from where organization_id = p_org;

  perform private.qoyod_enqueue(p.organization_id, 'invoice', 'contract_payment', p.id, 'cp:' || p.id)
  from public.contract_payments p
  where p.organization_id = p_org and p.status in ('requested', 'paid') and coalesce(p.requested_at, p.paid_at, p.created_at) >= p_from;
  perform private.qoyod_enqueue(p.organization_id, 'invoice_payment', 'contract_payment', p.id, 'cp:' || p.id || ':' || p.paid_amount, p.paid_amount)
  from public.contract_payments p
  where p.organization_id = p_org and coalesce(p.paid_amount, 0) > 0 and coalesce(p.paid_at, p.created_at) >= p_from;

  perform private.qoyod_enqueue(a.organization_id, 'invoice', 'addendum', a.id, 'ad:' || a.id)
  from public.addenda a
  where a.organization_id = p_org and a.status = 'accepted' and coalesce(a.accepted_at, a.created_at) >= p_from;
  perform private.qoyod_enqueue(a.organization_id, 'invoice_payment', 'addendum', a.id, 'ad:' || a.id || ':' || a.paid_amount, a.paid_amount)
  from public.addenda a
  where a.organization_id = p_org and coalesce(a.paid_amount, 0) > 0 and coalesce(a.paid_at::timestamptz, a.created_at) >= p_from;

  perform private.qoyod_enqueue(p.organization_id, 'bill', 'purchase', p.id, 'po:' || p.id)
  from public.purchases p
  where p.organization_id = p_org and p.status = 'recorded' and p.total > 0 and coalesce(p.invoice_date::timestamptz, p.recorded_at, p.created_at) >= p_from;
  perform private.qoyod_enqueue(p.organization_id, 'bill_payment', 'purchase', p.id, 'pp:' || p.id, p.total)
  from public.purchases p
  where p.organization_id = p_org and p.status = 'recorded' and p.total > 0 and p.paid_on is not null and p.paid_on >= p_from;

  perform private.qoyod_enqueue(s.organization_id, 'bill', 'subcontractor_payment', s.id, 'sb:' || s.id)
  from public.subcontractor_payments s where s.organization_id = p_org and s.paid_on >= p_from and s.method <> 'offset';
  perform private.qoyod_enqueue(s.organization_id, 'bill_payment', 'subcontractor_payment', s.id, 'sp:' || s.id, s.amount)
  from public.subcontractor_payments s where s.organization_id = p_org and s.paid_on >= p_from and s.method <> 'offset';

  perform private.qoyod_enqueue(k.organization_id, 'bill', 'commission_payment', k.id, 'mk:' || k.id)
  from public.commission_payments k where k.organization_id = p_org and k.paid_on >= p_from;
  perform private.qoyod_enqueue(k.organization_id, 'bill_payment', 'commission_payment', k.id, 'mkp:' || k.id, k.amount)
  from public.commission_payments k where k.organization_id = p_org and k.paid_on >= p_from;

  -- credit notes (a signed measurement reduced what was invoiced) and their allocation to an unpaid invoice
  perform private.qoyod_enqueue(n.organization_id, 'credit_note', 'credit_note', n.id, 'cn:' || n.id)
  from public.credit_notes n where n.organization_id = p_org and n.party = 'client' and n.issue_date >= p_from;
  perform private.qoyod_enqueue(n.organization_id, 'credit_allocation', 'credit_note', n.id, 'cna:' || n.id, n.total)
  from public.credit_notes n where n.organization_id = p_org and n.party = 'client' and n.payment_id is not null and n.issue_date >= p_from;

  -- a subcontractor's receipt (money he gave back) and his credit note: queued held (piece 5ج-3)
  perform private.qoyod_enqueue(r.organization_id, 'sub_refund', 'subcontractor_receipt', r.id, 'sr:' || r.id, r.amount)
  from public.subcontractor_receipts r where r.organization_id = p_org and r.status = 'live' and r.received_on >= p_from;
  perform private.qoyod_enqueue(n.organization_id, 'sub_credit_note', 'subcontractor_credit_note', n.id, 'scn:' || n.id, n.net + n.vat)
  from public.subcontractor_credit_notes n where n.organization_id = p_org and n.removed_at is null and n.note_date >= p_from;

  -- the owner's own money in and out (piece 5د-3): queued held
  perform private.qoyod_enqueue(o.organization_id, 'owner_movement', 'owner_movement', o.id, 'om:' || o.id, o.amount)
  from public.owner_movements o where o.organization_id = p_org and o.status = 'live' and o.moved_on >= p_from;

  perform private.qoyod_enqueue_petty(p_org, p_from);

  select count(*) into v_after from public.qoyod_sync_jobs where organization_id = p_org;
  return v_after - v_before;
end;
$function$;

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
    -- the company's account, for money he owes us (Sara, 5ج-1): shown only when his balance is ours
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'phone', o.phone, 'logo_path', o.logo_path, 'brand', o.brand,
                              'bank_name', o.bank_name, 'bank_account_name', o.bank_account_name, 'bank_iban', o.bank_iban),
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
                              from public.subcontractor_payments p where p.agreement_id = g.id and p.method <> 'offset'), '[]'::jsonb),
        -- piece 4هـ-3 rule 6: the repair deductions that settled his work here (never money; his invoice like a voucher)
        'offsets', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'paid_on', p.paid_on, 'amount', p.amount, 'vat', p.vat, 'taxable', p.taxable,
                                                'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date, 'our_invoice', b.invoice_number,
                                                'estimated', p.vat > 0 and p.invoice_number is null) order by p.paid_on, p.created_at)
                             from public.subcontractor_payments p join public.subcontractor_backcharges b on b.id = p.backcharge_id
                             where p.agreement_id = g.id and p.method = 'offset'), '[]'::jsonb),
        -- money he gave back (piece 5ج-1): live and cancelled ones, never the reason nor who
        'refunds', coalesce((select jsonb_agg(jsonb_build_object('number', r.number, 'received_on', r.received_on, 'amount', r.amount, 'method', r.method,
                                                'about', r.about, 'at', r.created_at, 'status', r.status,
                                                'cancelled_on', (r.cancelled_at at time zone 'Asia/Riyadh')::date) order by r.received_on, r.created_at)
                             from public.subcontractor_receipts r where r.agreement_id = g.id), '[]'::jsonb),
        -- his credit notes (piece 5ج-2): live ones only, never the reason a note was removed
        'credit_notes', coalesce((select jsonb_agg(jsonb_build_object('note_number', n.note_number, 'note_date', n.note_date, 'net', n.net, 'vat', n.vat,
                                                     'invoice_number', n.invoice_number) order by n.note_date, n.recorded_at)
                                  from public.subcontractor_credit_notes n
                                  where n.agreement_id = g.id and n.removed_at is null), '[]'::jsonb),
        'credit_expected', (select jsonb_build_object('vat', e.v, 'net', private.sub_credit_expected_net(g.id, e.v)) || private.sub_credit_reason(g.id) || jsonb_build_object(
                                                      'invoice_number', (select p.invoice_number from public.subcontractor_payments p
                                                                         where p.agreement_id = g.id and p.invoice_number is not null and p.vat > 0
                                                                         order by p.vat - private.sub_payment_noted(p.id) desc, coalesce(p.invoice_date, p.paid_on) desc, p.created_at desc limit 1))
                            from (select private.sub_credit_expected(g.id) as v) e where e.v > 0.005),
        'dues', coalesce((select jsonb_agg(jsonb_build_object('seq', d.seq, 'percent', d.percent, 'amount', d.amount, 'event', d.event, 'stage', d.stage, 'due_at', d.due_at) order by d.seq)
                          from public.subcontractor_dues d where d.agreement_id = g.id), '[]'::jsonb))
        order by g.created_at desc)
      from public.subcontractor_agreements g
      join public.contracts c on c.id = g.contract_id
      join public.clients cl on cl.id = c.client_id
      where g.subcontractor_id = s.id), '[]'::jsonb));
end;
$$;


-- private.agreement_refunded (the refund part of his receipts) is defined with the receipts (20270328000001)

-- what has no work to settle yet — approved deductions less their offsets, less money he gave back for repairs
create or replace function private.sub_offsets_sync(p_sub uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'Asia/Riyadh')::date;
  v_org uuid;
  g record;
  b record;
  x public.subcontractor_payments;
  v_over numeric;
  v_rec numeric;
  v_open numeric;
  v_put numeric;
begin
  select s.organization_id into v_org from public.subcontractors s where s.id = p_sub;
  if v_org is null then
    return;
  end if;
  -- his agreements, in one order (serialised with vouchers, work and deductions on them)
  perform 1 from public.subcontractor_agreements a where a.subcontractor_id = p_sub order by a.id for update;
  perform set_config('app.sub_offset', 'on', true);
  -- 1. an agreement paid beyond its work (a voucher came, work went): its newest free offsets go
  for g in select a.id from public.subcontractor_agreements a where a.subcontractor_id = p_sub loop
    v_over := coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id), 0)
            - private.agreement_refunded(g.id)
            - coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = g.id), 0);
    for x in select p.* from public.subcontractor_payments p
             where p.agreement_id = g.id and p.method = 'offset' and p.invoice_number is null
             order by p.paid_on desc, p.created_at desc loop
      exit when v_over <= 0.005;
      continue when private.sub_voucher_closed(x);
      delete from public.subcontractor_payments where id = x.id;
      v_over := v_over - x.amount;
    end loop;
  end loop;
  -- 2. what each deduction still has to settle; money he gave back for repairs settles the oldest first
  v_rec := coalesce((select sum(r.amount - r.refund_part) from public.subcontractor_receipts r
                     where r.subcontractor_id = p_sub and r.status = 'live'), 0);
  for b in select k.id, k.amount, k.agreement_id from public.subcontractor_backcharges k
           where k.subcontractor_id = p_sub and k.status = 'approved' order by k.decided_at, k.id loop
    v_open := b.amount - coalesce((select sum(p.amount) from public.subcontractor_payments p where p.backcharge_id = b.id), 0);
    v_put := least(greatest(v_open, 0), v_rec);
    v_rec := v_rec - v_put;
    v_open := v_open - v_put;
    -- settled beyond it (a receipt for it came after): its newest free offsets go
    if v_open < -0.005 then
      for x in select p.* from public.subcontractor_payments p
               where p.backcharge_id = b.id and p.invoice_number is null order by p.paid_on desc, p.created_at desc loop
        exit when v_open >= -0.005;
        continue when private.sub_voucher_closed(x);
        delete from public.subcontractor_payments where id = x.id;
        v_open := v_open + x.amount;
      end loop;
    end if;
    -- 3. settle his oldest unpaid work, across his agreements (first in, first paid — in 4d's order)
    for g in
      select a.id, u.unpaid
      from public.subcontractor_agreements a
      cross join lateral (
        select coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = a.id), 0)
             - coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = a.id), 0)
             + private.agreement_refunded(a.id) as unpaid,
               -- by 4d's due day: the later of the work's day and the Riyadh day it was recorded (Abdulaziz's match)
               (select min(c.due) from (
                  select greatest(w.work_date, (w.created_at at time zone 'Asia/Riyadh')::date) as due,
                         sum(w.amount) over (order by greatest(w.work_date, (w.created_at at time zone 'Asia/Riyadh')::date), w.work_date, w.created_at, w.id) as cum
                  from public.subcontractor_work w where w.agreement_id = a.id) c
                where c.cum > coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = a.id), 0)
                              - private.agreement_refunded(a.id) + 0.005) as since
      ) u
      where a.subcontractor_id = p_sub and u.unpaid > 0.005
      order by u.since nulls last, a.created_at, a.id
    loop
      exit when v_open <= 0.005;
      v_put := round(least(v_open, g.unpaid), 2);
      insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, backcharge_id)
      values (v_org, g.id, v_day, v_put, 'offset', b.id);
      v_open := v_open - v_put;
    end loop;
  end loop;
  perform set_config('app.sub_offset', 'off', true);
end;
$$;
revoke all on function private.sub_offsets_sync(uuid) from public;

-- when: a deduction approved / cancelled, work recorded / changed, a voucher recorded / cancelled, a receipt recorded / cancelled
create or replace function private.sub_offsets_on_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agreement uuid;
begin
  if tg_table_name = 'subcontractor_backcharges' then
    perform private.sub_offsets_sync(new.subcontractor_id);
    return null;
  end if;
  if tg_table_name = 'subcontractor_receipts' then
    perform private.sub_offsets_sync(new.subcontractor_id);
    return null;
  end if;
  v_agreement := case when tg_op = 'DELETE' then old.agreement_id else new.agreement_id end;
  perform private.sub_offsets_sync((select a.subcontractor_id from public.subcontractor_agreements a where a.id = v_agreement));
  -- work moved to another subcontractor's agreement: the first one's offsets are settled again too (Munira)
  if tg_op = 'UPDATE' and tg_table_name = 'subcontractor_work' and old.agreement_id <> new.agreement_id
     and (select a.subcontractor_id from public.subcontractor_agreements a where a.id = old.agreement_id)
         is distinct from (select a.subcontractor_id from public.subcontractor_agreements a where a.id = new.agreement_id) then
    perform private.sub_offsets_sync((select a.subcontractor_id from public.subcontractor_agreements a where a.id = old.agreement_id));
  end if;
  return null;
end;
$$;
create trigger subcontractor_work_zzz_offsets after insert or delete on public.subcontractor_work
  for each row execute function private.sub_offsets_on_change();
-- any update whose amount ends up different — also when an earlier trigger changed it (the area cut by a measurement
-- sheet, his VAT split again): `update of amount` sees only the columns the statement named (Munira)
create trigger subcontractor_work_zzz_offsets_upd after update on public.subcontractor_work
  for each row when (old.amount is distinct from new.amount or old.agreement_id is distinct from new.agreement_id)
  execute function private.sub_offsets_on_change();
create trigger subcontractor_payments_zzzz_offsets after insert on public.subcontractor_payments
  for each row when (new.method <> 'offset') execute function private.sub_offsets_on_change();
create trigger subcontractor_payments_zzzz_offsets_void after delete on public.subcontractor_payments
  for each row when (old.method <> 'offset') execute function private.sub_offsets_on_change();
create trigger subcontractor_payments_zzzz_offsets_invoice after update of invoice_number on public.subcontractor_payments
  for each row when (new.method = 'offset' and old.invoice_number is not null and new.invoice_number is null) execute function private.sub_offsets_on_change();
create trigger subcontractor_receipts_zz_offsets after insert or update of status on public.subcontractor_receipts
  for each row execute function private.sub_offsets_on_change();
create trigger subcontractor_backcharges_zz_offsets after insert or update of status on public.subcontractor_backcharges
  for each row when (new.status in ('approved', 'cancelled')) execute function private.sub_offsets_on_change();

-- what was taken off him on an agreement by a day (a voucher's / a receipt's `taken_then`): the offsets on it — a
-- deduction settles the work they cover, whichever project it was for — and what deductions on it still hold as
-- ours with him (not settled by any offset). A voucher on project B whose work a deduction on A settled thus
-- prints what is truly left to him (Munira, stage B)
create or replace function private.sub_taken_at(p_agreement uuid, p_day date, p_at timestamptz)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(o.amount) from public.subcontractor_payments o
                   where o.agreement_id = p_agreement and o.method = 'offset' and o.paid_on <= p_day and o.created_at <= p_at), 0)
       + coalesce((select sum(greatest(0, b.amount - coalesce((select sum(o.amount) from public.subcontractor_payments o
                                                               where o.backcharge_id = b.id and o.created_at <= p_at), 0)))
                   from public.subcontractor_backcharges b
                   where b.agreement_id = p_agreement and b.status = 'approved' and b.decided_at <= p_at
                     and (b.decided_at at time zone 'Asia/Riyadh')::date <= p_day), 0)
$$;
revoke all on function private.sub_taken_at(uuid, date, timestamptz) from public;

-- every agreement of one subcontractor, locked in one order before anything moves his money: work, vouchers,
-- receipts and deductions all re-settle his offsets over every agreement, so they must queue in the same order
-- (else a voucher on B and work on A at once dead-lock — Munira)
create or replace function private.sub_lock_agreements()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agreement uuid := case when tg_op = 'DELETE' then old.agreement_id else new.agreement_id end;
begin
  perform 1 from public.subcontractor_agreements a
  where a.subcontractor_id = (select g.subcontractor_id from public.subcontractor_agreements g where g.id = v_agreement)
  order by a.id for update;
  if tg_op = 'UPDATE' and old.agreement_id <> new.agreement_id then
    perform 1 from public.subcontractor_agreements a
    where a.subcontractor_id = (select g.subcontractor_id from public.subcontractor_agreements g where g.id = old.agreement_id)
    order by a.id for update;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function private.sub_lock_agreements() from public;
-- every update: its amount may change by a later trigger (quantity, base), which this one can't see yet
create trigger a_subcontractor_work_lock before insert or update or delete on public.subcontractor_work
  for each row execute function private.sub_lock_agreements();
create trigger a_subcontractor_payments_lock before insert or delete on public.subcontractor_payments
  for each row execute function private.sub_lock_agreements();
create trigger a_subcontractor_receipts_lock before insert or update of status on public.subcontractor_receipts
  for each row execute function private.sub_lock_agreements();

-- cancelling an approved deduction takes its offsets away — refused while his invoice is on one, or one sits in a
-- closed VAT quarter (Abdulaziz's sheet, rule 7)
create or replace function private.sub_backcharge_offsets_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.subcontractor_payments;
begin
  if not (old.status = 'approved' and new.status = 'cancelled') then
    return new;
  end if;
  -- a closed quarter first: its offset carries his invoice, which can't be removed while the quarter is closed (Munira)
  for x in select p.* from public.subcontractor_payments p where p.backcharge_id = old.id loop
    if private.sub_voucher_closed(x) then
      raise exception 'voucher in a closed quarter' using errcode = '55000';
    end if;
  end loop;
  for x in select p.* from public.subcontractor_payments p where p.backcharge_id = old.id loop
    if x.invoice_number is not null then
      raise exception 'his invoice is on the offset' using errcode = '55000';
    end if;
  end loop;
  perform set_config('app.sub_offset', 'on', true);
  delete from public.subcontractor_payments where backcharge_id = old.id;
  perform set_config('app.sub_offset', 'off', true);
  return new;
end;
$$;
create trigger subcontractor_backcharges_offsets_cancel before update of status on public.subcontractor_backcharges
  for each row execute function private.sub_backcharge_offsets_cancel();

-- deductions approved before: settled now
do $$
declare
  s record;
begin
  for s in select distinct k.subcontractor_id from public.subcontractor_backcharges k where k.status = 'approved' loop
    perform private.sub_offsets_sync(s.subcontractor_id);
  end loop;
end;
$$;


-- each deduction's share of what a voucher / a receipt counted as taken, frozen with it (Munira, round 3): cancelling a
-- deduction takes off exactly the share it had when the document was made. Recounting from today's offsets went
-- wrong both ways — offsets made after the voucher (still 690 after cancelling) and another deduction's offsets of
-- the same day (its 115 wiped) — since offsets are deleted and written again as his work moves.
create or replace function private.sub_taken_parts(p_agreement uuid, p_day date, p_at timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(y.k, y.v) filter (where y.v > 0), '{}'::jsonb)
  from (
    select x.k, round(sum(x.v), 2) as v
    from (
      select o.backcharge_id::text as k, o.amount as v
      from public.subcontractor_payments o
      where o.agreement_id = p_agreement and o.method = 'offset' and o.paid_on <= p_day and o.created_at <= p_at
      union all
      select b.id::text, greatest(0, b.amount - coalesce((select sum(o.amount) from public.subcontractor_payments o
                                                          where o.backcharge_id = b.id and o.created_at <= p_at), 0))
      from public.subcontractor_backcharges b
      where b.agreement_id = p_agreement and b.status = 'approved' and b.decided_at <= p_at
        and (b.decided_at at time zone 'Asia/Riyadh')::date <= p_day
    ) x
    group by x.k
  ) y
$$;
revoke all on function private.sub_taken_parts(uuid, date, timestamptz) from public;

-- the total is the sum of the parts (one rule)
create or replace function private.sub_taken_at(p_agreement uuid, p_day date, p_at timestamptz)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.value::numeric), 0) from jsonb_each_text(private.sub_taken_parts(p_agreement, p_day, p_at)) e
$$;
revoke all on function private.sub_taken_at(uuid, date, timestamptz) from public;

alter table public.subcontractor_payments add column taken_parts jsonb not null default '{}'::jsonb;
alter table public.subcontractor_receipts add column taken_parts jsonb not null default '{}'::jsonb;

create or replace function private.sub_payment_taken()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- only cancelling a deduction takes its share off (users never write them)
    if coalesce(current_setting('app.sub_taken', true), '') <> 'on' then
      new.taken_then := old.taken_then;
      new.taken_parts := old.taken_parts;
    end if;
    return new;
  end if;
  new.taken_parts := private.sub_taken_parts(new.agreement_id, new.paid_on, now());
  new.taken_then := private.sub_taken_at(new.agreement_id, new.paid_on, now());
  return new;
end;
$$;
revoke all on function private.sub_payment_taken() from public;
drop trigger subcontractor_payments_taken on public.subcontractor_payments;
create trigger subcontractor_payments_taken before insert or update of taken_then, taken_parts on public.subcontractor_payments
  for each row execute function private.sub_payment_taken();

-- a receipt freezes its parts the same way (record_sub_receipt writes its taken_then)
create or replace function private.sub_receipt_taken_parts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if coalesce(current_setting('app.sub_taken', true), '') <> 'on' then
      new.taken_then := old.taken_then;
      new.taken_parts := old.taken_parts;
    end if;
    return new;
  end if;
  new.taken_parts := private.sub_taken_parts(new.agreement_id, new.received_on, now());
  return new;
end;
$$;
revoke all on function private.sub_receipt_taken_parts() from public;
create trigger subcontractor_receipts_taken before insert or update of taken_then, taken_parts on public.subcontractor_receipts
  for each row execute function private.sub_receipt_taken_parts();

-- a deduction no longer approved: its own share off every receipt that counted it (was: its whole amount off the
-- receipts of its own agreement — wrong when its offsets sat on another project, Munira)
create or replace function private.sub_receipt_snap_on_backcharge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'approved' and new.status is distinct from 'approved' then
    perform set_config('app.sub_taken', 'on', true);
    update public.subcontractor_receipts x
    set taken_then = greatest(0, x.taken_then - (x.taken_parts ->> old.id::text)::numeric),
        taken_parts = x.taken_parts - old.id::text
    where x.subcontractor_id = old.subcontractor_id and x.status = 'live' and x.taken_parts ? old.id::text;
    perform set_config('app.sub_taken', 'off', true);
  end if;
  return new;
end;
$$;
revoke all on function private.sub_receipt_snap_on_backcharge() from public;

-- documents already made: their parts as they stood when made (offsets made since are after them)
do $$
begin
  perform set_config('app.sub_taken', 'on', true);
  update public.subcontractor_payments p set taken_parts = private.sub_taken_parts(p.agreement_id, p.paid_on, p.created_at)
  where p.method <> 'offset' and p.taken_then > 0;
  update public.subcontractor_receipts x set taken_parts = private.sub_taken_parts(x.agreement_id, x.received_on, x.created_at)
  where x.taken_then > 0;
  perform set_config('app.sub_taken', 'off', true);
end;
$$;
