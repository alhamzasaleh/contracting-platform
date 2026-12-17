-- Piece 5ج-3 (Abdulaziz's sheet, Dec 2026): a subcontractor's receipt voucher (SR-, money he gave back) and his
-- credit note go into the Qoyod queue HELD. Qoyod isn't connected yet; on the day it is, nothing must be entered
-- by hand — but their Qoyod form (a debit note on his bill, or a journal entry; a receipt from the vendor) is not
-- verified against a real account with the accountant. So:
-- * two kinds: sub_refund (sr:<id>) and sub_credit_note (scn:<id>), queued by triggers only while sending is on
--   (private.qoyod_enqueue), and by «send earlier from a date» (qoyod_backfill)
-- * qoyod_claim_jobs never claims them (HELD_KINDS in src/lib/qoyod/payloads.ts = the list below, a unit test);
--   releasing them is a code change + migration, never a setting
-- * held = never in Qoyod: cancelling the receipt / removing the note stays allowed, and withdraws its job

alter table public.qoyod_sync_jobs drop constraint qoyod_sync_jobs_kind_check;
alter table public.qoyod_sync_jobs add constraint qoyod_sync_jobs_kind_check check (kind in (
  'customer', 'vendor', 'invoice', 'invoice_payment', 'bill', 'bill_payment', 'payroll', 'transfer', 'credit_note', 'credit_allocation',
  'sub_refund', 'sub_credit_note'));
alter table public.qoyod_sync_jobs drop constraint qoyod_sync_jobs_entity_type_check;
alter table public.qoyod_sync_jobs add constraint qoyod_sync_jobs_entity_type_check check (entity_type in (
  'client', 'supplier', 'subcontractor', 'contract_payment', 'addendum', 'purchase', 'payroll_run', 'subcontractor_payment',
  'petty_cash', 'petty_cash_opening', 'marketer', 'commission_payment', 'credit_note', 'subcontractor_receipt', 'subcontractor_credit_note'));

-- 1) queued when recorded, withdrawn when cancelled / removed (it never left: held jobs are never claimed) ------
create or replace function private.qoyod_sub_receipt_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.status = 'live' then
    perform private.qoyod_enqueue(new.organization_id, 'sub_refund', 'subcontractor_receipt', new.id, 'sr:' || new.id, new.amount);
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
    delete from public.qoyod_sync_jobs j
    where j.entity_id = new.id and j.kind = 'sub_refund' and j.first_claimed_at is null;
  end if;
  return null;
end;
$$;
revoke all on function private.qoyod_sub_receipt_job() from public;
create trigger subcontractor_receipts_qoyod after insert or update of status on public.subcontractor_receipts
  for each row execute function private.qoyod_sub_receipt_job();

create or replace function private.qoyod_sub_credit_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.removed_at is null then
    perform private.qoyod_enqueue(new.organization_id, 'sub_credit_note', 'subcontractor_credit_note', new.id, 'scn:' || new.id, new.net + new.vat);
  elsif tg_op = 'UPDATE' and new.removed_at is not null and old.removed_at is null then
    delete from public.qoyod_sync_jobs j
    where j.entity_id = new.id and j.kind = 'sub_credit_note' and j.first_claimed_at is null;
  end if;
  return null;
end;
$$;
revoke all on function private.qoyod_sub_credit_job() from public;
create trigger subcontractor_credit_notes_qoyod after insert or update of removed_at on public.subcontractor_credit_notes
  for each row execute function private.qoyod_sub_credit_job();

