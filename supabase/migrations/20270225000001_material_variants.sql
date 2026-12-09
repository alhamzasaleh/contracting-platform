-- =============================================================================
-- One material, its options underneath (owner, Dec 2026: «the omega is one material — 0.4 / 0.5 / 0.6
-- are its thicknesses, not three materials»).
--
-- The steel gauge, the stud / track width and the board thickness move from the material
-- (equivalence_groups) to the row under it (products = brand × option): «أوميغا» → Knauf 0.5 mm →
-- its packs → its suppliers' prices. The board TYPE (normal / moisture / fire) stays the material's:
-- pricing uses each type in its own place (wet rooms, kitchens).
--
-- Materials that differ only by those specs are merged into one (their rows keep their ids, packs,
-- prices, stock links; the merged materials' MT numbers are kept in former_numbers so old links
-- still open). Approved by the owner («ادمجها تلقائياً»). The materials' own spec columns are emptied
-- and no longer used.
-- =============================================================================

-- 1. The option's specs on the row -----------------------------------------------------------
alter table public.products
  add column if not exists gauge_mm numeric(5, 2) check (gauge_mm > 0 and gauge_mm <= 10),
  add column if not exists width_mm numeric(6, 1) check (width_mm >= 10 and width_mm <= 300),
  add column if not exists thickness_mm numeric(6, 2) check (thickness_mm > 0 and thickness_mm <= 100);

alter table public.equivalence_groups
  add column if not exists former_numbers text[] not null default '{}'::text[];

-- 2. Merge materials that differ only by those specs ------------------------------------------
-- The material's name without its spec text: « — عرض 75 مم», « — حديد 0.6 مم», « — سماكة 15 مم»
-- (what the supplier-quote import appended) and, for boards, its own thickness «12.5 مم».
create or replace function private.material_base_name(p_name text, p_board boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(
    regexp_replace(
      p_name,
      '\s*[—-]\s*(عرض|حديد|سماكة|width|gauge|thickness)\s*[0-9]+(\.[0-9]+)?\s*(مم|mm)', '', 'gi'),
    case when p_board then '\s*[0-9]+(\.[0-9]+)?\s*(مم|mm)' else '^$a' end, -- '^$a' matches nothing
    '', 'gi'));
$$;

-- 3. Merge materials that differ only by those specs (a function so tests can run it on their data) --
create or replace function private.merge_material_options(p_org uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  r record;
  v_merged integer;
begin
-- copy each material's specs onto its rows (a row's own value wins) ---------------------------
update public.products p
set gauge_mm = coalesce(p.gauge_mm, g.gauge_mm),
    width_mm = coalesce(p.width_mm, g.width_mm),
    thickness_mm = coalesce(p.thickness_mm, g.thickness_mm)
from public.equivalence_groups g
where g.id = p.equivalence_group_id and (p_org is null or g.organization_id = p_org)
  and (g.gauge_mm is not null or g.width_mm is not null or g.thickness_mm is not null);

-- a board row without a thickness takes it from its own name («لوح … 12.5مم»), as the seed's do
update public.products p
set thickness_mm = (regexp_match(p.name, '([0-9]+(?:\.[0-9]+)?)\s*(?:مم|mm)'))[1]::numeric
where p.category = 'gypsum_board' and p.thickness_mm is null and (p_org is null or p.organization_id = p_org)
  and p.name ~ '[0-9]+(\.[0-9]+)?\s*(مم|mm)'
  and (regexp_match(p.name, '([0-9]+(?:\.[0-9]+)?)\s*(?:مم|mm)'))[1]::numeric between 6 and 30;

drop table if exists pg_temp.merge_plan;
  create temporary table merge_plan on commit drop as
with g as (
  select g.*,
    private.material_base_name(g.name, g.category = 'gypsum_board') as base
  from public.equivalence_groups g
  where (p_org is null or g.organization_id = p_org) and g.category in ('gypsum_board', 'c_channel', 'omega', 'stud', 'track', 'angle', 'trough_angle', 'shadow_profile', 'vertical_hanger')
),
k as (
  select g.*,
    first_value(g.id) over w as keep_id,
    count(*) over w as n
  from g
  window w as (
    partition by g.organization_id, g.role, g.category, g.purchase_unit, g.base,
      g.length_m, g.area_m2, g.contents_per_pack, g.coverage_per_unit, g.board_type, g.sheet_size
    order by (g.name = g.base) desc, (g.gauge_mm is null and g.width_mm is null and g.thickness_mm is null) desc, g.created_at, g.id
  )
)
select id, keep_id, base, number, n, category, organization_id, role,
  -- a board material's own thickness (else its rows' single one): saved choices keep it
  case when category = 'gypsum_board' then coalesce(thickness_mm, (
    select case when count(distinct p.thickness_mm) = 1 then max(p.thickness_mm) end
    from public.products p where p.equivalence_group_id = k.id and p.thickness_mm is not null
  )) end as thickness,
  -- one kept material per name: two kept ones that end with the same name keep theirs
  row_number() over (partition by organization_id, role, base order by (id = keep_id) desc, (name = base) desc, created_at, id) as name_rank
