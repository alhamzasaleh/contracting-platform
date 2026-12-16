-- Read only. Before publishing 2c-1 (20270318000001_input_vat_subs.sql): which purchase-VAT
-- quarters are closed, and how many subcontractor vouchers carrying his tax invoice fall in each
-- (by his invoice's date, else the voucher's day). Counts and totals only, no names.
-- Run in a read-only transaction.
select p.period,
       p.closed_at::date as closed_on,
       p.expected,
       p.recovered,
       count(sp.id) as sub_vouchers_with_invoice,
       coalesce(sum(sp.vat), 0) as their_vat
from public.input_vat_periods p
left join public.subcontractor_payments sp
  on sp.organization_id = p.organization_id
 and sp.invoice_number is not null
 and date_trunc('quarter', coalesce(sp.invoice_date, sp.paid_on))::date = p.period
group by p.id, p.period, p.closed_at, p.expected, p.recovered
union all
select null, null, null, null,
       (select count(*) from public.subcontractor_payments where invoice_number is not null),
       (select coalesce(sum(vat), 0) from public.subcontractor_payments where invoice_number is not null)
order by 1 nulls last;
