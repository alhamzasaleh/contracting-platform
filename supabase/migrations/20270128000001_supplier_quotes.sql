-- =============================================================================
-- Supplier prices, batch 3 (owner, Nov 2026): supplier price quotes read by AI.
--   * product_prices.valid_until — how long a supplier's quote holds (supplier_quote only)
--   * a supplier_quote price names its supplier; its document lives in the private bucket
--     supplier-docs (<org>/<uuid>.<ext>, costs.view reads, catalogue.manage + costs.view uploads)
--   * supplier_aliases — the supplier's own name for a pack («جوتن فينو 18»), remembered once
--     the owner links it, so the next quote matches by itself (costs.view; catalogue.manage writes)
--   * the monthly old-prices reminder also counts a pack whose newest price is an expired quote
-- Non-destructive.
-- =============================================================================

alter table public.product_prices add column valid_until date;
alter table public.product_prices add constraint product_prices_valid_until_check
  check (valid_until is null or (source_kind = 'supplier_quote' and valid_until >= effective_from));

-- one price per quote file and pack (approving the same quote twice adds nothing)
create unique index product_prices_quote_once on public.product_prices (document_path, pack_id)
  where source_kind = 'supplier_quote' and document_path is not null;

create or replace function private.product_price_quote()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.source_kind = 'supplier_quote' and new.supplier_id is null then
    raise exception 'a supplier quote names its supplier' using errcode = '22023';
  end if;
  if new.document_path is not null
     and (new.source_kind <> 'supplier_quote' or split_part(new.document_path, '/', 1) <> new.organization_id::text
          or new.document_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$') then
    raise exception 'bad document path' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.product_price_quote() from public, anon, authenticated;
create trigger product_prices_wy_quote before insert on public.product_prices
  for each row execute function private.product_price_quote();

-- the current price per pack and supplier, now with its quote's validity and document
create or replace view public.product_current_prices
with (security_invoker = true) as
select distinct on (pp.product_id, pp.pack_id, pp.supplier_id)
  pp.id, pp.product_id, pp.pack_id, pp.supplier_id, pp.organization_id, pp.unit_price, pp.price_net,
  pp.vat_included, pp.vat_percent, pp.effective_from, pp.source_kind, pp.purchase_id, pp.created_at,
  pp.valid_until, pp.document_path
from public.product_prices pp
where pp.effective_from <= (now() at time zone 'Asia/Riyadh')::date
order by pp.product_id, pp.pack_id, pp.supplier_id, pp.effective_from desc, pp.created_at desc;
revoke all on public.product_current_prices from anon;
grant select on public.product_current_prices to authenticated;

-- Private bucket for supplier quotes: <org id>/<file>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('supplier-docs', 'supplier-docs', false, 10485760,
        array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;
create policy supplier_docs_select on storage.objects
  for select to authenticated
  using (bucket_id = 'supplier-docs' and (select private.has_permission(private.storage_object_org(name), 'costs.view')));
create policy supplier_docs_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'supplier-docs'
         and (select private.has_permission(private.storage_object_org(name), 'catalogue.manage'))
         and (select private.has_permission(private.storage_object_org(name), 'costs.view'))
         and not exists (select 1 from public.product_prices pp where pp.document_path = name));
create policy supplier_docs_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'supplier-docs'
              and (select private.has_permission(private.storage_object_org(name), 'catalogue.manage'))
              and (select private.has_permission(private.storage_object_org(name), 'costs.view')));

-- The supplier's own names for our packs ------------------------------------------------------
create table public.supplier_aliases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  alias text not null check (length(btrim(alias)) between 1 and 300),
  alias_key text not null check (length(alias_key) between 1 and 300),
  pack_id uuid not null references public.product_packs (id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (supplier_id, alias_key)
);
create index supplier_aliases_pack on public.supplier_aliases (pack_id);
create trigger supplier_aliases_created_by before insert on public.supplier_aliases for each row execute function private.set_created_by();
create trigger supplier_aliases_updated_at before update on public.supplier_aliases for each row execute function private.set_updated_at();

