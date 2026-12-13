-- Saving a subcontractor's quote into a service's items (owner, Dec 2026): the app plans which
-- lines update a saved item and which are new, then writes them here in ONE transaction, holding
-- a lock on the service so two saves at once (two tabs, a double tap) never add an item twice.
-- `p_seen` = how many items the service had when the app planned; if that changed meanwhile the
-- plan is stale (`items changed`) and the app plans again. Security INVOKER: the user's own RLS
-- on service_items applies (catalogue.manage + costs.view), and every row trigger as usual.
create or replace function public.apply_service_items(p_service uuid, p_seen int, p_ops jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org uuid;
  v_count int;
  v_order int;
  v_op jsonb;
  v_added int := 0;
  v_updated int := 0;
begin
  select s.organization_id into v_org from public.services s where s.id = p_service and s.pricing = 'items';
  if v_org is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 200 then
    raise exception 'invalid' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('service_items:' || p_service::text, 0));
  select count(*), coalesce(max(i.sort_order), 0) into v_count, v_order from public.service_items i where i.service_id = p_service;
  if v_count <> p_seen then
    raise exception 'items changed' using errcode = '40001';
  end if;
  for v_op in select * from jsonb_array_elements(p_ops) loop
    if v_op ? 'id' then
      update public.service_items i
         set cost = (v_op->>'cost')::numeric,
             model = coalesce(i.model, nullif(v_op->>'model', '')),
             brand = coalesce(i.brand, nullif(v_op->>'brand', '')),
             -- the subcontractor adds VAT on this price (his quote said so) — kept when the op doesn't say
             sub_vat = coalesce((v_op->>'sub_vat')::boolean, i.sub_vat)
       where i.id = (v_op->>'id')::uuid and i.service_id = p_service;
      if not found then
        raise exception 'items changed' using errcode = '40001';
      end if;
      v_updated := v_updated + 1;
    else
      v_order := v_order + 1;
      insert into public.service_items (organization_id, service_id, name, model, brand, unit, cost, sub_vat, is_active, sort_order)
      values (v_org, p_service, v_op->>'name', nullif(v_op->>'model', ''), nullif(v_op->>'brand', ''), v_op->>'unit', (v_op->>'cost')::numeric,
              coalesce((v_op->>'sub_vat')::boolean, false), true, v_order);
      v_added := v_added + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'updated', v_updated);
end;
$$;
revoke all on function public.apply_service_items(uuid, int, jsonb) from public, anon;
grant execute on function public.apply_service_items(uuid, int, jsonb) to authenticated;
