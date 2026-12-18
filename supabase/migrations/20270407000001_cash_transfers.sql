-- Cash sheet, piece 1 (Abdulaziz's sheet, Saleh 18 Dec 2026 «ابدأوها الحين»): a numbered internal transfer
-- voucher between the bank and the box — «سند تحويل داخلي» (TR-), both ways: cash drawn from the bank into the
-- box (to_cash), cash deposited from the box into the bank (to_bank).
-- * one sequence TR for both ways (one document type; the way is printed on it); never reused
-- * recorded only by public.record_cash_transfer (finance.manage), cancelled with a reason by the owner only
--   (public.cancel_cash_transfer); never edited; no user writes
-- * the bank and the box follow it (cash_movements kind `transfer`, one row out of one, one into the other): the
--   company's cash total never changes; no project cost, no VAT
-- * Qoyod: queued HELD (cash_transfer, tr:<id>) while sending is on and by qoyod_backfill — its entry (cash account
--   ↔ bank) waits for the accountant's word; cancelling withdraws a job never claimed

create table public.cash_transfers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  number text not null,
  direction text not null check (direction in ('to_cash', 'to_bank')),
  amount numeric(14, 2) not null check (amount > 0),
  moved_on date not null,
  reason text not null check (char_length(reason) between 3 and 300),
  reference text check (reference is null or char_length(reference) between 1 and 80),
  -- the company's bank account when the voucher was recorded (Sara: the voucher names it); written only by record_cash_transfer
  bank jsonb,
  client_key uuid,
  status text not null default 'live' check (status in ('live', 'cancelled')),
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) between 3 and 300),
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  constraint cash_transfers_org_number_key unique (organization_id, number),
  constraint cash_transfers_cancelled check ((status = 'cancelled') = (cancel_reason is not null))
);
create unique index cash_transfers_client_key on public.cash_transfers (organization_id, client_key) where client_key is not null;
create index cash_transfers_org_day on public.cash_transfers (organization_id, moved_on) where status = 'live';

create trigger cash_transfers_number before insert on public.cash_transfers
  for each row execute function private.assign_document_number('cash_transfer');
create trigger cash_transfers_lock_number before update of number on public.cash_transfers
  for each row execute function private.lock_number();

alter table public.cash_transfers enable row level security;
create policy cash_transfers_select on public.cash_transfers for select to authenticated
  using ((select private.has_permission(organization_id, 'finance.view')));
revoke all on public.cash_transfers from public, anon, authenticated;
grant select on public.cash_transfers to authenticated;
grant all on public.cash_transfers to service_role;
select private.enable_audit('public.cash_transfers');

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
    when 'cash_transfer' then 'TR'
  end
$$;


