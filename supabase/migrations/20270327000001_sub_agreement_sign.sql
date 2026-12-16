-- Piece 5ب (Abdulaziz's sheet, Dec 2026): the subcontractor's agreement as a document he signs on his own page.
-- * a number per agreement (SA-), materials side and dates on the agreement
-- * «إرسال للتوقيع» freezes a version (subcontractor_agreement_versions) — he signs the version, never the live row
-- * a staff edit of its terms withdraws a version waiting for him, and after he signed marks what changed
-- * his warranty (the project's) is written in the version and shows on his page once he signed
-- * the «تم تسجيل اتفاقية عمل لك» message on every insert is gone: the agreement is sent when it is ready

-- 1) number SA- -------------------------------------------------------------------------------
create or replace function private.document_prefix(p_doc_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_doc_type
    when 'client' then 'CL'
    when 'request' then 'R'
    when 'survey' then 'SV'
    when 'quote' then 'Q'
    when 'contract' then 'C'
    when 'project' then 'P'
    when 'purchase' then 'PO'
    when 'invoice' then 'INV'
    when 'addendum' then 'AD'
    when 'maintenance' then 'MR'
    when 'receipt' then 'RV'
    when 'marketer' then 'MK'
    when 'payment_voucher' then 'PV'
    when 'measurement' then 'MS'
    when 'credit_note' then 'CN'
    when 'subcontractor' then 'SC'
    when 'sub_payment' then 'SP'
    when 'material' then 'MT'
    when 'supplier' then 'SU'
    when 'sub_agreement' then 'SA'
  end
$$;

alter table public.subcontractor_agreements
  add column number text,
  -- who supplies the materials: us (labour only) or him (supply and install)
  add column supplies text check (supplies is null or supplies in ('us', 'sub')),
  add column starts_on date,
  add column ends_on date,
  -- the terms staff changed since his last signed version (database only; cleared when he signs)
  add column terms_edited text[] not null default '{}',
  add constraint subcontractor_agreements_dates check (starts_on is null or ends_on is null or ends_on >= starts_on);

-- the dates a new agreement starts from: his team's first and last work day on the project, else the
-- contract's start and delivery (with accepted additional works)
create or replace function private.sub_agreement_dates(p_sub uuid, p_contract uuid)
returns table (starts_on date, ends_on date)
language sql
stable
security definer
set search_path = ''
as $$
  with booked as (
    select min(e.start_date) as s, max(e.end_date) as e
    from public.schedule_entries e
    join public.teams t on t.id = e.team_id
    where e.contract_id = p_contract and e.kind = 'work' and t.subcontractor_id = p_sub
  ), c as (
    select x.start_date as s,
           x.start_date + x.duration_days + coalesce((select sum(a.extra_days) from public.addenda a where a.contract_id = x.id and a.status = 'accepted'), 0)::int as e
    from public.contracts x where x.id = p_contract
  )
  select coalesce(b.s, c.s), greatest(coalesce(b.e, c.e), coalesce(b.s, c.s))
  from c left join booked b on true
$$;
revoke all on function private.sub_agreement_dates(uuid, uuid) from public;

-- existing agreements: numbered in the order they were made, materials side and suggested dates filled
-- (a migration's update is no staff edit: no review flag moves)
do $$
declare
  r record;
  d record;
begin
  for r in select g.id, g.organization_id, g.subcontractor_id, g.contract_id, c.service
           from public.subcontractor_agreements g join public.contracts c on c.id = g.contract_id
           where g.number is null order by g.created_at, g.id loop
    select * into d from private.sub_agreement_dates(r.subcontractor_id, r.contract_id);
    update public.subcontractor_agreements
    set number = private.next_document_number(r.organization_id, 'sub_agreement'),
        supplies = case when r.service = 'items' then 'sub' else 'us' end,
        starts_on = d.starts_on, ends_on = d.ends_on
    where id = r.id;
  end loop;
end $$;
alter table public.subcontractor_agreements alter column number set not null;
alter table public.subcontractor_agreements add constraint subcontractor_agreements_org_number_key unique (organization_id, number);
create trigger subcontractor_agreements_number before insert on public.subcontractor_agreements
  for each row execute function private.assign_document_number('sub_agreement');
create trigger subcontractor_agreements_lock_number before update of number on public.subcontractor_agreements
  for each row execute function private.lock_number();
create trigger subcontractor_agreements_a_guard_number before insert on public.subcontractor_agreements
  for each row execute function private.guard_sub_numbers();

-- a new agreement: materials side and dates when not given
create or replace function private.sub_agreement_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  d record;
begin
  if current_user in ('authenticated', 'anon') then
    new.terms_edited := '{}';
  end if;
  if new.supplies is null then
    new.supplies := case when (select c.service from public.contracts c where c.id = new.contract_id) = 'items' then 'sub' else 'us' end;
  end if;
  if new.starts_on is null or new.ends_on is null then
    select * into d from private.sub_agreement_dates(new.subcontractor_id, new.contract_id);
    new.starts_on := coalesce(new.starts_on, d.starts_on);
    new.ends_on := coalesce(new.ends_on, greatest(d.ends_on, new.starts_on));
  end if;
  return new;
end;
$$;
revoke all on function private.sub_agreement_defaults() from public;
create trigger subcontractor_agreements_sign_defaults before insert on public.subcontractor_agreements
  for each row execute function private.sub_agreement_defaults();

-- 2) the versions he signs -----------------------------------------------------------------------
create table public.subcontractor_agreement_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  agreement_id uuid not null references public.subcontractor_agreements (id) on delete cascade,
  contract_id uuid not null references public.contracts (id) on delete cascade,
  subcontractor_id uuid not null references public.subcontractors (id) on delete cascade,
  version int not null check (version >= 1),
  -- everything the document prints, frozen when sent
  terms jsonb not null,
  status text not null check (status in ('sent', 'signed', 'withdrawn')),
  sent_at timestamptz not null default now(),
  sent_by uuid references auth.users (id) on delete set null,
  signed_at timestamptz,
  signed_name text check (signed_name is null or char_length(signed_name) between 2 and 160),
  signature text check (signature is null or (char_length(signature) <= 200000 and signature ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$')),
  -- asked only when he has no unified number and never gave it on an earlier signature
  id_number text check (id_number is null or id_number ~ '^[0-9]{10}$'),
  user_agent text check (user_agent is null or char_length(user_agent) <= 500),
  remark text check (remark is null or char_length(remark) between 3 and 500),
  remark_at timestamptz,
  withdrawn_at timestamptz,
  withdrawn_reason text check (withdrawn_reason is null or withdrawn_reason in ('replaced', 'edited', 'staff', 'cancelled')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  unique (agreement_id, version),
  check ((status = 'signed') = (signed_at is not null)),
  check (status <> 'signed' or (signed_name is not null and signature is not null)),
  check ((status = 'withdrawn') = (withdrawn_at is not null))
);
-- one version waiting for him at a time
create unique index subcontractor_agreement_versions_one_sent on public.subcontractor_agreement_versions (agreement_id) where status = 'sent';
create index subcontractor_agreement_versions_sub_idx on public.subcontractor_agreement_versions (subcontractor_id);
create index subcontractor_agreement_versions_contract_idx on public.subcontractor_agreement_versions (contract_id);
alter table public.subcontractor_agreement_versions enable row level security;
revoke all on public.subcontractor_agreement_versions from public, anon, authenticated;
grant select on public.subcontractor_agreement_versions to authenticated;
grant all on public.subcontractor_agreement_versions to service_role;
-- read like the agreements (prices in them); nobody writes but the functions below
create policy subcontractor_agreement_versions_select on public.subcontractor_agreement_versions for select to authenticated
  using ((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')));
create policy subcontractor_agreement_versions_project_scope on public.subcontractor_agreement_versions as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, contract_id))
  with check (private.can_access_contract(organization_id, contract_id));
select private.enable_audit('public.subcontractor_agreement_versions');

-- the evidence of his signature / remark (IP, device, the link it came through): out of the API, shown nowhere
create table private.subcontractor_agreement_evidence (
  id bigint generated always as identity primary key,
  version_id uuid not null,
  action text not null check (action in ('signed', 'remark')),
  ip text check (ip is null or char_length(ip) <= 64),
  user_agent text check (user_agent is null or char_length(user_agent) <= 500),
  link_id uuid,
  at timestamptz not null default now()
);
create index subcontractor_agreement_evidence_version_idx on private.subcontractor_agreement_evidence (version_id);
revoke all on private.subcontractor_agreement_evidence from public, anon, authenticated;

-- 3) what the document prints (built from the live row; frozen into a version when sent) --------------
create or replace function private.sub_agreement_terms(p_agreement uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  s public.subcontractors;
  c public.contracts;
  o public.organizations;
  v_client record;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_rate numeric := 15;
  v_registered boolean;
  v_base numeric;
  v_net numeric;
  v_vat numeric;
  v_total numeric;
  v_dates record;
  v_service record;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  if g.id is null then
    return null;
  end if;
  select * into s from public.subcontractors where id = g.subcontractor_id;
  select * into c from public.contracts where id = g.contract_id;
  select * into o from public.organizations where id = g.organization_id;
  select cl.name, cl.city, cl.district into v_client from public.clients cl where cl.id = c.client_id;
  select coalesce(ps.vat_percent, 15) into v_rate from public.pricing_settings ps where ps.organization_id = g.organization_id;
  v_rate := coalesce(v_rate, 15);
  select sv.name_ar, sv.name_en into v_service from public.quotes q join public.services sv on sv.id = q.service_id where q.id = c.quote_id;
  -- registered on the day it is sent: his number, and his registration has started
  v_registered := s.vat_number is not null and coalesce(s.vat_since, v_today) <= v_today;
  v_base := case when g.basis = 'per_m2' then case when g.quantity_m2 is null then null else round(g.rate * g.quantity_m2, 2) end else g.rate end;
  if v_base is null then
    v_net := null; v_vat := null; v_total := null;
  elsif v_registered and g.price_includes_vat then
    v_total := v_base; v_net := round(v_base / (1 + v_rate / 100), 2); v_vat := v_total - v_net;
  elsif v_registered then
    v_net := v_base; v_vat := round(v_base * v_rate / 100, 2); v_total := v_net + v_vat;
  else
    v_net := v_base; v_vat := 0; v_total := v_base;
  end if;
  select * into v_dates from private.sub_agreement_dates(g.subcontractor_id, g.contract_id);
  return jsonb_build_object(
    'number', g.number,
    'org', jsonb_build_object('name', o.name, 'legal_name', o.legal_name, 'cr_number', o.cr_number, 'vat_number', o.vat_number,
                              'address', o.address, 'city', o.city, 'signatory_name', o.signatory_name, 'signatory_title', o.signatory_title),
    'sub', jsonb_build_object('number', s.number, 'name', s.name, 'cr_number', s.cr_number, 'phone', s.phone,
                              'vat_number', case when v_registered then s.vat_number end,
                              -- no unified number: the ID he gave on his last signature identifies him (ق4.3, ق7)
                              'id_number', case when s.cr_number is null then
                                (select x.id_number from public.subcontractor_agreement_versions x
                                 where x.subcontractor_id = s.id and x.status = 'signed' and x.id_number is not null
                                 order by x.signed_at desc limit 1) end),
    'project', jsonb_build_object('contract', c.number, 'client', v_client.name, 'title', c.title,
                                  'city', coalesce(c.site_city, v_client.city), 'district', coalesce(c.site_district, v_client.district),
                                  'service', c.service, 'service_name_ar', v_service.name_ar, 'service_name_en', v_service.name_en, 'items', c.service = 'items'),
    'scope', g.scope,
    'supplies', coalesce(g.supplies, case when c.service = 'items' then 'sub' else 'us' end),
    'basis', g.basis, 'rate', g.rate, 'quantity_m2', g.quantity_m2,
    'price_includes_vat', g.price_includes_vat, 'registered', v_registered, 'vat_rate', v_rate,
    'value', case when v_base is null then null else jsonb_build_object('net', v_net, 'vat', v_vat, 'total', v_total) end,
    'schedule', g.schedule, 'payday', private.org_sub_payday(g.organization_id),
    'dues', coalesce((select jsonb_agg(jsonb_build_object('seq', d.seq, 'percent', d.percent, 'amount', d.amount, 'event', d.event, 'stage', d.stage) order by d.seq)
                      from public.subcontractor_dues d where d.agreement_id = g.id), '[]'::jsonb),
    'starts_on', coalesce(g.starts_on, v_dates.starts_on),
    'ends_on', coalesce(g.ends_on, v_dates.ends_on),
    'warranty_months', coalesce(c.warranty_months, 0));
end;
$$;
revoke all on function private.sub_agreement_terms(uuid) from public;

-- the live draft for staff (the print page before it is sent)
create or replace function public.sub_agreement_draft(p_agreement uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  if g.id is null or not private.is_member(g.organization_id)
     or not private.has_permission(g.organization_id, 'purchases.view') or not private.has_permission(g.organization_id, 'costs.view')
     or not private.can_access_contract(g.organization_id, g.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return private.sub_agreement_terms(g.id);
end;
$$;
revoke all on function public.sub_agreement_draft(uuid) from public, anon;
grant execute on function public.sub_agreement_draft(uuid) to authenticated;

-- what staff changed since his signed version: [{field, from, to}] for the fields they edited, equal ones dropped
create or replace function private.sub_agreement_changed(p_agreement uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  t jsonb;
  v_live jsonb;
  f text;
  v_out jsonb := '[]'::jsonb;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  if g.id is null or cardinality(g.terms_edited) = 0 then
    return '[]'::jsonb;
  end if;
  select x.terms into t from public.subcontractor_agreement_versions x
  where x.agreement_id = g.id and x.status = 'signed' order by x.version desc limit 1;
  if t is null then
    return '[]'::jsonb;
  end if;
  v_live := jsonb_build_object('scope', g.scope, 'basis', g.basis, 'rate', g.rate, 'quantity_m2', g.quantity_m2,
                               'price_includes_vat', g.price_includes_vat, 'schedule', g.schedule, 'supplies', g.supplies,
                               'starts_on', g.starts_on, 'ends_on', g.ends_on);
  foreach f in array g.terms_edited loop
    if v_live ? f and (v_live -> f) is distinct from (t -> f)
       -- numbers compared as numbers (12 = 12.00)
       and not (jsonb_typeof(v_live -> f) = 'number' and jsonb_typeof(t -> f) = 'number' and (v_live ->> f)::numeric = (t ->> f)::numeric) then
      v_out := v_out || jsonb_build_object('field', f, 'from', t -> f, 'to', v_live -> f);
    end if;
  end loop;
  return v_out;
end;
$$;
revoke all on function private.sub_agreement_changed(uuid) from public;

-- a version no longer waiting: its «ready for your signature» message, if still queued, never goes
create or replace function private.sub_agreement_drop_message(p_agreement uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.client_messages m
  where m.kind = 'sub_agreement_sign' and m.status = 'queued' and m.dedupe_key like 'agreement_sign:%:' || p_agreement::text
    and not exists (select 1 from public.subcontractor_agreement_versions x
                    where x.agreement_id = p_agreement and x.status = 'sent'
                      and m.dedupe_key = 'agreement_sign:' || x.version || ':' || p_agreement::text);
$$;
revoke all on function private.sub_agreement_drop_message(uuid) from public;

-- 4) a staff edit of its terms: a version waiting for him is withdrawn; after he signed, the field is marked.
-- The trigger is security invoker (current_user tells a staff edit from the database's own: a measurement
-- sheet's m², dues moved, closing); the withdrawal itself goes through a definer helper.
create or replace function private.sub_agreement_withdraw_edited(p_agreement uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
begin
  -- only for one who may edit this agreement (the trigger's caller); anyone else changes nothing
  select * into g from public.subcontractor_agreements where id = p_agreement;
  if g.id is null or not private.has_permission(g.organization_id, 'purchases.manage')
     or not private.can_access_contract(g.organization_id, g.contract_id) then
    return false;
  end if;
  update public.subcontractor_agreement_versions set status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'edited'
  where agreement_id = p_agreement and status = 'sent';
  perform private.sub_agreement_drop_message(p_agreement);
  return exists (select 1 from public.subcontractor_agreement_versions x where x.agreement_id = p_agreement and x.status = 'signed');
end;
$$;
revoke all on function private.sub_agreement_withdraw_edited(uuid) from public;
grant execute on function private.sub_agreement_withdraw_edited(uuid) to authenticated, service_role;

create or replace function private.sub_agreement_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_fields text[] := '{}';
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  -- users never write the marks
  new.terms_edited := old.terms_edited;
  if new.scope is distinct from old.scope then v_fields := array_append(v_fields, 'scope'); end if;
  if new.basis is distinct from old.basis then v_fields := array_append(v_fields, 'basis'); end if;
  if new.rate is distinct from old.rate then v_fields := array_append(v_fields, 'rate'); end if;
  if new.quantity_m2 is distinct from old.quantity_m2 then v_fields := array_append(v_fields, 'quantity_m2'); end if;
  if new.price_includes_vat is distinct from old.price_includes_vat then v_fields := array_append(v_fields, 'price_includes_vat'); end if;
  if new.schedule is distinct from old.schedule then v_fields := array_append(v_fields, 'schedule'); end if;
  if new.supplies is distinct from old.supplies then v_fields := array_append(v_fields, 'supplies'); end if;
  if new.starts_on is distinct from old.starts_on then v_fields := array_append(v_fields, 'starts_on'); end if;
  if new.ends_on is distinct from old.ends_on then v_fields := array_append(v_fields, 'ends_on'); end if;
  if cardinality(v_fields) = 0 then
    return new;
  end if;
  if private.sub_agreement_withdraw_edited(new.id) then
    new.terms_edited := array(select distinct u from unnest(old.terms_edited || v_fields) u order by u);
  end if;
  return new;
end;
$$;
revoke all on function private.sub_agreement_edit() from public;
grant execute on function private.sub_agreement_edit() to authenticated, service_role;
create trigger subcontractor_agreements_sign_edit before update on public.subcontractor_agreements
  for each row execute function private.sub_agreement_edit();

-- an agreement sent for his signature names him and its project: it never moves to another one (Munira)
create or replace function private.sub_agreement_keep_parties()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.subcontractor_id is distinct from old.subcontractor_id or new.contract_id is distinct from old.contract_id)
     and exists (select 1 from public.subcontractor_agreement_versions x where x.agreement_id = old.id) then
    raise exception 'agreement sent for signature' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.sub_agreement_keep_parties() from public;
grant execute on function private.sub_agreement_keep_parties() to authenticated, service_role;
create trigger subcontractor_agreements_keep_parties before update of subcontractor_id, contract_id on public.subcontractor_agreements
  for each row execute function private.sub_agreement_keep_parties();

-- a cancelled project (or items order) withdraws a version waiting for his signature; a signed one stays
create or replace function private.sub_agreement_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update public.subcontractor_agreement_versions set status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'cancelled'
    where contract_id = new.id and status = 'sent';
    perform private.sub_agreement_drop_message(g.id) from public.subcontractor_agreements g where g.contract_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function private.sub_agreement_on_cancel() from public;
create trigger contracts_sub_agreement_cancel after update of status on public.contracts
  for each row execute function private.sub_agreement_on_cancel();

-- the project's delivery for each agreement the caller sees (the send dialog warns, never blocks, when his end
-- date falls after it — ق2); contracts' own RLS asks for quotes / finance, so it is read here
create or replace function public.sub_agreement_deliveries(p_org uuid)
returns table (agreement_id uuid, delivery date)
language sql
stable
security definer
set search_path = ''
as $$
  select g.id, (c.start_date + c.duration_days
                + coalesce((select sum(a.extra_days) from public.addenda a where a.contract_id = c.id and a.status = 'accepted'), 0)::int)::date
  from public.subcontractor_agreements g
  join public.contracts c on c.id = g.contract_id
  where g.organization_id = p_org and c.start_date is not null
    and private.is_member(p_org) and private.has_permission(p_org, 'purchases.view') and private.has_permission(p_org, 'costs.view')
    and private.can_access_contract(p_org, g.contract_id);
$$;
revoke all on function public.sub_agreement_deliveries(uuid) from public, anon;
grant execute on function public.sub_agreement_deliveries(uuid) to authenticated;

-- 5) staff send / withdraw -------------------------------------------------------------------------
create or replace function private.sub_agreement_staff(p_agreement uuid)
returns public.subcontractor_agreements
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement for update;
  if g.id is null or not private.is_member(g.organization_id)
     or not private.has_permission(g.organization_id, 'purchases.manage') or not private.has_permission(g.organization_id, 'costs.view')
     or not private.can_access_contract(g.organization_id, g.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return g;
end;
$$;
revoke all on function private.sub_agreement_staff(uuid) from public;

create or replace function public.send_sub_agreement(p_agreement uuid, p_supplies text default null, p_starts date default null, p_ends date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  s public.subcontractors;
  c public.contracts;
  d record;
  v_version int;
  v_id uuid;
  v_fields text[] := '{}';
begin
  g := private.sub_agreement_staff(p_agreement);
  if p_supplies is not null and p_supplies not in ('us', 'sub') then
    raise exception 'invalid supplies' using errcode = '22023';
  end if;
  if p_starts is not null and p_ends is not null and p_ends < p_starts then
    raise exception 'invalid dates' using errcode = '22023';
  end if;
  select * into s from public.subcontractors where id = g.subcontractor_id;
  select * into c from public.contracts where id = g.contract_id;
  -- warranty and place are fixed only once the client accepted
  if c.status <> 'accepted' then
    raise exception 'project not signed' using errcode = '22023';
  end if;
  if g.vat_review then
    raise exception 'vat question open' using errcode = '22023';
  end if;
  if not s.is_active then
    raise exception 'subcontractor inactive' using errcode = '22023';
  end if;
  -- he signs only from his own page
  if not exists (select 1 from public.subcontractor_portal_links l
                 where l.subcontractor_id = s.id and l.revoked_at is null and l.expires_at > now()) then
    raise exception 'no link' using errcode = '22023';
  end if;
  -- the dialog's choices are written here, so a refused send leaves the agreement as it was (Munira)
  if p_supplies is not null and p_supplies is distinct from g.supplies then v_fields := array_append(v_fields, 'supplies'); end if;
  if p_starts is not null and p_starts is distinct from g.starts_on then v_fields := array_append(v_fields, 'starts_on'); end if;
  if p_ends is not null and p_ends is distinct from g.ends_on then v_fields := array_append(v_fields, 'ends_on'); end if;
  if cardinality(v_fields) > 0 then
    update public.subcontractor_agreements
    set supplies = coalesce(p_supplies, supplies), starts_on = coalesce(p_starts, starts_on), ends_on = coalesce(p_ends, ends_on),
        -- after he signed, what changed is marked as a staff edit would be
        terms_edited = case when exists (select 1 from public.subcontractor_agreement_versions x where x.agreement_id = g.id and x.status = 'signed')
                            then array(select distinct u from unnest(terms_edited || v_fields) u order by u) else terms_edited end
    where id = g.id returning * into g;
  end if;
  if g.starts_on is null or g.ends_on is null then
    select * into d from private.sub_agreement_dates(g.subcontractor_id, g.contract_id);
    update public.subcontractor_agreements
    set starts_on = coalesce(starts_on, d.starts_on), ends_on = coalesce(ends_on, greatest(d.ends_on, coalesce(starts_on, d.starts_on)))
    where id = g.id returning * into g;
  end if;
  if g.starts_on is null or g.ends_on is null or g.ends_on < g.starts_on then
    raise exception 'invalid dates' using errcode = '22023';
  end if;
  -- one version waiting at a time: an earlier one he hasn't signed is replaced
  update public.subcontractor_agreement_versions set status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'replaced'
  where agreement_id = g.id and status = 'sent';
  perform private.sub_agreement_drop_message(g.id);
  select coalesce(max(x.version), 0) + 1 into v_version from public.subcontractor_agreement_versions x where x.agreement_id = g.id;
  insert into public.subcontractor_agreement_versions (organization_id, agreement_id, contract_id, subcontractor_id, version, terms, status, sent_by, created_by)
  values (g.organization_id, g.id, g.contract_id, g.subcontractor_id, v_version, private.sub_agreement_terms(g.id), 'sent', auth.uid(), auth.uid())
  returning id into v_id;
  -- like every movement on his account: his live link opens 90 more days
  perform private.extend_sub_link(s.id);
  perform private.message_to(g.organization_id, null, s.phone, s.name, 'sub_agreement_sign',
    jsonb_build_object('project', c.number, 'agreement', g.number, 'version', v_version),
    'agreement_sign:' || v_version || ':' || g.id);
  return jsonb_build_object('id', v_id, 'version', v_version);
end;
$$;
revoke all on function public.send_sub_agreement(uuid, text, date, date) from public, anon;
grant execute on function public.send_sub_agreement(uuid, text, date, date) to authenticated;

create or replace function public.withdraw_sub_agreement(p_agreement uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_n int;
begin
  g := private.sub_agreement_staff(p_agreement);
  update public.subcontractor_agreement_versions set status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'staff'
  where agreement_id = g.id and status = 'sent';
  get diagnostics v_n = row_count;
  -- its message, if still queued, never goes
  perform private.sub_agreement_drop_message(g.id);
  return v_n;
end;
$$;
revoke all on function public.withdraw_sub_agreement(uuid) from public, anon;
grant execute on function public.withdraw_sub_agreement(uuid) to authenticated;

-- 6) his page: read, sign, or write a remark ----------------------------------------------------
-- the version his page shows: the one waiting for him, else the latest he signed
create or replace function private.sub_agreement_shown(p_agreement uuid)
returns public.subcontractor_agreement_versions
language sql
stable
security definer
set search_path = ''
as $$
  select x.* from public.subcontractor_agreement_versions x
  where x.agreement_id = p_agreement and x.status in ('sent', 'signed')
  order by (x.status = 'sent') desc, x.version desc
  limit 1
$$;
revoke all on function private.sub_agreement_shown(uuid) from public;

-- his ID number is asked only when he has no unified number and never gave it on an earlier signature
create or replace function private.sub_needs_id(p_sub uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select s.cr_number from public.subcontractors s where s.id = p_sub) is null
     and not exists (select 1 from public.subcontractor_agreement_versions x where x.subcontractor_id = p_sub and x.status = 'signed' and x.id_number is not null)
$$;
revoke all on function private.sub_needs_id(uuid) from public;

create or replace function public.subcontractor_portal_agreement(p_number text, p_token text, p_agreement text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  g public.subcontractor_agreements;
  v public.subcontractor_agreement_versions;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  select * into g from public.subcontractor_agreements x
  where x.organization_id = l.organization_id and x.number = p_agreement and x.subcontractor_id = l.subcontractor_id;
  if g.id is null then
    raise exception 'agreement not found' using errcode = '22023';
  end if;
  v := private.sub_agreement_shown(g.id);
  -- a draft never sent is never his to see
  if v.id is null then
    raise exception 'agreement not found' using errcode = '22023';
  end if;
  return jsonb_build_object('terms', v.terms, 'version', v.version, 'status', v.status, 'sent_at', v.sent_at,
    -- the page's logo and colours only (the document's company details are in the frozen terms)
    'org', (select jsonb_build_object('id', o.id, 'logo_path', o.logo_path, 'brand', o.brand) from public.organizations o where o.id = g.organization_id),
    'signed_at', v.signed_at, 'signed_name', v.signed_name, 'signature', v.signature,
    -- his own ID on his own copy (Sara: never a copy different from ours)
    'id_number', v.id_number,
    'remark', v.remark, 'remark_at', v.remark_at,
    'id_needed', v.status = 'sent' and private.sub_needs_id(g.subcontractor_id),
    'changed', case when v.status = 'signed' then private.sub_agreement_changed(g.id) else '[]'::jsonb end);
end;
$$;
revoke all on function public.subcontractor_portal_agreement(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_agreement(text, text, text) to service_role;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring', 'sub_payment_not_received', 'sub_agreement_signed'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring', 'sub_payment_not_received', 'sub_agreement_signed'));

-- the field supervisor never hears of it (prices in the agreement)
create or replace function private.notify_kind_ok(p_org uuid, p_user uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_kind in ('agreement_review', 'sub_agreement_signed') then 'costs.view' = any (private.member_permissions(p_org, p_user))
    when p_kind in ('measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit') then
      'quotes.view' = any (private.member_permissions(p_org, p_user)) or 'finance.view' = any (private.member_permissions(p_org, p_user))
    else true
  end;
$$;

-- his answer on the version his page shows (p_version = the one on his screen). Null = link not valid.
create or replace function public.subcontractor_portal_sign_agreement(p_number text, p_token text, p_agreement text, p_version int,
                                                                      p_action text, p_name text, p_signature text, p_id_number text,
                                                                      p_remark text, p_ip text, p_user_agent text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  g public.subcontractor_agreements;
  s public.subcontractors;
  v public.subcontractor_agreement_versions;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_id text := nullif(btrim(coalesce(p_id_number, '')), '');
  v_remark text := nullif(btrim(coalesce(p_remark, '')), '');
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  if p_action is null or p_action not in ('sign', 'remark') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  select * into g from public.subcontractor_agreements x
  where x.organization_id = l.organization_id and x.number = p_agreement and x.subcontractor_id = l.subcontractor_id
  for update;
  if g.id is null then
    raise exception 'agreement not found' using errcode = '22023';
  end if;
  select * into v from public.subcontractor_agreement_versions x where x.agreement_id = g.id and x.version = p_version for update;
  if v.id is null then
    raise exception 'agreement not found' using errcode = '22023';
  end if;
  select * into s from public.subcontractors where id = g.subcontractor_id;

  if v.status = 'signed' then
    if p_action = 'sign' then
      -- final: the first signature stands
      return jsonb_build_object('status', v.status, 'signed_at', v.signed_at, 'signed_name', v.signed_name);
    end if;
    raise exception 'already signed' using errcode = '22023';
  elsif v.status = 'withdrawn' then
    raise exception 'agreement changed' using errcode = '22023';
  end if;

  if p_action = 'sign' then
    if v_name is null or char_length(v_name) not between 2 and 160 then
      raise exception 'invalid name' using errcode = '22023';
    end if;
    if p_signature is null or char_length(p_signature) > 200000 or p_signature !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' then
      raise exception 'invalid signature' using errcode = '22023';
    end if;
    if v_id is not null and v_id !~ '^[0-9]{10}$' then
      raise exception 'invalid id' using errcode = '22023';
    end if;
    if v_id is null and private.sub_needs_id(s.id) then
      raise exception 'id required' using errcode = '22023';
    end if;
    update public.subcontractor_agreement_versions
    set status = 'signed', signed_at = now(), signed_name = v_name, signature = p_signature,
        -- no unified number: his ID is written on every copy he signs — the one typed now, else the one
        -- he gave on his last signature (two agreements sent together: the second never asks, Munira round 2)
        id_number = case when s.cr_number is null then coalesce(v_id, (
          select x.id_number from public.subcontractor_agreement_versions x
          where x.subcontractor_id = s.id and x.status = 'signed' and x.id_number is not null
          order by x.signed_at desc limit 1)) end,
        user_agent = left(p_user_agent, 500)
    where id = v.id returning * into v;
    -- the live terms are now the signed ones
    update public.subcontractor_agreements set terms_edited = '{}' where id = g.id;
    -- signed before «بانتظار توقيعك» left the queue (sent outside the sending hours): it never goes (Munira, round 2)
    perform private.sub_agreement_drop_message(g.id);
  else
    if v.remark is not null then
      raise exception 'already remarked' using errcode = '22023';
    end if;
    if v_remark is null or char_length(v_remark) not between 3 and 500 then
      raise exception 'invalid remark' using errcode = '22023';
    end if;
    update public.subcontractor_agreement_versions set remark = v_remark, remark_at = now(), user_agent = left(p_user_agent, 500)
    where id = v.id returning * into v;
  end if;
  insert into private.subcontractor_agreement_evidence (version_id, action, ip, user_agent, link_id)
  values (v.id, case when p_action = 'sign' then 'signed' else 'remark' end, left(p_ip, 64), left(p_user_agent, 500), l.id);
  -- his own action in the audit log (not a staff member): the device, never the IP nor his ID number
  insert into public.audit_log (organization_id, actor_id, action, table_name, record_id, after)
  values (g.organization_id, null, case when p_action = 'sign' then 'subcontractor_agreement_signed' else 'subcontractor_agreement_remark' end,
          'subcontractor_agreement_versions', v.id::text,
          jsonb_build_object('agreement', g.number, 'version', v.version, 'subcontractor', s.name, 'signed_name', v.signed_name,
                             'remark', v.remark, 'user_agent', v.user_agent, 'contract_id', g.contract_id, 'agreement_id', g.id));
  perform private.notify(g.organization_id, 'purchases.manage', 'sub_agreement_signed',
    jsonb_build_object('name', s.name, 'number', s.number, 'agreement', g.number, 'version', v.version,
                       'remark', case when p_action = 'remark' then v.remark end,
                       'contract', (select c.number from public.contracts c where c.id = g.contract_id)),
    '/projects/subcontractors/' || s.number || '#agreement-' || g.number,
    'sub_sign:' || v.id || ':' || p_action, g.contract_id, 'costs.view');
  return jsonb_build_object('status', v.status, 'signed_at', v.signed_at, 'signed_name', v.signed_name, 'remark', v.remark, 'remark_at', v.remark_at);
end;
$$;
revoke all on function public.subcontractor_portal_sign_agreement(text, text, text, int, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_sign_agreement(text, text, text, int, text, text, text, text, text, text, text) to service_role;

-- 7) his page lists each agreement's number, its signature state, what changed after he signed, and his
-- warranty once he signed it (Saleh, 16 Dec 2026: «لين تنكتب في اتفاقيته»)
create or replace function public.subcontractor_portal_view(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  s public.subcontractors;
  o public.organizations;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  select * into s from public.subcontractors where id = l.subcontractor_id;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'phone', o.phone, 'logo_path', o.logo_path, 'brand', o.brand),
    'subcontractor', jsonb_build_object('number', s.number, 'name', s.name, 'vat_number', s.vat_number, 'vat_since', s.vat_since, 'vat_since_estimated', s.vat_since_estimated),
    'vat_rate', coalesce((select ps.vat_percent from public.pricing_settings ps where ps.organization_id = o.id), 15),
    'buyer', jsonb_build_object('name', o.name, 'legal_name', o.legal_name, 'vat_number', o.vat_number, 'cr_number', o.cr_number, 'address', o.address, 'city', o.city),
    'expires_at', l.expires_at,
    'payday', private.org_sub_payday(o.id),
    'agreements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'number', g.number, 'contract', c.number, 'client', cl.name, 'title', c.title, 'city', coalesce(c.site_city, cl.city), 'district', coalesce(c.site_district, cl.district),
        'scope', g.scope, 'basis', g.basis, 'rate', g.rate, 'quantity_m2', g.quantity_m2, 'schedule', g.schedule, 'status', g.status, 'created_at', g.created_at,
        'price_includes_vat', g.price_includes_vat, 'vat_review', g.vat_review,
        'sign', (select jsonb_build_object('status', v.status, 'version', v.version, 'sent_at', v.sent_at, 'signed_at', v.signed_at,
                                           'signed_name', v.signed_name, 'remarked', v.remark is not null)
                 from private.sub_agreement_shown(g.id) v where v.id is not null),
        'changed', private.sub_agreement_changed(g.id),
        -- his warranty only once he signed it, with the months he signed
        'warranty', (select jsonb_build_object('months', (sv.terms ->> 'warranty_months')::int,
                                               'handover_on', (private.handover_at(c.id) at time zone 'Asia/Riyadh')::date,
                                               'ends_on', private.warranty_end(c.id))
                     from public.subcontractor_agreement_versions sv
                     where sv.agreement_id = g.id and sv.status = 'signed' and coalesce((sv.terms ->> 'warranty_months')::int, 0) > 0
                       and c.status <> 'cancelled'
                     order by sv.version desc limit 1),
        'work', coalesce((select jsonb_agg(jsonb_build_object('work_date', w.work_date, 'quantity_m2', w.quantity_m2, 'percent', w.percent, 'amount', w.amount, 'net', coalesce(w.net, w.amount), 'vat', coalesce(w.vat, 0),
                                                        'recorded', (w.created_at at time zone 'Asia/Riyadh')::date) order by w.work_date, w.created_at)
                          from public.subcontractor_work w where w.agreement_id = g.id), '[]'::jsonb),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'proof', p.proof_path is not null, 'at', p.created_at,
                                                 'vat', p.vat, 'taxable', p.taxable, 'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date,
                                                 'estimated', p.vat > 0 and p.invoice_number is null) order by p.paid_on, p.created_at)
                              from public.subcontractor_payments p where p.agreement_id = g.id), '[]'::jsonb),
        'dues', coalesce((select jsonb_agg(jsonb_build_object('seq', d.seq, 'percent', d.percent, 'amount', d.amount, 'event', d.event, 'stage', d.stage, 'due_at', d.due_at) order by d.seq)
                          from public.subcontractor_dues d where d.agreement_id = g.id), '[]'::jsonb))
        order by g.created_at desc)
      from public.subcontractor_agreements g
      join public.contracts c on c.id = g.contract_id
      join public.clients cl on cl.id = c.client_id
      where g.subcontractor_id = s.id), '[]'::jsonb));
end;
$$;

-- 8) WhatsApp: no message on every insert any more; «جاهزة وبانتظار توقيعك» when sent
drop trigger if exists subcontractor_agreements_wa_new on public.subcontractor_agreements;
drop function if exists private.wa_sub_agreement();

