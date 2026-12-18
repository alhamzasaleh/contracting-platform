-- Cash sheet, piece 2 (Abdulaziz, Dec 2026): a staff member's custody is no longer inside the box.
-- * petty_cash_entries.cash_side: where a top-up's cash came from / a return's went to (bank | cash); null for an
--   expense. Entries before this piece were all from the bank (that was their meaning); an older screen sending none
--   still means the bank.
-- * The box is the office's cash only: a top-up / return moves its own side; an expense moves no bank / box.
-- * Nobody's written figure changes: while the box figure is one written before the split
--   (finance_settings.box_has_custody), the custody counted inside it — each holder's positive balance up to its
--   day, worked out from the ledger every time (an entry dated back is counted; Munira) — is kept apart from it;
--   a holder negative that day was never in the count (owed to him). A new box figure clears the flag.
-- * public.cash_custody(org): each holder's balance (finance.view, every project — money of a project the viewer
--   can't see still counts, like cash_movements).
-- * Qoyod: unchanged here. A move between the box and a custody still queues its pct: job (so the petty-cash
--   reconciliation counts exactly as before); the worker posts nothing for it (`skipped:box_side`) — the box and
--   the custodies share the cash account there until the accountant decides.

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

-- the box figure written before the split still holds the custody of its day ---------------------------
alter table public.finance_settings add column box_has_custody boolean not null default false;

create or replace function private.guard_box_custody()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- a new box figure is a fresh count of the office's cash: nothing of custody is inside it any more
  if tg_op = 'UPDATE' and (new.box_balance is distinct from old.box_balance or new.box_balance_on is distinct from old.box_balance_on) then
    new.box_has_custody := false;
  elsif current_user in ('authenticated', 'anon') then
    new.box_has_custody := case when tg_op = 'UPDATE' then old.box_has_custody else false end;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_box_custody() from public;
create trigger finance_settings_box_custody before insert or update on public.finance_settings
  for each row execute function private.guard_box_custody();

update public.finance_settings set box_has_custody = true where box_balance_on is not null;

-- each holder's custody (finance.view; every project, as cash_movements) --------------------------------
create or replace function public.cash_custody(p_org uuid)
returns table (account_id uuid, name text, holder text, balance numeric, at_box numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_box date;
begin
  if not private.has_permission(p_org, 'finance.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select case when f.box_has_custody then f.box_balance_on end into v_box from public.finance_settings f where f.organization_id = p_org;
  return query
    select a.id, a.name,
           -- the person, not the account (Sara): his profile name, else the account's
           coalesce(nullif(btrim(p.full_name), ''), a.name),
           coalesce(sum(case when e.kind = 'topup' then e.amount else -e.amount end), 0)::numeric,
           -- inside the box figure written before the split: his balance up to its day, when positive
           case when v_box is null then null::numeric
                else greatest(coalesce(sum(case when e.entry_date <= v_box then (case when e.kind = 'topup' then e.amount else -e.amount end) end), 0), 0)::numeric end
      from public.petty_cash_accounts a
      left join public.profiles p on p.id = a.holder_id
      left join public.petty_cash_entries e on e.account_id = a.id
     where a.organization_id = p_org
     group by a.id, a.name, p.full_name;
end;
$$;
revoke all on function public.cash_custody(uuid) from public, anon;
grant execute on function public.cash_custody(uuid) to authenticated;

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
