-- An items quote (cameras…) has no quantities: the app sends JSON null and quote_versions'
-- check (an object) refused every save (owner, Dec 2026: «لا يقبل يوجد خطا»). A JSON null
-- selection / quantities is stored as an empty object.
create or replace function public.save_quote_version(p_user uuid, p_quote uuid, p_payload jsonb)
returns table (id uuid, version int)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  q public.quotes;
  v jsonb := p_payload -> 'version';
  c jsonb := p_payload -> 'costs';
  v_id uuid;
  v_version int;
  v_marketer public.marketers;
  v_percent numeric := 0;
  v_net numeric;
begin
  select * into q from public.quotes x where x.id = p_quote;
  if q.id is null or p_user is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- act as the user for the rest of this transaction: auth.uid() → permissions (incl. delegations),
  -- created_by and the audit log all see who saved the version
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  if not private.has_permission(q.organization_id, 'quotes.manage')
     or (c is not null and jsonb_typeof(c) = 'object' and not private.has_permission(q.organization_id, 'costs.view')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v is null or jsonb_typeof(v) <> 'object' then
    raise exception 'invalid version' using errcode = '22023';
  end if;
  -- the marketer of this offer: his CURRENT percentage priced it (the server read it); a change in
  -- between is refused so the price always covers the frozen commission
  if c is not null and jsonb_typeof(c) = 'object' and coalesce(c ->> 'marketer_id', '') <> '' then
    select * into v_marketer from public.marketers m where m.id = (c ->> 'marketer_id')::uuid and m.organization_id = q.organization_id;
    if v_marketer.id is null then
      raise exception 'marketer_id belongs to another organization' using errcode = '42501';
    end if;
    if not v_marketer.is_active then
      raise exception 'marketer inactive' using errcode = '22023';
    end if;
    if coalesce((c ->> 'commission_percent')::numeric, -1) <> v_marketer.commission_percent then
      raise exception 'commission changed' using errcode = '22023';
    end if;
    v_percent := v_marketer.commission_percent;
  elsif c is not null and jsonb_typeof(c) = 'object' and coalesce((c ->> 'commission_percent')::numeric, 0) <> 0 then
    raise exception 'commission without a marketer' using errcode = '22023';
  end if;
  insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, pricing_method, estimated,
                                     discount, subtotal, vat_percent, vat, total, notes, problems, created_by)
  values (q.organization_id, q.id, 1, coalesce(nullif(v -> 'selection', 'null'::jsonb), '{}'::jsonb),
          coalesce(nullif(v -> 'quantities', 'null'::jsonb), '{}'::jsonb), v -> 'client_view', coalesce(v ->> 'pricing_method', 'unit'),
          coalesce((v ->> 'estimated')::boolean, false), coalesce((v ->> 'discount')::numeric, 0), (v ->> 'subtotal')::numeric,
          coalesce((v ->> 'vat_percent')::numeric, 0), coalesce((v ->> 'vat')::numeric, 0), (v ->> 'total')::numeric, v ->> 'notes',
          coalesce((v ->> 'problems')::int, 0), p_user)
  returning quote_versions.id, quote_versions.version into v_id, v_version;
  if c is not null and jsonb_typeof(c) = 'object' then
    -- commission on the offer's value before VAT, after any discount (never from the browser)
    v_net := coalesce((v ->> 'subtotal')::numeric, 0) - coalesce((v ->> 'discount')::numeric, 0);
    insert into public.quote_version_costs (quote_version_id, organization_id, cost, cost_with_contingency, margin_percent, lines, purchase_list,
                                            marketer_id, commission_percent, commission_amount, created_by)
    values (v_id, q.organization_id, (c ->> 'cost')::numeric, (c ->> 'cost_with_contingency')::numeric, (c ->> 'margin_percent')::numeric,
            c -> 'lines', coalesce(c -> 'purchase_list', '[]'::jsonb), v_marketer.id, v_percent, round(greatest(v_net, 0) * v_percent / 100, 2), p_user);
    update public.quotes x set marketer_id = v_marketer.id, marketer_set = true where x.id = q.id and (x.marketer_id is distinct from v_marketer.id or not x.marketer_set);
  end if;
  return query select v_id, v_version;
end;
$$;
revoke all on function public.save_quote_version(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_quote_version(uuid, uuid, jsonb) to service_role;
