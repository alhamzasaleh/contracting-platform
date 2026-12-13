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

-- create_contract runs as the user (security invoker): it takes the project type from
-- quote_version_facts instead of reading the selection.
create or replace function public.create_contract(p_quote uuid, p_start date, p_duration int, p_warranty int, p_notes text, p_payments jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  q public.quotes;
  v_version int;
  v_options jsonb;
  v_total numeric;
  v_type text;
  v_terms jsonb;
  v_id uuid;
  v_number text;
begin
  -- locked against the client answering at the same moment (portal_open_quote locks it too)
  select * into q from public.quotes where id = p_quote for share;
  if q.id is null or q.status <> 'issued' then
    raise exception 'quote not issued' using errcode = '22023';
  end if;
  if q.client_decision = 'accepted' then
    -- the client accepted this version (his chosen option) on his page: the contract is that offer only
    v_version := q.client_version;
    v_options := null;
  else
    -- with options the client picks later; until then the contract shows the first one offered
    v_version := case
      when q.options is not null and jsonb_array_length(q.options) > 0 then
        case when exists (select 1 from jsonb_array_elements(q.options) e where (e ->> 'version')::int = q.current_version)
             then q.current_version else (q.options -> 0 ->> 'version')::int end
      else q.current_version end;
    v_options := q.options;
  end if;
  select v.total into v_total from public.quote_versions v where v.quote_id = q.id and v.version = v_version;
  -- the project type only: the rest of the pricing inputs needs costs.view
  select f.project_type into v_type from public.quote_version_facts(q.id, array[v_version]) f;
  if v_total is null then
    raise exception 'quote version not found' using errcode = 'P0002';
  end if;
  select t.terms into v_terms from public.contract_templates t where t.organization_id = q.organization_id;
  insert into public.contracts (organization_id, quote_id, quote_version, options, client_id, service, project_type,
                                start_date, duration_days, warranty_months, total, notes, terms)
  values (q.organization_id, q.id, v_version, v_options, q.client_id, q.service,
          coalesce(v_type, 'full'),
          p_start, p_duration, p_warranty, v_total, nullif(trim(p_notes), ''), coalesce(v_terms, '{}'::jsonb))
  returning id, number into v_id, v_number;
  perform public.save_contract_schedule(v_id, p_start, p_duration, p_warranty, p_notes, p_payments);
  return jsonb_build_object('id', v_id, 'number', v_number);
end;
$$;
revoke all on function public.create_contract(uuid, date, int, int, text, jsonb) from public, anon;
grant execute on function public.create_contract(uuid, date, int, int, text, jsonb) to authenticated;

-- The same figures by other roads: a quote's approvals carry the achieved margin (details.margin /
-- minMargin), and the audit log keeps every quote version and its costs whole. Both now need
-- costs.view as well (or, for approvals, the right to decide them).
create policy approvals_quote_costs on public.approvals as restrictive for select to authenticated
  using (entity <> 'quote'
         or (select private.has_permission(organization_id, 'costs.view'))
         or (select private.has_permission(organization_id, 'approvals.decide')));

create policy audit_log_quote_costs on public.audit_log as restrictive for select to authenticated
  using (table_name not in ('quote_versions', 'quote_version_costs')
         or (select private.has_permission(organization_id, 'costs.view')));

-- Review (منيرة): the audit log keeps whole rows, so every table read only with costs.view keeps its
-- audit rows to costs.view too, and so does a quote's approval (its achieved margin) unless the reader
-- decides approvals. Replaces the narrower policy above.
drop policy audit_log_quote_costs on public.audit_log;
create policy audit_log_costs on public.audit_log as restrictive for select to authenticated
  using ((select private.has_permission(organization_id, 'costs.view'))
         or (table_name <> 'approvals' and table_name not in (
               'quote_versions', 'quote_version_costs', 'pricing_templates', 'pricing_settings', 'service_items',
               'labour_rates', 'consumption_rates', 'extra_cost_items', 'material_prices', 'product_prices',
               'pack_preferred_suppliers', 'supplier_aliases', 'addendum_costs', 'subcontractor_agreements',
               'subcontractor_work',
               -- columns signed-in users can't select (repair cost, stock value): the audit row holds them
               'maintenance_requests', 'inventory_movements'))
         or (table_name = 'approvals'
             and coalesce(after ->> 'entity', before ->> 'entity') is distinct from 'quote'
             or table_name = 'approvals' and (select private.has_permission(organization_id, 'approvals.decide'))));

-- A service's pricing template holds the target margin and risk reserve: the table needs costs.view;
-- the service page (catalogue.view) reads the choices without them.
create policy pricing_templates_costs on public.pricing_templates as restrictive for select to authenticated
  using ((select private.has_permission(organization_id, 'costs.view')));

create or replace function public.pricing_template_choices(p_org uuid)
returns table (service text, data jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_permission(p_org, 'catalogue.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select t.service::text, t.data - 'marginPercent' - 'contingencyPercent'
    from public.pricing_templates t
    where t.organization_id = p_org;
end;
$$;
revoke all on function public.pricing_template_choices(uuid) from public, anon;
grant execute on function public.pricing_template_choices(uuid) to authenticated, service_role;

-- Only a member with costs.view writes a template (it carries the margin); the app checks it too.
create policy pricing_templates_costs_insert on public.pricing_templates as restrictive for insert to authenticated
  with check ((select private.has_permission(organization_id, 'costs.view')));
create policy pricing_templates_costs_update on public.pricing_templates as restrictive for update to authenticated
  using ((select private.has_permission(organization_id, 'costs.view')))
  with check ((select private.has_permission(organization_id, 'costs.view')));