-- 2) never claimed (copied from 20270317000002_sub_voucher_vat.sql, plus the held kinds) --------------------
create or replace function public.qoyod_claim_jobs(p_limit integer)
returns setof public.qoyod_sync_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.qoyod_sync_jobs set status = 'queued'
  where status = 'running' and updated_at < now() - interval '10 minutes';
  return query
  with claimed as (
  update public.qoyod_sync_jobs j set status = 'running', attempts = j.attempts + 1
  where j.id in (
    select q.id from public.qoyod_sync_jobs q
    join public.qoyod_settings s on s.organization_id = q.organization_id and s.enabled
    where q.status = 'queued' and q.next_attempt_at <= now()
      and (s.invoice_status = 'Approved' or q.kind not in ('invoice_payment', 'bill_payment', 'payroll', 'transfer', 'credit_allocation'))
      -- held until their Qoyod form is confirmed with the accountant on a real account (piece 5ج-3): never claimed
      and q.kind <> all (array['sub_refund', 'sub_credit_note'])
      and not (q.entity_type = 'subcontractor_payment' and q.kind in ('bill', 'bill_payment') and exists (
        select 1 from public.subcontractor_payments sp
        where sp.id = q.entity_id and sp.invoice_number is null
          -- only a voucher that may carry his VAT waits (no VAT number / before his registration: at once — Munira, round 12)
          and private.sub_invoice_vat_cap(sp.agreement_id, sp.paid_on, sp.amount) > 0
          and private.sub_invoice_deadline(sp.paid_on) >= (now() at time zone 'Asia/Riyadh')::date))
    order by case q.kind when 'customer' then 0 when 'vendor' then 0 when 'invoice' then 1 when 'bill' then 1 when 'credit_note' then 2 else 3 end, q.created_at
    limit least(greatest(p_limit, 1), 50)
    for update of q skip locked)
  returning j.*)
  select * from claimed c
  order by case c.kind when 'customer' then 0 when 'vendor' then 0 when 'invoice' then 1 when 'bill' then 1 when 'credit_note' then 2 else 3 end, c.created_at;
  -- a voucher's bill sent without his invoice goes with no VAT: ours says the same from that moment
  perform set_config('app.sub_vat', 'on', true);
  update public.subcontractor_payments sp set vat = 0, taxable = 0
  where sp.invoice_number is null and (sp.vat <> 0 or sp.taxable <> 0)
    and exists (select 1 from public.qoyod_sync_jobs j
                where j.entity_id = sp.id and j.entity_type = 'subcontractor_payment' and j.kind = 'bill' and j.first_claimed_at is not null);
  perform set_config('app.sub_vat', 'off', true);
end;
$$;

-- 3) «send earlier from a date» covers them (copied from 20270122000002_measurement_review.sql) ----------------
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
  from public.subcontractor_payments s where s.organization_id = p_org and s.paid_on >= p_from;
  perform private.qoyod_enqueue(s.organization_id, 'bill_payment', 'subcontractor_payment', s.id, 'sp:' || s.id, s.amount)
  from public.subcontractor_payments s where s.organization_id = p_org and s.paid_on >= p_from;

  perform private.qoyod_enqueue(k.organization_id, 'bill', 'commission_payment', k.id, 'mk:' || k.id)
  from public.commission_payments k where k.organization_id = p_org and k.paid_on >= p_from;
  perform private.qoyod_enqueue(k.organization_id, 'bill_payment', 'commission_payment', k.id, 'mkp:' || k.id, k.amount)
  from public.commission_payments k where k.organization_id = p_org and k.paid_on >= p_from;

  -- credit notes (a signed measurement reduced what was invoiced) and their allocation to an unpaid invoice
  perform private.qoyod_enqueue(n.organization_id, 'credit_note', 'credit_note', n.id, 'cn:' || n.id)
  from public.credit_notes n where n.organization_id = p_org and n.issue_date >= p_from;
  perform private.qoyod_enqueue(n.organization_id, 'credit_allocation', 'credit_note', n.id, 'cna:' || n.id, n.total)
  from public.credit_notes n where n.organization_id = p_org and n.payment_id is not null and n.issue_date >= p_from;

  -- a subcontractor's receipt (money he gave back) and his credit note: queued held (piece 5ج-3)
  perform private.qoyod_enqueue(r.organization_id, 'sub_refund', 'subcontractor_receipt', r.id, 'sr:' || r.id, r.amount)
  from public.subcontractor_receipts r where r.organization_id = p_org and r.status = 'live' and r.received_on >= p_from;
  perform private.qoyod_enqueue(n.organization_id, 'sub_credit_note', 'subcontractor_credit_note', n.id, 'scn:' || n.id, n.net + n.vat)
  from public.subcontractor_credit_notes n where n.organization_id = p_org and n.removed_at is null and n.note_date >= p_from;

  perform private.qoyod_enqueue_petty(p_org, p_from);

  select count(*) into v_after from public.qoyod_sync_jobs where organization_id = p_org;
  return v_after - v_before;
end;
$function$;
