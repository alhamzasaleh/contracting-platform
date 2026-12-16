-- Piece 4c (Abdulaziz's sheet, Dec 2026; display only, no money): the subcontractor's warranty on his
-- work follows the project's — back to back: the contract's months, starting at the final handover,
-- ending on the client's own end (`private.warranty_end`, the client page's dates). A contract without
-- a warranty (0 months) or cancelled says nothing. Nothing is held back from him (Saleh).
--   * his page: one `warranty` key per agreement {months, handover_on, ends_on} — nothing else added;
--   * staff (his card, the subcontractors pages' guard purchases.view + costs.view):
--     `public.sub_agreement_warranties(org)`.
-- Non-destructive: functions only.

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
    -- his VAT registration (the day it took effect; estimated = our guess until his certificate)
    'subcontractor', jsonb_build_object('number', s.number, 'name', s.name, 'vat_number', s.vat_number, 'vat_since', s.vat_since, 'vat_since_estimated', s.vat_since_estimated),
    'vat_rate', coalesce((select ps.vat_percent from public.pricing_settings ps where ps.organization_id = o.id), 15),
    -- what his tax invoice to us must name (our own public details)
    'buyer', jsonb_build_object('name', o.name, 'legal_name', o.legal_name, 'vat_number', o.vat_number, 'cr_number', o.cr_number, 'address', o.address, 'city', o.city),
    'expires_at', l.expires_at,
    'agreements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'contract', c.number, 'client', cl.name, 'title', c.title, 'city', coalesce(c.site_city, cl.city), 'district', coalesce(c.site_district, cl.district),
        'scope', g.scope, 'basis', g.basis, 'rate', g.rate, 'quantity_m2', g.quantity_m2, 'schedule', g.schedule, 'status', g.status, 'created_at', g.created_at,
        'price_includes_vat', g.price_includes_vat, 'vat_review', g.vat_review,
        -- his warranty follows the project's (piece 4c): the contract's months, from the final handover
        -- to the client's own end; none on a contract without a warranty or cancelled
        'warranty', case when c.warranty_months > 0 and c.status <> 'cancelled' then jsonb_build_object(
          'months', c.warranty_months,
          'handover_on', (private.handover_at(c.id) at time zone 'Asia/Riyadh')::date,
          'ends_on', private.warranty_end(c.id)) end,
        'work', coalesce((select jsonb_agg(jsonb_build_object('work_date', w.work_date, 'quantity_m2', w.quantity_m2, 'percent', w.percent, 'amount', w.amount, 'net', coalesce(w.net, w.amount), 'vat', coalesce(w.vat, 0)) order by w.work_date, w.created_at)
                          from public.subcontractor_work w where w.agreement_id = g.id), '[]'::jsonb),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'proof', p.proof_path is not null,
                                                 'vat', p.vat, 'taxable', p.taxable, 'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date,
                                                 'estimated', p.vat > 0 and p.invoice_number is null) order by p.paid_on, p.created_at)
                              from public.subcontractor_payments p where p.agreement_id = g.id), '[]'::jsonb),
        'dues', coalesce((select jsonb_agg(jsonb_build_object('seq', d.seq, 'percent', d.percent, 'amount', d.amount, 'event', d.event, 'stage', d.stage, 'due_at', d.due_at) order by d.seq)
                          from public.subcontractor_dues d where d.agreement_id = g.id), '[]'::jsonb))
        order by g.created_at desc)
      from public.subcontractor_agreements g
      join public.contracts c on c.id = g.contract_id
      join public.clients cl on cl.id = c.client_id
      where g.subcontractor_id = s.id), '[]'::jsonb));
end;
$$;

-- staff: each agreement's warranty, within the projects the viewer sees
create or replace function public.sub_agreement_warranties(p_org uuid)
returns table (agreement_id uuid, months int, handover_on date, ends_on date)
language sql
stable
security definer
set search_path = ''
as $$
  select g.id, c.warranty_months, (private.handover_at(c.id) at time zone 'Asia/Riyadh')::date, private.warranty_end(c.id)
  from public.subcontractor_agreements g
  join public.contracts c on c.id = g.contract_id
  where g.organization_id = p_org and c.warranty_months > 0 and c.status <> 'cancelled'
    and private.has_permission(p_org, 'purchases.view') and private.has_permission(p_org, 'costs.view')
    and private.can_access_contract(p_org, c.id);
$$;
revoke all on function public.sub_agreement_warranties(uuid) from public, anon;
grant execute on function public.sub_agreement_warranties(uuid) to authenticated;