create or replace function public.record_cash_transfer(p_org uuid, p_direction text, p_amount numeric, p_day date, p_reason text,
                                                       p_reference text default null, p_key uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.cash_transfers;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
begin
  if p_org is null or not private.has_permission(p_org, 'finance.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_direction is null or p_direction not in ('to_cash', 'to_bank') then
    raise exception 'invalid direction' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 100000000 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;
  if p_day is null or p_day > (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'future date' using errcode = '22023';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'reason required' using errcode = '22023';
  end if;
  if v_ref is not null and char_length(v_ref) > 80 then
    raise exception 'invalid text' using errcode = '22023';
  end if;
  -- the same dialog sent again after a lost answer: the voucher it made, never a second one (checked after the lock,
  -- so the same key sent twice at once finds the first)
  perform pg_advisory_xact_lock(hashtext('cash_transfers:' || p_org::text));
  if p_key is not null then
    select * into t from public.cash_transfers where organization_id = p_org and client_key = p_key;
    if t.id is not null then
      if t.direction = p_direction and t.amount = p_amount and t.moved_on = p_day then
        return t.number;
      end if;
      raise exception 'key changed' using errcode = '22023';
    end if;
  end if;
  insert into public.cash_transfers (organization_id, direction, amount, moved_on, reason, reference, bank, client_key, created_by)
  values (p_org, p_direction, p_amount, p_day, v_reason, v_ref, private.org_bank(p_org), p_key, auth.uid())
  returning * into t;
  return t.number;
end;
$$;
revoke all on function public.record_cash_transfer(uuid, text, numeric, date, text, text, uuid) from public, anon;
grant execute on function public.record_cash_transfer(uuid, text, numeric, date, text, text, uuid) to authenticated;

create or replace function public.cancel_cash_transfer(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.cash_transfers;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into t from public.cash_transfers where id = p_id;
  if t.id is null or not private.is_owner(t.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'reason required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('cash_transfers:' || t.organization_id::text));
  select * into t from public.cash_transfers where id = p_id for update;
  if t.status = 'cancelled' then
    raise exception 'already cancelled' using errcode = '22023';
  end if;
  update public.cash_transfers set status = 'cancelled', cancel_reason = v_reason, cancelled_at = now(), cancelled_by = auth.uid()
  where id = t.id;
end;
$$;
revoke all on function public.cancel_cash_transfer(uuid, text) from public, anon;
grant execute on function public.cancel_cash_transfer(uuid, text) to authenticated;

-- the bank / box read it (copied from 20270402000001_backcharge_offsets.sql, plus the transfers)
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
  -- money moved between the bank and the box (TR-, piece 1 of the cash sheet): out of one, into the other
  select t.moved_on, x.account,
         case when (t.direction = 'to_cash') = (x.account = 'cash') then t.amount else -t.amount end,
         'transfer', t.number
  from public.cash_transfers t
  cross join lateral (select unnest(array['bank', 'cash']) as account) x
  where t.organization_id = p_org and t.status = 'live' and t.moved_on > p_since
  union all
  select v.recovered_on, 'bank', v.recovered, 'vat_refund', null::text
  from public.input_vat_periods v
  where v.organization_id = p_org and v.recovered > 0 and v.recovered_on > p_since;
end;
$$;


-- Qoyod: queued held (copied from 20270331000003_owner_qoyod_held.sql, plus cash_transfer)
alter table public.qoyod_sync_jobs drop constraint qoyod_sync_jobs_kind_check;
alter table public.qoyod_sync_jobs add constraint qoyod_sync_jobs_kind_check check (kind in (
  'customer', 'vendor', 'invoice', 'invoice_payment', 'bill', 'bill_payment', 'payroll', 'transfer', 'credit_note', 'credit_allocation',
  'sub_refund', 'sub_credit_note', 'owner_movement', 'cash_transfer'));
alter table public.qoyod_sync_jobs drop constraint qoyod_sync_jobs_entity_type_check;
alter table public.qoyod_sync_jobs add constraint qoyod_sync_jobs_entity_type_check check (entity_type in (
  'client', 'supplier', 'subcontractor', 'contract_payment', 'addendum', 'purchase', 'payroll_run', 'subcontractor_payment',
  'petty_cash', 'petty_cash_opening', 'marketer', 'commission_payment', 'credit_note', 'subcontractor_receipt', 'subcontractor_credit_note',
  'owner_movement', 'cash_transfer'));

create or replace function private.qoyod_cash_transfer_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.status = 'live' then
    perform private.qoyod_enqueue(new.organization_id, 'cash_transfer', 'cash_transfer', new.id, 'tr:' || new.id, new.amount);
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then
    if exists (select 1 from public.qoyod_sync_jobs j where j.entity_id = new.id and j.kind = 'cash_transfer' and j.first_claimed_at is not null) then
      raise exception 'sent to qoyod' using errcode = '55000';
    end if;
    delete from public.qoyod_sync_jobs j where j.entity_id = new.id and j.kind = 'cash_transfer';
  end if;
  return null;
end;
$$;
revoke all on function private.qoyod_cash_transfer_job() from public;
create trigger cash_transfers_qoyod after insert or update of status on public.cash_transfers
  for each row execute function private.qoyod_cash_transfer_job();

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
      and q.kind <> all (array['sub_refund', 'sub_credit_note', 'owner_movement', 'cash_transfer'])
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

-- «send earlier from a date» covers them (copied from 20270402000001_backcharge_offsets.sql)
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

  -- money moved between the bank and the box (TR-): queued held, like the owner's movements
  perform private.qoyod_enqueue(t.organization_id, 'cash_transfer', 'cash_transfer', t.id, 'tr:' || t.id, t.amount)
  from public.cash_transfers t where t.organization_id = p_org and t.status = 'live' and t.moved_on >= p_from;

  perform private.qoyod_enqueue_petty(p_org, p_from);

  select count(*) into v_after from public.qoyod_sync_jobs where organization_id = p_org;
  return v_after - v_before;
end;
$function$;

-- the audit log (copied from 20270405000001_sub_invoice_file.sql, plus cash_transfers)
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
    -- money moved between the bank and the box (TR-): read with finance.view
    ('cash_transfers', array['finance.view']),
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
    ('subcontractor_orders', array['purchases.view+costs.view']),
    ('subcontractor_backcharges', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_receipts', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_credit_notes', array['purchases.view+costs.view', 'finance.view']),
    -- the file of his tax invoice on a voucher (Saleh, Dec 2026): read like his vouchers
    ('subcontractor_invoice_files', array['purchases.view+costs.view', 'finance.view']),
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
