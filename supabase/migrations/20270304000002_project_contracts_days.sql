-- The project list / schedule of a field supervisor need the days accepted additional works add to the
-- delivery date (he can't read addenda): project_contracts returns them (owner, Dec 2026).
drop function public.project_contracts(uuid, text);

create or replace function public.project_contracts(p_org uuid, p_number text default null)
returns table (id uuid, number text, status text, client_id uuid, client_number text, client_name text, client_phone text,
               client_city text, client_district text, client_location_url text, service text, project_type text,
               start_date date, duration_days integer, warranty_months integer, accepted_at timestamptz, created_at timestamptz,
               title text, site_city text, site_district text, extra_days integer)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.number, c.status, c.client_id,
         case when private.has_permission(p_org, 'clients.view') then cl.number end,
         cl.name, cl.phone, cl.city, cl.district, cl.location_url,
         c.service, c.project_type, c.start_date, c.duration_days, c.warranty_months, c.accepted_at, c.created_at,
         c.title, c.site_city, c.site_district,
         coalesce((select sum(a.extra_days) from public.addenda a where a.contract_id = c.id and a.status = 'accepted'), 0)::integer
  from public.contracts c
  join public.clients cl on cl.id = c.client_id
  where c.organization_id = p_org
    and (p_number is null or c.number = p_number)
    and private.sees_contract(p_org, c.id, c.status)
  order by c.start_date desc nulls last, c.created_at desc;
$$;
revoke all on function public.project_contracts(uuid, text) from public, anon;
grant execute on function public.project_contracts(uuid, text) to authenticated, service_role;
