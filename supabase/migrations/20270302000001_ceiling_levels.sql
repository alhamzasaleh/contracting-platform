-- =============================================================================
-- Ceiling levels, cornices, frames and curtain pockets (owner, Dec 2026)
--   «طبقتين» in the trade = a ceiling on two levels (a recessed coffer whose edge drops), never two
--   boards on top of each other. Per survey room: its coffers (size, drop, cornice along the drop), a
--   cornice along the walls, frames (براويز) and a curtain pocket (بيت ستارة), in metres.
--   New material categories «كرنيش» / «براويز» (bought by the piece; the piece length is the supplier's).
--   The rates the pricing reads are added for every organization already seeded and on every new seed;
--   the labour ones at 0 — a quote that uses them can't be issued until the owner sets them.
-- Non-destructive: new columns with defaults, widened category checks, new rate rows.
-- =============================================================================

alter table public.survey_rooms
  add column levels jsonb not null default '[]'::jsonb,
  add column wall_cornice boolean not null default false,
  add column frames_m numeric(8, 2) not null default 0,
  add column curtain_m numeric(8, 2) not null default 0;

-- every coffer: {l, w} 0.1–200 m, drop 0.05–1.5 m, cornice true / false (as the app's cofferSchema)
create or replace function private.room_levels_ok(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 6 and pg_column_size(p) <= 4096
    and not exists (
      select 1 from jsonb_array_elements(p) c
      where jsonb_typeof(c) <> 'object'
         or jsonb_typeof(c -> 'l') is distinct from 'number' or jsonb_typeof(c -> 'w') is distinct from 'number'
         or jsonb_typeof(c -> 'drop') is distinct from 'number' or jsonb_typeof(c -> 'cornice') is distinct from 'boolean'
         or (c ->> 'l')::numeric not between 0.1 and 200 or (c ->> 'w')::numeric not between 0.1 and 200
         or (c ->> 'drop')::numeric not between 0.05 and 1.5
    )
$$;

alter table public.survey_rooms
  add constraint survey_rooms_levels_check check (private.room_levels_ok(levels)),
  add constraint survey_rooms_frames_m_check check (frames_m >= 0 and frames_m <= 2000),
  add constraint survey_rooms_curtain_m_check check (curtain_m >= 0 and curtain_m <= 2000);

-- material categories: + cornice, frame (on top of 20270218000001's list, which added masking_tape)
alter table public.equivalence_groups drop constraint equivalence_groups_category_check;
alter table public.equivalence_groups add constraint equivalence_groups_category_check check (category in (
  'putty', 'primer', 'sealer', 'finish_paint', 'ceiling_paint', 'profile_texture', 'spray_paint', 'moisture_paint',
  'decorative', 'exterior_primer', 'exterior_putty', 'exterior_paint', 'crack_material', 'sundry', 'masking_tape',
  'gypsum_board', 'c_channel', 'omega', 'stud', 'track', 'hanger_rod', 'vertical_hanger', 'angle',
  'trough_angle', 'shadow_profile', 'cornice', 'frame', 'screws', 'washers', 'anchors', 'clips', 'tape', 'joint_compound',
  'insulation', 'hatch', 'other'));
alter table public.products drop constraint products_category_check;
alter table public.products add constraint products_category_check check (category in (
  'putty', 'primer', 'sealer', 'finish_paint', 'ceiling_paint', 'profile_texture', 'spray_paint', 'moisture_paint',
  'decorative', 'exterior_primer', 'exterior_putty', 'exterior_paint', 'crack_material', 'sundry', 'masking_tape',
  'gypsum_board', 'c_channel', 'omega', 'stud', 'track', 'hanger_rod', 'vertical_hanger', 'angle',
  'trough_angle', 'shadow_profile', 'cornice', 'frame', 'screws', 'washers', 'anchors', 'clips', 'tape', 'joint_compound',
  'insulation', 'hatch', 'other'));

-- the rates (labels as the rates page shows them); kept equal to the engine's defaults by tests/unit/ceiling-levels.test.ts
create or replace function private.seed_ceiling_level_rates(p_org uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.consumption_rates (organization_id, section, sort_order, key, value, unit, label)
  values
    (p_org, 'gypsum', 60, 'gypsum.level.cPerM', 2, 'm', 'نزلات المستويات: قطاع C لكل متر نزلة (فوق وتحت)'),
    (p_org, 'gypsum', 61, 'gypsum.curtain.boardPerM', 0.25, 'm2', 'بيت الستارة: ألواح لكل متر'),
    (p_org, 'gypsum', 62, 'gypsum.curtain.cPerM', 1, 'm', 'بيت الستارة: قطاع C لكل متر'),
    (p_org, 'labour', 60, 'labour.gypsum.level', 0, 'SAR/m', 'مصنعية نزلات المستويات (لكل متر نزلة)'),
    (p_org, 'labour', 61, 'labour.gypsum.cornice', 0, 'SAR/m', 'مصنعية تركيب كرنيش'),
    (p_org, 'labour', 62, 'labour.gypsum.frame', 0, 'SAR/m', 'مصنعية تركيب براويز'),
    (p_org, 'labour', 63, 'labour.gypsum.curtain', 0, 'SAR/m', 'مصنعية بيت ستارة')
  on conflict (organization_id, key) do nothing
$$;
revoke all on function private.seed_ceiling_level_rates(uuid) from public;

-- seeding the pricing engine adds them too (its gypsum rates are inserted together)
create or replace function private.ceiling_level_rates_on_seed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.seed_ceiling_level_rates(new.organization_id);
  return null;
end;
$$;
revoke all on function private.ceiling_level_rates_on_seed() from public;
create trigger consumption_rates_ceiling_levels after insert on public.consumption_rates
  for each row when (new.key = 'gypsum.productivity') execute function private.ceiling_level_rates_on_seed();

-- organizations already seeded
select private.seed_ceiling_level_rates(o.organization_id)
from (select distinct organization_id from public.consumption_rates where key = 'gypsum.productivity') o;