from k where n > 1 or base <> name;

-- two rows of one brand and option under the kept material: the later is hidden, never deleted
-- (before the move, so the unique index never sees two)
update public.products p
set is_active = false
from (
  select p2.id,
    row_number() over (
      partition by coalesce(m.keep_id, p2.equivalence_group_id), p2.brand_id, p2.gauge_mm, p2.width_mm, p2.thickness_mm
      order by (m.keep_id is null or p2.equivalence_group_id = m.keep_id) desc, p2.created_at, p2.id
    ) as rn
  from public.products p2
  left join pg_temp.merge_plan m on m.id = p2.equivalence_group_id
  where p2.is_active and p2.brand_id is not null
    and (m.id is not null or p2.equivalence_group_id in (select keep_id from pg_temp.merge_plan))
) d
where p.id = d.id and d.rn > 1;

-- rows of a merged material move under the one kept
update public.products p
set equivalence_group_id = m.keep_id
from pg_temp.merge_plan m
where p.equivalence_group_id = m.id and m.id <> m.keep_id;

-- legacy system components and saved choices (templates, quote versions) point at the kept one
update public.system_components c
set equivalence_group_id = m.keep_id
from pg_temp.merge_plan m
where c.equivalence_group_id = m.id and m.id <> m.keep_id;

  -- a step that chose a board material of one thickness keeps that thickness as its choice
  -- (the material now holds several; without it pricing would ask again or take the thinnest)
  for r in select id, thickness from pg_temp.merge_plan where thickness is not null loop
    update public.pricing_templates t
    set data = jsonb_set(t.data, '{steps}', (
      select jsonb_object_agg(e.key, case
        when jsonb_typeof(e.value) = 'object' and e.value->>'lineId' = r.id::text and not (e.value ? 'thicknessMm')
          then e.value || jsonb_build_object('thicknessMm', r.thickness)
        else e.value end)
      from jsonb_each(t.data->'steps') e))
    where jsonb_typeof(t.data->'steps') = 'object' and t.data->'steps' <> '{}'::jsonb and t.data::text like '%' || r.id::text || '%';
    update public.quote_versions v
    set selection = jsonb_set(v.selection, '{steps}', (
      select jsonb_object_agg(e.key, case
        when jsonb_typeof(e.value) = 'object' and e.value->>'lineId' = r.id::text and not (e.value ? 'thicknessMm')
          then e.value || jsonb_build_object('thicknessMm', r.thickness)
        else e.value end)
      from jsonb_each(v.selection->'steps') e))
    where jsonb_typeof(v.selection->'steps') = 'object' and v.selection->'steps' <> '{}'::jsonb and v.selection::text like '%' || r.id::text || '%';
  end loop;

  for r in select id, keep_id from pg_temp.merge_plan where id <> keep_id loop
    update public.pricing_templates t
    set data = replace(t.data::text, r.id::text, r.keep_id::text)::jsonb
    where t.data::text like '%' || r.id::text || '%';
    update public.quote_versions v
    set selection = replace(v.selection::text, r.id::text, r.keep_id::text)::jsonb
    where v.selection::text like '%' || r.id::text || '%';
  end loop;

-- the kept one remembers the merged numbers
update public.equivalence_groups k
set former_numbers = k.former_numbers || x.numbers
from (
  select keep_id, array_agg(number order by number) filter (where number is not null) as numbers
  from pg_temp.merge_plan where id <> keep_id group by keep_id
) x
where k.id = x.keep_id and x.numbers is not null;

delete from public.equivalence_groups g
using pg_temp.merge_plan m
where g.id = m.id and m.id <> m.keep_id;

-- the kept material takes the name without the spec text (unless another material already has it)
update public.equivalence_groups g
set name = m.base
from pg_temp.merge_plan m
where g.id = m.keep_id and m.id = m.keep_id and m.name_rank = 1 and m.base <> g.name and char_length(m.base) >= 2
  and not exists (
    select 1 from public.equivalence_groups o
    where o.organization_id = g.organization_id and o.role is not distinct from g.role and o.name = m.base and o.id <> g.id
  );