create or replace function private.check_supplier_alias()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.product_packs k where k.id = new.pack_id and k.organization_id = new.organization_id)
     or not exists (select 1 from public.suppliers s where s.id = new.supplier_id and s.organization_id = new.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.check_supplier_alias() from public, anon, authenticated;
create trigger supplier_aliases_check before insert or update on public.supplier_aliases
  for each row execute function private.check_supplier_alias();

alter table public.supplier_aliases enable row level security;
create policy supplier_aliases_select on public.supplier_aliases for select to authenticated
  using ((select private.has_permission(organization_id, 'costs.view')));
create policy supplier_aliases_insert on public.supplier_aliases for insert to authenticated
  with check ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
create policy supplier_aliases_update on public.supplier_aliases for update to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')))
  with check ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
create policy supplier_aliases_delete on public.supplier_aliases for delete to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
revoke all on public.supplier_aliases from anon;
grant select, insert, update, delete on public.supplier_aliases to authenticated;
grant all on public.supplier_aliases to service_role;
select private.enable_audit('public.supplier_aliases');

-- Alerts: an expired quote raises none (same function, one more early exit)
create or replace function private.price_alerts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_set public.pricing_settings;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_new numeric;
  v_prev numeric;
  v_pref uuid;
  v_ref numeric;
  v_avg numeric;
  v_line text;
  v_number text;
  v_size numeric;
  v_unit text;
  v_supplier text;
  v_single boolean;
  v_used record;
  v_params jsonb;
  v_link text;
  q record;
begin
  -- (batch 3) a supplier quote already past its validity is history too: no alert
  if new.pack_id is null or new.effective_from > v_today or new.valid_until < v_today then
    return null;
  end if;
  -- an older-dated price (an old invoice) is history, not today's price: no alert
  if exists (select 1 from public.product_prices pp
             where pp.pack_id = new.pack_id and pp.supplier_id is not distinct from new.supplier_id and pp.id <> new.id
               and (pp.effective_from, pp.created_at) > (new.effective_from, new.created_at)
               and pp.effective_from <= v_today) then
    return null;
  end if;
  -- a supplier the owner stopped is never used: his prices don't alert
  if new.supplier_id is not null and not exists (select 1 from public.suppliers s where s.id = new.supplier_id and s.is_active) then
    return null;
  end if;
  select * into v_set from public.pricing_settings where organization_id = new.organization_id;
  v_set.price_rise_percent := coalesce(v_set.price_rise_percent, 10);
  v_set.price_drop_percent := coalesce(v_set.price_drop_percent, 5);
  v_new := private.price_cmp(new.organization_id, new.unit_price, new.price_net);

  select coalesce(g.name, p.name) || coalesce(' — ' || b.name, ''), g.number, k.size, coalesce(g.purchase_unit, p.purchase_unit)
    into v_line, v_number, v_size, v_unit
  from public.product_packs k
  join public.products p on p.id = k.product_id
  left join public.equivalence_groups g on g.id = p.equivalence_group_id
  left join public.brands b on b.id = p.brand_id
  where k.id = new.pack_id;
  select count(*) = 1 into v_single from public.product_packs k where k.product_id = new.product_id;
  select s.name into v_supplier from public.suppliers s where s.id = new.supplier_id;
  v_link := case when v_number is not null then '/catalogue/products/' || v_number else '/catalogue/products' end;
  v_params := jsonb_build_object('material', v_line, 'size', v_size, 'unit', v_unit, 'supplier', v_supplier, 'to', round(v_new, 2));

  -- 1. a rise against the same supplier's previous price
  if new.supplier_id is not null then
    select private.price_cmp(new.organization_id, pp.unit_price, pp.price_net) into v_prev
    from public.product_prices pp
    where pp.pack_id = new.pack_id and pp.supplier_id = new.supplier_id and pp.id <> new.id
      and (pp.effective_from, pp.created_at) <= (new.effective_from, new.created_at)
    order by pp.effective_from desc, pp.created_at desc
    limit 1;
    if v_prev > 0 and v_new >= v_prev * (1 + v_set.price_rise_percent / 100) then
      perform private.notify(new.organization_id, 'costs.view', 'price_rise',
        v_params || jsonb_build_object('from', round(v_prev, 2), 'percent', round((v_new - v_prev) / v_prev * 100, 1)),
        v_link, 'price_rise:' || new.id, null, 'catalogue.view');
    end if;
  end if;

  -- 2. clearly cheaper than the preferred supplier (when he is active and priced); without one,
  --    than the usual price = the 12 months' prices of active suppliers
  if new.supplier_id is not null then
    select ps.supplier_id into v_pref from public.pack_preferred_suppliers ps
    join public.suppliers s on s.id = ps.supplier_id and s.is_active
    where ps.pack_id = new.pack_id;
    if v_pref is not null and v_pref <> new.supplier_id then
      select private.price_cmp(new.organization_id, c.unit_price, c.price_net) into v_ref
      from public.product_current_prices c where c.pack_id = new.pack_id and c.supplier_id = v_pref;
    end if;
    if v_ref > 0 then
      if v_new <= v_ref * (1 - v_set.price_drop_percent / 100) then
        perform private.notify(new.organization_id, 'costs.view', 'price_drop',
          v_params || jsonb_build_object('from', round(v_ref, 2), 'percent', round((v_ref - v_new) / v_ref * 100, 1), 'basis', 'preferred'),
          v_link, 'price_drop:' || new.id, null, 'catalogue.view');
      end if;
    elsif v_pref is null then
      select avg(private.price_cmp(new.organization_id, pp.unit_price, pp.price_net)) into v_avg
      from public.product_prices pp
      join public.suppliers s on s.id = pp.supplier_id and s.is_active
      where pp.pack_id = new.pack_id and pp.id <> new.id
        and pp.effective_from > v_today - 365 and pp.effective_from <= v_today;
      if v_avg > 0 and v_new <= v_avg * (1 - v_set.price_drop_percent / 100) then
        perform private.notify(new.organization_id, 'costs.view', 'price_drop',
          v_params || jsonb_build_object('from', round(v_avg, 2), 'percent', round((v_avg - v_new) / v_avg * 100, 1), 'basis', 'usual'),
          v_link, 'price_drop:' || new.id, null, 'catalogue.view');
      end if;
    end if;
  end if;

  -- 3. open quotes priced on a lower price for this very pack — only when the new row IS the price
  --    pricing uses now. "Open" = no contract yet (a contract freezes the quote), versions = the
  --    current one and every offered option. The frozen price of the pack is the version's own:
  --    a packs line's price for that size, a bar line's price per bar of that length, a units line's
  --    price when the product has a single pack.
  select * into v_used from private.pack_used_price(new.pack_id);
  if v_used.price is not null and v_used.supplier_id is not distinct from new.supplier_id and v_used.price = v_new then
    for q in
      select distinct on (qu.id) qu.id, qu.number, fz.price
      from public.quotes qu
      join public.quote_versions v on v.quote_id = qu.id
        and (v.version = qu.current_version
             or exists (select 1 from jsonb_array_elements(coalesce(qu.options, '[]'::jsonb)) e where (e ->> 'version')::int = v.version))
      join public.quote_version_costs c on c.quote_version_id = v.id
      cross join lateral jsonb_array_elements(c.lines) as l (j)
      cross join lateral (
        select case l.j -> 'purchase' ->> 'kind'
          when 'packs' then (select (pk ->> 'price')::numeric from jsonb_array_elements(l.j -> 'purchase' -> 'packs') pk
                             where (pk ->> 'size')::numeric = v_size and (pk ->> 'count')::numeric > 0 limit 1)
          when 'bars' then case when (l.j -> 'purchase' ->> 'stockLength')::numeric = v_size then (l.j ->> 'unitPrice')::numeric end
          when 'units' then case when v_single then (l.j ->> 'unitPrice')::numeric end
        end as price
      ) fz
      where qu.organization_id = new.organization_id
        and qu.status in ('draft', 'pending_approval', 'issued', 'accepted')
        and not exists (select 1 from public.contracts k where k.quote_id = qu.id and k.status <> 'cancelled')
        and l.j ->> 'productId' = new.product_id::text
        and l.j ->> 'group' in ('material', 'hatch')
        and fz.price > 0
      order by qu.id, fz.price
    loop
      if v_new >= q.price * (1 + v_set.price_rise_percent / 100) then
        perform private.notify(new.organization_id, 'costs.view', 'quote_price_rise',
          v_params || jsonb_build_object('number', q.number, 'from', round(q.price, 2), 'percent', round((v_new - q.price) / q.price * 100, 1)),
          '/quotations/' || q.number, 'quote_price_rise:' || q.id || ':' || new.pack_id || ':' || v_today, null, 'quotes.view');
      end if;
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function private.price_alerts() from public, anon, authenticated;

-- Monthly reminder: a pack is "old" when the price pricing uses for it (pack_used_price — the
-- preferred active supplier's, else the cheapest) is older than price_stale_days, or is a
-- supplier quote whose validity has ended. Same rule as packIsStale() / ?stale=1.
create or replace function public.run_price_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  o record;
  v_count int;
  v_sent int := 0;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  for o in select ps.organization_id, ps.price_stale_days from public.pricing_settings ps loop
    select count(distinct p.equivalence_group_id) into v_count
    from public.product_packs k
    join public.products p on p.id = k.product_id
    cross join lateral private.pack_used_price(k.id) u
    join lateral (
      select c.effective_from, c.valid_until from public.product_current_prices c
      where c.pack_id = k.id and c.supplier_id is not distinct from u.supplier_id
      limit 1
    ) cur on true
    where k.organization_id = o.organization_id and p.equivalence_group_id is not null and u.price is not null
      and (cur.effective_from < v_today - o.price_stale_days or cur.valid_until < v_today);
    if v_count > 0 then
      perform private.notify(o.organization_id, 'costs.view', 'price_stale',
        jsonb_build_object('count', v_count, 'days', o.price_stale_days),
        '/catalogue/products?stale=1', 'price_stale:' || to_char(v_today, 'YYYY-MM'), null, 'catalogue.view');
      v_sent := v_sent + 1;
    end if;
  end loop;
  return v_sent;
end;
$$;
revoke all on function public.run_price_reminders() from public, anon, authenticated;
grant execute on function public.run_price_reminders() to service_role;
