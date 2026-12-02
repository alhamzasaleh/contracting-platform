-- A room's shape (owner, Dec 2026): one room per tag on the plan, drawn as its main rectangle
-- (length × width, as before) plus parts — `add` = a rectangle joined to it (a recess, an L leg, an
-- open dressing area, a corridor of an open-plan space), `cut` = a corner cut at an angle (its two
-- legs). `open` (on an added part) = metres of its side on the room with no wall between; `open_m`
-- = metres of the room's own sides open to another tagged space. A curved room takes the owner's
-- own `area_m2` / `perimeter_m`. Two rooms read for one recess painted 15 % of walls that don't
-- exist. Non-destructive: new columns with defaults; existing rooms stay plain rectangles.

create or replace function private.room_parts_ok(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'array'
     and jsonb_array_length(p) <= 12
     and not exists (
       select 1 from jsonb_array_elements(p) e
        where jsonb_typeof(e) <> 'object'
           or (select array_agg(k order by k) from jsonb_object_keys(e) k) <> array['kind', 'length', 'open', 'width']
           or e->>'kind' not in ('add', 'cut')
           or jsonb_typeof(e->'length') <> 'number' or jsonb_typeof(e->'width') <> 'number' or jsonb_typeof(e->'open') <> 'number'
           or (e->>'length')::numeric <= 0 or (e->>'length')::numeric > 200
           or (e->>'width')::numeric <= 0 or (e->>'width')::numeric > 200
           or (e->>'open')::numeric < 0 or (e->>'open')::numeric > 200
     );
$$;

alter table public.survey_rooms
  add column if not exists parts jsonb not null default '[]'::jsonb,
  add column if not exists open_m numeric(8, 2) not null default 0,
  add column if not exists area_m2 numeric(10, 2),
  add column if not exists perimeter_m numeric(10, 2);

alter table public.survey_rooms
  add constraint survey_rooms_parts_check check (private.room_parts_ok(parts)),
  add constraint survey_rooms_open_m_check check (open_m >= 0 and open_m <= 400),
  add constraint survey_rooms_area_m2_check check (area_m2 is null or (area_m2 > 0 and area_m2 <= 40000)),
  add constraint survey_rooms_perimeter_m_check check (perimeter_m is null or (perimeter_m > 0 and perimeter_m <= 4000));

comment on column public.survey_rooms.parts is 'Shape beyond the main rectangle: [{kind add|cut, length, width, open}] (≤ 12).';
comment on column public.survey_rooms.open_m is 'Metres of the room''s sides open to another tagged space (no wall).';
comment on column public.survey_rooms.area_m2 is 'Owner''s own area for a curved / unusual room (wins over the drawing).';
comment on column public.survey_rooms.perimeter_m is 'Owner''s own wall length for a curved / unusual room.';