update public.products p
set name = g.name
from public.equivalence_groups g, pg_temp.merge_plan m
where p.equivalence_group_id = g.id and g.id = m.keep_id and p.name <> g.name;

  -- the materials' own spec columns are no longer used
  update public.equivalence_groups
  set gauge_mm = null, width_mm = null, thickness_mm = null
  where (p_org is null or organization_id = p_org)
    and (gauge_mm is not null or width_mm is not null or thickness_mm is not null);

-- one active row per brand AND option (two copies would let pricing take either one's price). A merge could have put two identical
-- options of one brand together: the later one is hidden, never deleted.
update public.products p
set is_active = false
where (p_org is null or p.organization_id = p_org) and p.is_active and p.brand_id is not null and p.equivalence_group_id is not null
  and exists (
    select 1 from public.products o
    where o.is_active and o.equivalence_group_id = p.equivalence_group_id and o.brand_id = p.brand_id
      and o.gauge_mm is not distinct from p.gauge_mm and o.width_mm is not distinct from p.width_mm
      and o.thickness_mm is not distinct from p.thickness_mm
      and (o.created_at, o.id) < (p.created_at, p.id)
  );

  select count(*) into v_merged from pg_temp.merge_plan where id <> keep_id;
  return v_merged;
end;
$fn$;
revoke all on function private.merge_material_options(uuid) from public;

-- The line specs leave the material; the triggers below keep them off it from now on.
comment on column public.equivalence_groups.gauge_mm is 'unused since 20270225 — on products (the option)';
comment on column public.equivalence_groups.width_mm is 'unused since 20270225 — on products (the option)';
comment on column public.equivalence_groups.thickness_mm is 'unused since 20270225 — on products (the option)';

-- line inserts set only the board type now
create or replace function private.line_spec_defaults()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.board_type is null and new.role in ('board_normal', 'board_moisture', 'board_fire') then
    new.board_type := case new.role when 'board_normal' then 'normal' when 'board_moisture' then 'moisture' else 'fire' end;
  end if;
  new.gauge_mm := null;
  new.width_mm := null;
  new.thickness_mm := null;
  return new;
end;
$$;
drop trigger if exists equivalence_groups_spec_defaults on public.equivalence_groups;
create trigger equivalence_groups_spec_defaults before insert or update on public.equivalence_groups
  for each row execute function private.line_spec_defaults();

-- 5. An option's specs only where they mean something; a board row's thickness from its name ------
create or replace function private.product_spec_defaults()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_bar boolean := new.category in ('c_channel', 'omega', 'stud', 'track', 'hanger_rod', 'vertical_hanger', 'angle', 'trough_angle', 'shadow_profile');
begin
  if not v_bar then new.gauge_mm := null; end if;
  if new.category not in ('stud', 'track') then new.width_mm := null; end if;
  if new.category <> 'gypsum_board' then
    new.thickness_mm := null;
  elsif tg_op = 'INSERT' and new.thickness_mm is null and new.name ~ '[0-9]+(\.[0-9]+)?\s*(مم|mm)' then
    new.thickness_mm := (regexp_match(new.name, '([0-9]+(?:\.[0-9]+)?)\s*(?:مم|mm)'))[1]::numeric;
    if new.thickness_mm not between 6 and 30 then new.thickness_mm := null; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists products_spec_defaults on public.products;
create trigger products_spec_defaults before insert or update of category, gauge_mm, width_mm, thickness_mm on public.products
  for each row execute function private.product_spec_defaults();


-- 6. Run it once for every organization, then one active row per brand AND option ------------------
-- the old index (one active row per brand) would refuse two options of one brand under one material
drop index if exists public.products_one_active_brand_row;
select private.merge_material_options(null);

create unique index products_one_active_brand_row
  on public.products (equivalence_group_id, brand_id, coalesce(gauge_mm, 0), coalesce(width_mm, 0), coalesce(thickness_mm, 0))
  where is_active and equivalence_group_id is not null and brand_id is not null;


-- 7. Price alerts name the option («قطاع أوميغا — Knauf · حديد 0.5 مم») ------------------------------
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

  select coalesce(g.name, p.name) || coalesce(' — ' || b.name, '')
    -- the option bought (one material holds several: 0.4 / 0.5 mm…)
    || coalesce(' · سماكة ' || trim(trailing '.' from trim(trailing '0' from p.thickness_mm::text)) || ' مم', '')
    || coalesce(' · حديد ' || trim(trailing '.' from trim(trailing '0' from p.gauge_mm::text)) || ' مم', '')
    || coalesce(' · عرض ' || trim(trailing '.' from trim(trailing '0' from p.width_mm::text)) || ' مم', ''), g.number, k.size, coalesce(g.purchase_unit, p.purchase_unit)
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

