-- Cash sheet, piece 2 (Abdulaziz, Dec 2026): a staff member's custody is no longer inside the box.
-- * petty_cash_entries.cash_side: where a top-up's cash came from / a return's went to (bank | cash); null for an
--   expense. Entries before this piece were all from the bank (that was their meaning); an older screen sending none
--   still means the bank.
-- * The box is the office's cash only: a top-up / return moves its own side; an expense moves no bank / box.
-- * Nobody's written figure changes: finance_settings.box_custody = the custody counted inside the last box figure
--   (the signed ledger up to its day); the box opens at box_balance − box_custody until a new box figure is written.
-- * Qoyod: custody stays in the cash account there, so a move between the box and a custody sends nothing; from / to
--   the bank its pct: journal as before.

alter table public.petty_cash_entries add column cash_side text check (cash_side in ('bank', 'cash'));
update public.petty_cash_entries set cash_side = 'bank' where kind in ('topup', 'return') and cash_side is null;
alter table public.petty_cash_entries add constraint petty_cash_entries_side check ((kind = 'expense') = (cash_side is null));

create or replace function private.petty_cash_side_default()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.kind in ('topup', 'return') and new.cash_side is null then
    new.cash_side := 'bank';
  end if;
  return new;
end;
$$;
revoke all on function private.petty_cash_side_default() from public;
create trigger petty_cash_entries_a_side before insert on public.petty_cash_entries
  for each row execute function private.petty_cash_side_default();

-- the custody inside the last written box figure ------------------------------------------------------
alter table public.finance_settings add column box_custody numeric(14, 2);

create or replace function private.guard_box_custody()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- a new box figure is a fresh count of the office's cash: nothing of custody is inside it any more
  if tg_op = 'UPDATE' and (new.box_balance is distinct from old.box_balance or new.box_balance_on is distinct from old.box_balance_on) then
    new.box_custody := null;
  elsif current_user in ('authenticated', 'anon') then
    new.box_custody := case when tg_op = 'UPDATE' then old.box_custody end;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_box_custody() from public;
create trigger finance_settings_box_custody before insert or update on public.finance_settings
  for each row execute function private.guard_box_custody();

create or replace function private.custody_split_backfill()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.finance_settings f
     set box_custody = (
       select coalesce(sum(case when e.kind = 'topup' then e.amount else -e.amount end), 0)
         from public.petty_cash_entries e
        where e.organization_id = f.organization_id and e.entry_date <= f.box_balance_on)
   where f.box_balance_on is not null;
$$;
revoke all on function private.custody_split_backfill() from public;
select private.custody_split_backfill();

-- every amount recorded after a day, with its account ----------------------------------------------------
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
  -- staff custody is apart from the box (cash sheet piece 2): a top-up leaves the account it came from, a return
  -- enters the one it went to (`cash_side`); an expense leaves the holder's custody only (no bank / box move)
  select e.entry_date, e.cash_side,
         case when e.kind = 'topup' then -e.amount else e.amount end,
         'petty_' || e.kind, null::text
  from public.petty_cash_entries e
  where e.organization_id = p_org and e.entry_date > p_since and e.kind in ('topup', 'return')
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

-- Qoyod: a move between the box and a custody stays inside the cash account there ------------------------
create or replace function private.qoyod_on_petty_cash()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'expense' then
    perform private.qoyod_enqueue(new.organization_id, 'bill', 'petty_cash', new.id, 'pc:' || new.id);
    perform private.qoyod_enqueue(new.organization_id, 'bill_payment', 'petty_cash', new.id, 'pcp:' || new.id, new.amount);
  elsif new.cash_side = 'bank' then
    perform private.qoyod_enqueue(new.organization_id, 'transfer', 'petty_cash', new.id, 'pct:' || new.id, new.amount);
  end if;
  return null;
end;
$$;
revoke all on function private.qoyod_on_petty_cash() from public;

create or replace function private.qoyod_enqueue_petty(p_org uuid, p_from date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.qoyod_enqueue(e.organization_id, 'bill', 'petty_cash', e.id, 'pc:' || e.id)
  from public.petty_cash_entries e where e.organization_id = p_org and e.kind = 'expense' and (p_from is null or e.entry_date >= p_from);
  perform private.qoyod_enqueue(e.organization_id, 'bill_payment', 'petty_cash', e.id, 'pcp:' || e.id, e.amount)
  from public.petty_cash_entries e where e.organization_id = p_org and e.kind = 'expense' and (p_from is null or e.entry_date >= p_from);
  perform private.qoyod_enqueue(e.organization_id, 'transfer', 'petty_cash', e.id, 'pct:' || e.id, e.amount)
  from public.petty_cash_entries e where e.organization_id = p_org and e.kind in ('topup', 'return') and e.cash_side = 'bank' and (p_from is null or e.entry_date >= p_from);
end;
$$;
revoke all on function private.qoyod_enqueue_petty(uuid, date) from public;
