-- The public site (owner, Nov 2026): lastcoat.sa shows the company to visitors, with
-- «طلب خدمة» (a request with a suggested survey day) and «تابع مشروعك» (WhatsApp).
--  1. organizations.whatsapp — the company's WhatsApp number shown to visitors and clients
--     (digits, set in Settings → Company; the owner's number seeded once).
--  2. service_requests (R-) — written only by the server for the public form
--     (submit_service_request, service role, after per-IP rate limiting); read by staff with
--     clients.view; decided only through confirm_service_request (→ client + booked survey)
--     or reject_service_request (clients.manage). Visitors never read anything back.

-- 1. Company WhatsApp ---------------------------------------------------------------------
alter table public.organizations add column if not exists whatsapp text;
alter table public.organizations drop constraint if exists organizations_whatsapp_check;
alter table public.organizations add constraint organizations_whatsapp_check check (whatsapp is null or whatsapp ~ '^[1-9][0-9]{7,14}$');
grant update (whatsapp) on public.organizations to authenticated;

-- the owner's number (owner, Nov 2026) for the single organization that exists today
update public.organizations set whatsapp = '966552972200'
where whatsapp is null and (select count(*) from public.organizations) = 1;

-- 2. Service requests ---------------------------------------------------------------------
create table if not exists public.service_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  number text,
  name text not null check (char_length(name) between 2 and 120),
  phone text not null check (phone ~ '^[0-9]{8,15}$'),
  city text not null check (char_length(city) between 2 and 80),
  district text check (char_length(district) <= 80),
  services text[] not null check (cardinality(services) between 1 and 10),
  latitude numeric(9, 6) check (latitude between -90 and 90),
  longitude numeric(9, 6) check (longitude between -180 and 180),
  -- the survey slot the visitor booked: held (blocks it for others) while the request is new
  visit_date date,
  visit_time time,
  notes text check (char_length(notes) <= 1000),
  status text not null default 'new' check (status in ('new', 'confirmed', 'rejected')),
  -- deleting a client (owner, on his request — PDPL) deletes the requests that made him
  client_id uuid references public.clients (id) on delete cascade,
  survey_id uuid references public.surveys (id) on delete set null,
  reject_reason text check (char_length(reject_reason) <= 500),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint service_requests_pin_pair check ((latitude is null) = (longitude is null)),
  constraint service_requests_number_unique unique (organization_id, number)
);
create index if not exists service_requests_org_status on public.service_requests (organization_id, status, created_at desc);
create index if not exists service_requests_phone on public.service_requests (organization_id, phone, status);
create index if not exists service_requests_slot on public.service_requests (organization_id, visit_date) where status = 'new';

create trigger service_requests_number before insert on public.service_requests
  for each row execute function private.assign_document_number('request');
create trigger service_requests_lock_number before update of number on public.service_requests
  for each row execute function private.lock_number();
create trigger service_requests_updated_at before update on public.service_requests
  for each row execute function private.set_updated_at();

alter table public.service_requests enable row level security;
revoke all on public.service_requests from anon, authenticated;
grant select, delete on public.service_requests to authenticated;

create policy service_requests_select on public.service_requests for select to authenticated
  using (private.is_member(organization_id) and private.has_permission(organization_id, 'clients.view'));
-- personal data deletable on request (PDPL): the owner removes a request that never became a client
create policy service_requests_delete on public.service_requests for delete to authenticated
  using (private.is_owner(organization_id) and status <> 'confirmed');

select private.enable_audit('public.service_requests');

-- notification kind 'service_request' (clients.manage, link to the requests page)
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request'));

-- 2b. Which services the site shows (owner, Nov 2026: chosen in Settings → Company) ----------
alter table public.services add column if not exists show_on_site boolean not null default true;

