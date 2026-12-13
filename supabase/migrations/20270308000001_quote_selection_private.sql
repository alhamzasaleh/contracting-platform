-- A quote version's inputs are read only with costs.view (owner, Dec 2026).
--
-- quote_versions.selection holds the pricing inputs: the target margin, the risk reserve and, on an
-- items quote, every line's cost. The table's policy needs quotes.view only, so a member who sees
-- quotes but not costs (the viewer role, or a supervisor with costs hidden) could read them through
-- the API. Signed-in users now read every column but `selection`; the selection comes from
--   public.quote_selections(quote, versions[])     quotes.view + costs.view (the pricing editors,
--                                                  multi-option quotes)
--   public.quote_version_facts(quote, versions[])  quotes.view: the project type and the labour
--                                                  choice (team / external rate ids) the contract
--                                                  editor and the schedule need — no margin, no cost
-- Nothing is deleted or changed in the data.

revoke select on public.quote_versions from authenticated;
grant select (id, organization_id, quote_id, version, quantities, client_view, pricing_method, estimated,
  discount, subtotal, vat_percent, vat, total, notes, created_at, created_by, problems)
  on public.quote_versions to authenticated;

create or replace function public.quote_selections(p_quote uuid, p_versions int[])
returns table (version int, selection jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select q.organization_id into v_org from public.quotes q where q.id = p_quote;
  if v_org is null
     or not private.has_permission(v_org, 'quotes.view')
     or not private.has_permission(v_org, 'costs.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select v.version, v.selection
    from public.quote_versions v
    where v.quote_id = p_quote and v.version = any (p_versions)
    order by v.version;
end;
$$;

create or replace function public.quote_version_facts(p_quote uuid, p_versions int[])
returns table (version int, project_type text, labour jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select q.organization_id into v_org from public.quotes q where q.id = p_quote;
  if v_org is null or not private.has_permission(v_org, 'quotes.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select v.version,
      coalesce(v.selection -> 'options' ->> 'projectType', 'full'),
      case when jsonb_typeof(v.selection -> 'labour') = 'object' then jsonb_build_object(
        'source', v.selection -> 'labour' ->> 'source',
        'teamId', v.selection -> 'labour' ->> 'teamId',
        'externalId', v.selection -> 'labour' ->> 'externalId') end
    from public.quote_versions v
    where v.quote_id = p_quote and v.version = any (p_versions)
    order by v.version;
end;
$$;

revoke all on function public.quote_selections(uuid, int[]) from public, anon;
revoke all on function public.quote_version_facts(uuid, int[]) from public, anon;
grant execute on function public.quote_selections(uuid, int[]) to authenticated, service_role;
grant execute on function public.quote_version_facts(uuid, int[]) to authenticated, service_role;
