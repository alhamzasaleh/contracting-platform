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
select id, keep_id, base, number, n from k where n > 1 or base <> name;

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
where g.id = m.keep_id and m.id = m.keep_id and m.base <> g.name and char_length(m.base) >= 2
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
select private.merge_material_options(null);

drop index if exists public.products_one_active_brand_row;
create unique index products_one_active_brand_row
  on public.products (equivalence_group_id, brand_id, coalesce(gauge_mm, 0), coalesce(width_mm, 0), coalesce(thickness_mm, 0))
  where is_active and equivalence_group_id is not null and brand_id is not null;
