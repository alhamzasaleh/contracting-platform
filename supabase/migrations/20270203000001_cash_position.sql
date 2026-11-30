-- =============================================================================
-- Bank and box balances that follow the money (owner, Nov 2026). finance_settings keeps the bank
-- balance (cash_balance / cash_balance_on, as before) and now the box's (box_balance /
-- box_balance_on, null until the owner enters it). public.cash_movements(org, since) lists every
-- amount recorded after `since` with its account, so the app computes each balance as typed +
-- in − out after its own day:
--   receipts (client_receipts)        + bank, or + cash when received in cash
--   purchases paid                    − paid_from
--   subcontractor payments            − bank, or − cash when paid in cash
--   success-partner reward vouchers   − bank, or − cash
--   measurement refunds to clients    − bank, or − cash
--   payroll runs paid                 − bank (net of the run)
--   employee advances given           − bank
--   (salaries and advances read «other», with no month, for a viewer without hr.view)
--   a purchase «paid now» still waiting for approval: − its chosen account on its chosen day
--   (approving writes the same day and account into paid_on / paid_from — never counted twice)
--   petty cash: top-up bank → box, return box → bank, expense − box  (as Qoyod books them)
-- finance.view only; a movement of a project the viewer can't see still counts, without its number.
-- Non-destructive: two nullable columns + one function.
-- =============================================================================

alter table public.finance_settings
  add column if not exists box_balance numeric(14, 2),
  add column if not exists box_balance_on date,
  add constraint finance_settings_box_pair check ((box_balance is null) = (box_balance_on is null));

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
  where e.organization_id = p_org and e.entry_date > p_since;
end;
$$;
revoke all on function public.cash_movements(uuid, date) from public, anon;
grant execute on function public.cash_movements(uuid, date) to authenticated, service_role;