alter table public.client_messages drop constraint if exists client_messages_kind_check;
alter table public.client_messages add constraint client_messages_kind_check check (kind in (
  'receipt', 'maintenance_done', 'maintenance_received', 'maintenance_closed', 'maintenance_rejected',
  'payment_request', 'payment_late', 'transfer_rejected', 'stage_done', 'stage_final', 'measurement', 'addendum',
  'survey_booked', 'request_declined', 'partner_paid', 'sub_paid',
  'maintenance_update', 'stage_received', 'handover_done', 'warranty_ending', 'credit_due', 'refund_paid',
  'quote_pending', 'contract_pending', 'partner_reward_due', 'sub_agreement', 'salary_paid', 'document_expiry',
  'stage_update', 'sub_due', 'sub_warranty', 'sub_agreement_sign'));

-- until when his page opens, read when the message is sent (piece 4ح) — the new kind too
create or replace function public.client_message_sub_link(p_message uuid)
returns table (found boolean, until date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  m public.client_messages;
  v_ref text;
  v_sub uuid;
begin
  select * into m from public.client_messages where id = p_message;
  if m.id is null or m.kind not in ('sub_paid', 'sub_agreement', 'sub_warranty', 'sub_agreement_sign') then
    return query select false, null::date;
    return;
  end if;
  v_ref := substring(coalesce(m.dedupe_key, '') from ':([0-9a-f-]{36})$');
  if v_ref is not null then
    if m.kind = 'sub_paid' then
      select g.subcontractor_id into v_sub from public.subcontractor_payments p join public.subcontractor_agreements g on g.id = p.agreement_id where p.id = v_ref::uuid;
      if v_sub is null then
        select g.subcontractor_id into v_sub from public.subcontractor_payments_void p join public.subcontractor_agreements g on g.id = p.agreement_id where p.id = v_ref::uuid;
      end if;
    elsif m.kind in ('sub_agreement', 'sub_agreement_sign') then
      select g.subcontractor_id into v_sub from public.subcontractor_agreements g where g.id = v_ref::uuid;
    else
      select f.subcontractor_id into v_sub from public.maintenance_forwards f where f.id = v_ref::uuid;
    end if;
  end if;
  return query select v_sub is not null, case when v_sub is null then null else private.sub_link_until(v_sub) end;
end;
$$;
revoke all on function public.client_message_sub_link(uuid) from public, anon, authenticated;
grant execute on function public.client_message_sub_link(uuid) to service_role;

-- the audit log: his versions read like his agreements (prices in them), by their project
create or replace function private.audit_rules()
returns table (tbl text, ways text[])
language sql
immutable
set search_path = ''
as $$
  values
    ('booking_settings', array['']),
    ('memberships', array['']),
    ('organizations', array['']),
    ('project_members', array['']),
    ('permission_delegations', array['members.manage']),
    ('member_invitations', array['members.manage']),
    ('employees', array['hr.view']),
    ('employee_advances', array['hr.view']),
    ('employee_cost_items', array['hr.view']),
    ('payroll_lines', array['hr.view']),
    ('payroll_runs', array['hr.view']),
    ('client_receipts', array['finance.view']),
    ('credit_notes', array['finance.view']),
    ('finance_settings', array['finance.view']),
    ('invoices', array['finance.view']),
    ('transfer_proofs', array['finance.view']),
    ('contracts', array['finance.view', 'quotes.view']),
    ('contract_payments', array['finance.view', 'quotes.view']),
    ('addenda', array['quotes.view', 'finance.view']),
    ('contract_measurements', array['quotes.view', 'finance.view']),
    ('input_vat_periods', array['finance.view', 'costs.view']),
    ('qoyod_settings', array['settings.manage', 'finance.view']),
    ('commission_payments', array['finance.view', 'costs.view', 'marketers.manage']),
    ('marketer_commissions', array['finance.view', 'costs.view', 'marketers.manage']),
    ('marketers', array['marketers.manage', 'finance.view']),
    ('marketer_portal_links', array['marketers.manage']),
    ('petty_cash_accounts', array['finance.view', 'purchases.view+costs.view']),
    ('petty_cash_entries', array['finance.view', 'purchases.view+costs.view']),
    ('subcontractor_payments', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_payments_void', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_payment_acks', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_agreement_versions', array['purchases.view+costs.view']),
    ('subcontractor_agreements', array['purchases.view+costs.view']),
    ('subcontractor_work', array['purchases.view+costs.view']),
    ('subcontractor_dues', array['purchases.view+costs.view']),
    ('subcontractor_backcharges', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_portal_links', array['purchases.manage']),
    ('subcontractors', array['purchases.view']),
    ('service_subcontractors', array['catalogue.view']),
    ('addendum_costs', array['costs.view']),
    ('consumption_rates', array['costs.view']),
    ('extra_cost_items', array['costs.view']),
    ('labour_rates', array['costs.view']),
    ('material_prices', array['costs.view']),
    ('pack_preferred_suppliers', array['costs.view']),
    ('pricing_settings', array['costs.view']),
    ('product_prices', array['costs.view']),
    ('service_items', array['costs.view']),
    ('supplier_aliases', array['costs.view']),
    ('quote_version_costs', array['quotes.view+costs.view']),
    ('quote_sub_terms', array['quotes.view+costs.view']),
    ('quotes', array['quotes.view']),
    ('quote_versions', array['quotes.view']),
    ('client_portal_links', array['quotes.view']),
    ('contract_templates', array['quotes.view']),
    ('approvals', array['quotes.view', 'approvals.decide', 'purchases.view']),
    ('clients', array['clients.view']),
    ('surveys', array['clients.view']),
    ('survey_rooms', array['clients.view']),
    ('service_requests', array['clients.view']),
    ('client_notes', array['projects.view']),
    ('maintenance_requests', array['projects.view']),
    ('maintenance_forwards', array['projects.view']),
    ('progress_updates', array['projects.view']),
    ('project_sites', array['projects.view', 'projects.manage']),
    ('project_stages', array['projects.view']),
    ('site_visits', array['projects.view']),
    ('schedule_entries', array['schedule.view']),
    ('teams', array['schedule.view']),
    ('team_members', array['schedule.view']),
    ('purchases', array['purchases.view']),
    ('purchase_lines', array['purchases.view']),
    ('inventory_items', array['purchases.view']),
    ('inventory_movements', array['purchases.view']),
    ('suppliers', array['catalogue.view', 'purchases.view']),
    ('brands', array['catalogue.view']),
    ('equivalence_groups', array['catalogue.view']),
    ('materials', array['catalogue.view']),
    ('pricing_templates', array['catalogue.view']),
    ('product_packs', array['catalogue.view']),
    ('products', array['catalogue.view']),
    ('service_material_recipes', array['catalogue.view']),
    ('service_stages', array['catalogue.view']),
    ('services', array['catalogue.view']),
    ('spec_templates', array['catalogue.view']),
    ('system_components', array['catalogue.view']),
    ('system_variants', array['catalogue.view']),
    ('systems', array['catalogue.view']),
    ('wa_messages', array['inbox.manage']),
    ('wa_threads', array['inbox.manage'])
$$;

create or replace function private.audit_cost_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['quote_versions', 'quote_version_costs', 'quote_sub_terms', 'pricing_templates', 'pricing_settings', 'service_items',
               'labour_rates', 'consumption_rates', 'extra_cost_items', 'material_prices', 'product_prices',
               'pack_preferred_suppliers', 'supplier_aliases', 'addendum_costs', 'subcontractor_agreements',
               'subcontractor_work', 'subcontractor_dues', 'maintenance_requests', 'inventory_movements',
               'subcontractor_agreement_versions']
$$;