create or replace function public.set_site_services(p_org uuid, p_codes text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.is_member(p_org) or not private.has_permission(p_org, 'settings.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform set_config('app.site_services', 'on', true);
  -- active services only: a paused one keeps its choice for when it's switched on again
  update public.services s set show_on_site = (s.code = any (coalesce(p_codes, '{}')))
   where s.organization_id = p_org and s.is_active and s.show_on_site is distinct from (s.code = any (coalesce(p_codes, '{}')));
  perform set_config('app.site_services', 'off', true);
end;
$$;

-- show_on_site changes only through set_site_services (settings.manage), not a catalogue edit
create or replace function private.guard_show_on_site()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.show_on_site is distinct from old.show_on_site and current_user = 'authenticated'
     and coalesce(current_setting('app.site_services', true), '') <> 'on' then
    raise exception 'show_on_site is set in company settings' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger services_show_on_site before update of show_on_site on public.services
  for each row execute function private.guard_show_on_site();
revoke all on function public.set_site_services(uuid, text[]) from public, anon;
grant execute on function public.set_site_services(uuid, text[]) to authenticated;

-- 3. Booking from the site (owner, Nov 2026) --------------------------------------------------
-- Cities served (a drop-down for visitors), survey days and hours, and the gap between two
-- visits. A visitor sees only open slots: a slot is open when it is on the day's grid
-- (day_start + n × slot_minutes, ending by day_end), on a working day, at least an hour ahead,
-- within days_ahead, and no held request (status new) or booked survey of that day lies
-- closer than slot_minutes to it. Mirrored by availableSlots() in src/lib/site.ts.
create table if not exists public.booking_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  cities text[] not null default '{}' check (cardinality(cities) <= 60),
  -- 0 = Sunday … 6 = Saturday (JavaScript's getDay); default Saturday–Thursday
  work_days smallint[] not null default '{6,0,1,2,3,4}' check (work_days <@ '{0,1,2,3,4,5,6}'::smallint[]),
  day_start time not null default '10:00',
  day_end time not null default '16:00',
  slot_minutes integer not null default 90 check (slot_minutes between 30 and 300),
  days_ahead integer not null default 30 check (days_ahead between 1 and 90),
  updated_at timestamptz not null default now(),
  constraint booking_settings_hours check (day_end > day_start),
  constraint booking_settings_city_names check (coalesce(array_position(cities, ''), 0) = 0)
);
alter table public.booking_settings enable row level security;
revoke all on public.booking_settings from anon, authenticated;
grant select on public.booking_settings to authenticated;
grant insert (organization_id, cities, work_days, day_start, day_end, slot_minutes, days_ahead),
      update (cities, work_days, day_start, day_end, slot_minutes, days_ahead) on public.booking_settings to authenticated;
create policy booking_settings_select on public.booking_settings for select to authenticated using (private.is_member(organization_id));
create policy booking_settings_insert on public.booking_settings for insert to authenticated
  with check (private.is_member(organization_id) and private.has_permission(organization_id, 'settings.manage'));
create policy booking_settings_update on public.booking_settings for update to authenticated
  using (private.is_member(organization_id) and private.has_permission(organization_id, 'settings.manage'))
  with check (private.is_member(organization_id) and private.has_permission(organization_id, 'settings.manage'));
create trigger booking_settings_updated_at before update on public.booking_settings
  for each row execute function private.set_updated_at();
select private.enable_audit('public.booking_settings');

-- the owner's choices (Nov 2026): 10:00–16:00, 90 minutes apart, Saturday–Thursday
insert into public.booking_settings (organization_id) select o.id from public.organizations o on conflict do nothing;
create or replace function private.org_booking_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.booking_settings (organization_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
revoke all on function private.org_booking_settings() from public, anon, authenticated;
create trigger organizations_booking_settings after insert on public.organizations
  for each row execute function private.org_booking_settings();

create or replace function private.booking_of(p_org uuid)
returns public.booking_settings
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select b from public.booking_settings b where b.organization_id = p_org),
    row(p_org, '{}'::text[], '{6,0,1,2,3,4}'::smallint[], '10:00'::time, '16:00'::time, 90, 30, now())::public.booking_settings)
$$;
revoke all on function private.booking_of(uuid) from public, anon, authenticated;

-- Is this slot open for a visitor? (p_except = the visitor's own open request being updated)
create or replace function private.slot_open(p_org uuid, p_date date, p_time time, p_except uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b public.booking_settings := private.booking_of(p_org);
  -- to the minute, like availableSlots() in the app
  v_now timestamp := date_trunc('minute', now() at time zone 'Asia/Riyadh');
  v_offset integer;
begin
  if p_date is null or p_time is null then
    return false;
  end if;
  v_offset := (extract(epoch from (p_time - b.day_start)) / 60)::integer;
  if v_offset < 0 or v_offset % b.slot_minutes <> 0 or p_time + make_interval(mins => b.slot_minutes) > b.day_end
     or p_time + make_interval(mins => b.slot_minutes) < p_time then
    return false;
  end if;
  if not (extract(dow from p_date)::smallint = any (b.work_days)) then
    return false;
  end if;
  if p_date + p_time < v_now + interval '1 hour' or p_date > v_now::date + b.days_ahead then
    return false;
  end if;
  return not exists (
    select 1 from public.service_requests r
     where r.organization_id = p_org and r.status = 'new' and r.visit_date = p_date
       and r.id is distinct from p_except
       and abs(extract(epoch from (r.visit_time - p_time))) < b.slot_minutes * 60
  ) and not exists (
    select 1 from public.surveys s
     where s.organization_id = p_org and s.visit_date = p_date and s.visit_time is not null
       and abs(extract(epoch from (s.visit_time - p_time))) < b.slot_minutes * 60
  );
end;
$$;
revoke all on function private.slot_open(uuid, date, time, uuid) from public, anon, authenticated;

-- What the public page needs to offer slots (server only): the settings and the busy times
-- (date + time only — nothing about who holds them).
create or replace function public.site_booking(p_org uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with b as (select * from private.booking_of(p_org)),
  d as (select (now() at time zone 'Asia/Riyadh')::date as today)
  select jsonb_build_object(
    'cities', b.cities, 'work_days', b.work_days, 'day_start', to_char(b.day_start, 'HH24:MI'), 'day_end', to_char(b.day_end, 'HH24:MI'),
    'slot_minutes', b.slot_minutes, 'days_ahead', b.days_ahead,
    'busy', coalesce((
      select jsonb_agg(jsonb_build_object('date', x.visit_date, 'time', to_char(x.visit_time, 'HH24:MI')) order by x.visit_date, x.visit_time)
      from (
        select r.visit_date, r.visit_time from public.service_requests r
         where r.organization_id = p_org and r.status = 'new' and r.visit_date between d.today and d.today + b.days_ahead
        union
        select s.visit_date, s.visit_time from public.surveys s
         where s.organization_id = p_org and s.visit_time is not null and s.visit_date between d.today and d.today + b.days_ahead
      ) x), '[]'::jsonb))
  from b, d
$$;
revoke all on function public.site_booking(uuid) from public, anon, authenticated;
grant execute on function public.site_booking(uuid) to service_role;

-- The public form (server only). Returns the request number. A number holds at most one open
-- request (and so one slot): sending again updates it — a new time frees the old one. The whole
-- organization takes at most 40 new requests a day (a flood of made-up numbers can't lock
-- every slot; staff reject what's left).
create or replace function public.submit_service_request(
  p_org uuid, p_name text, p_phone text, p_city text, p_district text, p_services text[],
  p_latitude numeric, p_longitude numeric, p_date date, p_time time, p_notes text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_services text[];
  v_open record;
  v_number text;
  v_updated boolean := false;
  v_old record;
  v_name text := nullif(btrim(p_name), '');
  v_city text := nullif(btrim(p_city), '');
begin
  if not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception 'unknown organization' using errcode = '22023';
  end if;
  if p_phone is null or p_phone !~ '^[0-9]{8,15}$' then
    raise exception 'invalid phone' using errcode = '22023';
  end if;
  select array_agg(distinct s order by s) into v_services from unnest(coalesce(p_services, '{}')) s;
  if coalesce(cardinality(v_services), 0) = 0 or cardinality(v_services) > 10
     or exists (select 1 from unnest(v_services) s
                where not exists (select 1 from public.services sv where sv.organization_id = p_org and sv.code = s and sv.is_active and sv.show_on_site)) then
    raise exception 'invalid service' using errcode = '22023';
  end if;
  if (p_latitude is null) <> (p_longitude is null) then
    raise exception 'invalid pin' using errcode = '22023';
  end if;
  if cardinality((private.booking_of(p_org)).cities) > 0 and not (v_city = any ((private.booking_of(p_org)).cities)) then
    raise exception 'invalid city' using errcode = '22023';
  end if;
  if p_date is null or p_time is null then
    raise exception 'invalid date' using errcode = '22023';
  end if;

  -- one open request per number per day (serialised per number), and one holder per slot
  -- (serialised per organization and day: two visitors can't take the same time)
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || ':' || p_phone, 0));
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || ':slot:' || p_date::text, 0));
  select r.id, r.number into v_open from public.service_requests r
   where r.organization_id = p_org and r.phone = p_phone and r.status = 'new'
   order by r.created_at desc limit 1
   for update;
  if not private.slot_open(p_org, p_date, p_time, v_open.id) then
    raise exception 'slot taken' using errcode = '22023';
  end if;
  if v_open.id is not null then
    select r.visit_date, r.visit_time into v_old from public.service_requests r where r.id = v_open.id;
    -- still new after the lock (a confirm / reject that won the row leaves it alone: a fresh request follows)
    update public.service_requests
       set name = v_name, city = v_city, district = nullif(btrim(p_district), ''), services = v_services,
           latitude = p_latitude, longitude = p_longitude, visit_date = p_date, visit_time = p_time,
           notes = nullif(btrim(p_notes), '')
     where id = v_open.id and status = 'new';
    v_updated := found;
    if v_updated then
      -- a moved time is news for staff (the first notification said the old one)
      if v_old.visit_date is distinct from p_date or v_old.visit_time is distinct from p_time then
        perform private.notify(p_org, 'clients.manage', 'service_request',
          jsonb_build_object('number', v_open.number, 'name', v_name, 'city', v_city, 'date', p_date, 'time', to_char(p_time, 'HH24:MI'), 'moved', true),
          '/clients/requests?r=' || v_open.number, 'service_request:' || v_open.number || ':' || p_date || ':' || to_char(p_time, 'HH24:MI'));
      end if;
      return v_open.number;
    end if;
  end if;
  if (select count(*) from public.service_requests r where r.organization_id = p_org and r.created_at > now() - interval '1 day') >= 40 then
    raise exception 'too many requests' using errcode = '22023';
  end if;

  insert into public.service_requests (organization_id, name, phone, city, district, services, latitude, longitude, visit_date, visit_time, notes)
  values (p_org, v_name, p_phone, v_city, nullif(btrim(p_district), ''), v_services, p_latitude, p_longitude, p_date, p_time, nullif(btrim(p_notes), ''))
  returning number into v_number;

  perform private.notify(p_org, 'clients.manage', 'service_request',
    jsonb_build_object('number', v_number, 'name', v_name, 'city', v_city, 'date', p_date, 'time', to_char(p_time, 'HH24:MI')),
    '/clients/requests?r=' || v_number, 'service_request:' || v_number);
  return v_number;
end;
$$;
revoke all on function public.submit_service_request(uuid, text, text, text, text, text[], numeric, numeric, date, time, text) from public, anon, authenticated;
grant execute on function public.submit_service_request(uuid, text, text, text, text, text[], numeric, numeric, date, time, text) to service_role;

-- Confirm: the request becomes a client (the one chosen, else the one with that number, else a
-- new one) and a survey booked on the day staff settle with the visitor.
create or replace function public.confirm_service_request(p_id uuid, p_client uuid, p_visit_date date, p_visit_time time)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.service_requests;
  c public.clients;
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_survey public.surveys;
  v_site boolean := false;
  v_new boolean := false;
begin
  select * into r from public.service_requests where id = p_id for update;
  if r.id is null or v_uid is null or not private.is_member(r.organization_id) or not private.has_permission(r.organization_id, 'clients.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if r.status <> 'new' then
    raise exception 'request not new' using errcode = '22023';
  end if;
  if p_visit_date is null or p_visit_date < v_today then
    raise exception 'invalid date' using errcode = '22023';
  end if;

  if p_client is not null then
    select * into c from public.clients where id = p_client and organization_id = r.organization_id for update;
    if c.id is null then
      raise exception 'invalid client' using errcode = '22023';
    end if;
  else
    -- numbers saved before Nov 2026 may carry +966 0… / 00… (same forms as findClientByPhone)
    select * into c from public.clients
     where organization_id = r.organization_id
       and phone in (r.phone, '00' || r.phone, case when r.phone like '966%' then '9660' || substr(r.phone, 4) end)
     order by created_at limit 1 for update;
  end if;

  if c.id is null then
    insert into public.clients (organization_id, name, phone, city, district, latitude, longitude, notes, created_by)
    values (r.organization_id, r.name, r.phone, r.city, r.district, r.latitude, r.longitude, r.notes, v_uid)
    returning * into c;
    v_new := true;
  elsif r.latitude is not null and (c.latitude is null or private.distance_m(c.latitude, c.longitude, r.latitude, r.longitude) > 300) then
    -- an existing client's own pin is never changed from a visitor's phone position (it may be his
    -- home, and a pending map link would stop being read): the survey keeps it as its own site
    v_site := true;
  end if;

  -- an existing client asking without a pin for another city / district: the place goes in the
  -- survey's notes so nobody drives to his old address (no pin = the client's site by rule)
  insert into public.surveys (organization_id, client_id, mode, visit_date, visit_time, notes, latitude, longitude, site_city, site_district, created_by)
  values (r.organization_id, c.id, 'rooms', p_visit_date, p_visit_time,
          left(concat_ws(E'\n',
            case when not v_new and not v_site and r.latitude is null
                      and (r.city is distinct from c.city or (r.district is not null and r.district is distinct from c.district))
                 then concat_ws('، ', r.city, r.district) end,
            r.notes), 4000),
          case when v_site then r.latitude end, case when v_site then r.longitude end,
          case when v_site then r.city end, case when v_site then r.district end, v_uid)
  returning * into v_survey;

  update public.service_requests
     set status = 'confirmed', client_id = c.id, survey_id = v_survey.id, decided_by = v_uid, decided_at = now(),
         visit_date = p_visit_date, visit_time = p_visit_time
   where id = r.id;
  return jsonb_build_object('client', c.number, 'survey', v_survey.number);
end;
$$;
revoke all on function public.confirm_service_request(uuid, uuid, date, time) from public, anon;
grant execute on function public.confirm_service_request(uuid, uuid, date, time) to authenticated;

create or replace function public.reject_service_request(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.service_requests;
begin
  select * into r from public.service_requests where id = p_id for update;
  if r.id is null or auth.uid() is null or not private.is_member(r.organization_id) or not private.has_permission(r.organization_id, 'clients.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if r.status <> 'new' then
    raise exception 'request not new' using errcode = '22023';
  end if;
  update public.service_requests
     set status = 'rejected', reject_reason = nullif(btrim(p_reason), ''), decided_by = auth.uid(), decided_at = now()
   where id = r.id;
end;
$$;
revoke all on function public.reject_service_request(uuid, text) from public, anon;
grant execute on function public.reject_service_request(uuid, text) to authenticated;

-- The public site's own facts (server only): name, WhatsApp, active services. One organization
-- today; with several (SaaS) the site would pick by host.
create or replace function public.site_profile()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when (select count(*) from public.organizations) = 1 then (
    select jsonb_build_object(
      'id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'cr_number', o.cr_number, 'vat_number', o.vat_number, 'whatsapp', o.whatsapp, 'phone', o.phone, 'email', o.email, 'city', o.city,
      'services', coalesce((select jsonb_agg(jsonb_build_object('code', s.code, 'name_ar', s.name_ar, 'name_en', s.name_en) order by s.sort_order nulls last, s.code)
                            from public.services s where s.organization_id = o.id and s.is_active and s.show_on_site), '[]'::jsonb))
    from public.organizations o limit 1) end
$$;
revoke all on function public.site_profile() from public, anon, authenticated;
grant execute on function public.site_profile() to service_role;
