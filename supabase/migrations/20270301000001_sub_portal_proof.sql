-- The subcontractor sees the bank's transfer proof of a payment to him on his own page (owner, Dec 2026).
-- His page lists 'proof' (true / false) per payment; the file itself is read only through
-- subcontractor_portal_proof (service role, the page's token checks), which the server signs for 10 minutes.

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
    'subcontractor', jsonb_build_object('number', s.number, 'name', s.name),
    'expires_at', l.expires_at,
    'agreements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'contract', c.number, 'client', cl.name, 'title', c.title, 'city', coalesce(c.site_city, cl.city), 'district', coalesce(c.site_district, cl.district),
        'scope', g.scope, 'basis', g.basis, 'rate', g.rate, 'quantity_m2', g.quantity_m2, 'schedule', g.schedule, 'status', g.status, 'created_at', g.created_at,
        'work', coalesce((select jsonb_agg(jsonb_build_object('work_date', w.work_date, 'quantity_m2', w.quantity_m2, 'percent', w.percent, 'amount', w.amount, 'note', w.note) order by w.work_date, w.created_at)
                          from public.subcontractor_work w where w.agreement_id = g.id), '[]'::jsonb),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'proof', p.proof_path is not null) order by p.paid_on, p.created_at)
                              from public.subcontractor_payments p where p.agreement_id = g.id), '[]'::jsonb))
        order by g.created_at desc)
      from public.subcontractor_agreements g
      join public.contracts c on c.id = g.contract_id
      join public.clients cl on cl.id = c.client_id
      where g.subcontractor_id = s.id), '[]'::jsonb));
end;
$$;
revoke all on function public.subcontractor_portal_view(text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_view(text, text) to service_role;

create or replace function public.subcontractor_portal_proof(p_number text, p_token text, p_voucher text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  v_path text;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null or p_voucher is null or char_length(p_voucher) > 30 then
    return null;
  end if;
  select x.proof_path into v_path
  from public.subcontractor_payments x join public.subcontractor_agreements a on a.id = x.agreement_id
  where x.number = p_voucher and x.organization_id = l.organization_id and a.subcontractor_id = l.subcontractor_id;
  return v_path;
end;
$$;
revoke all on function public.subcontractor_portal_proof(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_proof(text, text, text) to service_role;
