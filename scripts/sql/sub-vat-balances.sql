-- Read only. Each VAT-registered subcontractor's balance per agreement, as it is now
-- and as it becomes once piece 2 (20270317000001_sub_vat_basis.sql) applies:
-- every existing work line keeps its amount as its base, then
--   * stages agreements and ACTIVE lump sums (not stages) are taken as VAT-inclusive
--     (amount unchanged; active lump sums are marked «to confirm»),
--   * every other agreement (per m², closed lump sums) is before VAT: amount = base + VAT,
-- for lines on or after his estimated registration day (his first day with us), i.e. all of them.
-- Payments are unchanged. Run in a read-only transaction.
with rate as (
  select o.id as organization_id, coalesce(ps.vat_percent, 15) as r
  from public.organizations o left join public.pricing_settings ps on ps.organization_id = o.id
),
subs as (
  select s.id, s.organization_id, s.number, s.name
  from public.subcontractors s where s.vat_number is not null
),
ag as (
  select a.id, a.subcontractor_id, a.contract_id, a.basis, a.schedule, a.status,
         (a.schedule = 'stages' or (a.status = 'active' and a.basis = 'lump')) as inclusive,
         (a.status = 'active' and a.basis = 'lump' and a.schedule <> 'stages') as to_confirm,
         rate.r
  from public.subcontractor_agreements a
  join subs on subs.id = a.subcontractor_id
  join rate on rate.organization_id = a.organization_id
),
work as (
  select ag.id,
         coalesce(sum(w.amount), 0) as before_amount,
         coalesce(sum(case when ag.inclusive or ag.r <= 0 then w.amount
                           else w.amount + round(w.amount * ag.r / 100, 2) end), 0) as after_amount
  from ag left join public.subcontractor_work w on w.agreement_id = ag.id
  group by ag.id
),
paid as (
  select ag.id, coalesce(sum(p.amount), 0) as paid
  from ag left join public.subcontractor_payments p on p.agreement_id = ag.id
  group by ag.id
)
select subs.number as sub_number, subs.name as sub_name,
       c.number as contract, ag.basis, ag.schedule, ag.status,
       case when ag.inclusive then 'inclusive' else 'before_vat' end as after_basis,
       ag.to_confirm,
       work.before_amount as executed_before, work.after_amount as executed_after,
       paid.paid,
       work.before_amount - paid.paid as balance_before,
       work.after_amount - paid.paid as balance_after,
       work.after_amount - work.before_amount as change
from ag
join subs on subs.id = ag.subcontractor_id
join work on work.id = ag.id
join paid on paid.id = ag.id
left join public.contracts c on c.id = ag.contract_id
order by subs.number, c.number nulls last;
