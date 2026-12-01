-- =============================================================================
-- WhatsApp inbox (owner, Dec 2026: «clients reply to the company's number — show it in the system»).
--
-- Meta calls our webhook (/api/whatsapp/webhook, signed with the app secret) for every message a
-- client sends to the company's Cloud API number and for the status of what we sent. Each phone
-- number is one conversation (wa_threads) holding its messages (wa_messages) both ways: what the
-- client wrote, what the system sent him automatically (its template text) and what staff replied.
--
--   * a new permission inbox.manage (owner by default) reads and replies; the bell tells its holders
--     when a conversation gets a new message (once per unread run, not per message);
--   * the conversation is linked to the client whose phone it is (same forms as the site requests);
--   * staff may answer freely only within 24 hours of the client's last message (Meta's rule) —
--     the database says whether the window is open; users never write these tables directly;
--   * photos / files / voice notes are copied to the private bucket wa-media (≤ 16 MB).
-- =============================================================================

-- 1. Permission -------------------------------------------------------------------------------
create or replace function private.all_permissions()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'settings.manage', 'members.manage', 'audit.view',
    'clients.view', 'clients.manage',
    'catalogue.view', 'catalogue.manage', 'catalogue.delete', 'costs.view',
    'quotes.view', 'quotes.manage',
    'projects.view', 'projects.manage',
    'schedule.view', 'schedule.manage',
    'purchases.view', 'purchases.manage',
    'finance.view', 'finance.manage',
    'approvals.decide', 'reports.view',
    'hr.view', 'hr.manage',
    'marketers.manage',
    'inbox.manage'
  ]::text[]
$$;

-- 2. Which organization owns a Cloud API number ------------------------------------------------
alter table public.organizations add column wa_phone_number_id text unique
  check (wa_phone_number_id ~ '^[0-9]{5,30}$');
-- the owner's single organization: the company's number connected in Dec 2026 (not a secret)
update public.organizations set wa_phone_number_id = '1508515459001827'
where (select count(*) from public.organizations) = 1;

-- the webhook's verify token (Meta sends it back once when the callback is set)
insert into private.app_secrets (name, value)
values ('wa_webhook', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

-- 3. Tables -------------------------------------------------------------------------------------
create table public.wa_threads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  phone text not null check (phone ~ '^[1-9][0-9]{7,14}$'),
  profile_name text check (char_length(profile_name) <= 200),
  client_id uuid references public.clients (id) on delete set null,
  last_message_at timestamptz not null default now(),
  last_in_at timestamptz,
  last_in_wa_id text,
  last_preview text check (char_length(last_preview) <= 300),
  last_direction text check (last_direction in ('in', 'out')),
  -- the last message's kind (a photo / voice note without text is named in the reader's language)
  last_kind text check (char_length(last_kind) <= 20),
  unread integer not null default 0 check (unread >= 0),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  unique (organization_id, phone)
);
create index wa_threads_recent on public.wa_threads (organization_id, last_message_at desc);
create index wa_threads_client on public.wa_threads (client_id) where client_id is not null;

create table public.wa_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  thread_id uuid not null references public.wa_threads (id) on delete cascade,
  -- the contract an automatic message was about (project-scoped staff see only their projects')
  contract_id uuid references public.contracts (id) on delete set null,
  wa_id text check (char_length(wa_id) <= 200),
  direction text not null check (direction in ('in', 'out')),
  kind text not null check (kind in ('text', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'contacts',
                                     'button', 'interactive', 'reaction', 'template', 'unsupported')),
  body text check (char_length(body) <= 4096),
  template text check (char_length(template) <= 100),
  media_id text check (char_length(media_id) <= 200),
  media_mime text check (char_length(media_mime) <= 200),
  media_name text check (char_length(media_name) <= 300),
  media_path text check (char_length(media_path) <= 300),
  media_size integer check (media_size >= 0),
  -- copies of the client's file tried so far (the server retries a failed download, ≤ 5)
  media_tries integer not null default 0 check (media_tries >= 0),
  latitude numeric(9, 6) check (latitude between -90 and 90),
  longitude numeric(9, 6) check (longitude between -180 and 180),
  reply_to text check (char_length(reply_to) <= 200),
  status text not null default 'sent' check (status in ('received', 'sent', 'delivered', 'read', 'failed')),
  error text check (char_length(error) <= 200),
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);
create unique index wa_messages_wa_id on public.wa_messages (organization_id, wa_id) where wa_id is not null;
create index wa_messages_thread on public.wa_messages (thread_id, sent_at);
create index wa_messages_media_due on public.wa_messages (sent_at) where media_id is not null and media_path is null;

alter table public.wa_threads enable row level security;
alter table public.wa_messages enable row level security;
revoke insert, update, delete, truncate on public.wa_threads, public.wa_messages from anon, authenticated;
revoke all on public.wa_threads, public.wa_messages from anon;
grant select on public.wa_threads, public.wa_messages to authenticated;
grant all on public.wa_threads, public.wa_messages to service_role;

create policy wa_threads_select on public.wa_threads for select to authenticated
  using ((select private.has_permission(organization_id, 'inbox.manage')));
create policy wa_messages_select on public.wa_messages for select to authenticated
  using ((select private.has_permission(organization_id, 'inbox.manage')));
-- per-project access: an automatic message about a project the member can't see stays hidden
create policy wa_messages_project_scope on public.wa_messages as restrictive for select to authenticated
  using (contract_id is null or private.can_access_contract(organization_id, contract_id));

select private.enable_audit('public.wa_threads');
select private.enable_audit('public.wa_messages');

-- deleting a client (PDPL: on request) deletes his conversation too; the server removes its files
create or replace function private.client_delete_wa()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.wa_threads where client_id = old.id;
  return old;
end $$;
revoke all on function private.client_delete_wa() from public, anon, authenticated;
create trigger clients_delete_wa before delete on public.clients for each row execute function private.client_delete_wa();

-- a client added (or his phone changed) after the number wrote to us: his conversation links to him
create or replace function private.client_link_wa()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.wa_threads t set client_id = new.id
  where t.organization_id = new.organization_id and t.client_id is null
    and new.phone in (t.phone, '00' || t.phone, case when t.phone like '966%' then '9660' || substr(t.phone, 4) end);
  return null;
end $$;
revoke all on function private.client_link_wa() from public, anon, authenticated;
create trigger clients_link_wa after insert or update of phone on public.clients for each row execute function private.client_link_wa();

-- a state Meta reported before the message was kept (it races the sender) waits here a day
create table private.wa_early_status (
  organization_id uuid not null,
  wa_id text not null,
  status text not null,
  error text,
  at timestamptz not null default now(),
  primary key (organization_id, wa_id, status)
);
revoke all on private.wa_early_status from public;

-- the state of one kept message: forward only (sent → delivered → read); failed is final, and
-- only a message not yet read can fail
create or replace function private.wa_apply_status(p_org uuid, p_wa_id text, p_status text, p_error text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_found boolean;
begin
  select true into v_found from public.wa_messages where organization_id = p_org and wa_id = p_wa_id and direction = 'out';
  if v_found is null then
    return false;
  end if;
  update public.wa_messages m set
    status = p_status,
    error = case when p_status = 'failed' then left(p_error, 200) else m.error end
  where m.organization_id = p_org and m.wa_id = p_wa_id and m.direction = 'out' and m.status <> 'failed'
    and (p_status = 'failed' and m.status <> 'read'
         or p_status <> 'failed' and array_position(array['sent', 'delivered', 'read'], p_status) > coalesce(array_position(array['sent', 'delivered', 'read'], m.status), 0));
  return true;
end $$;
revoke all on function private.wa_apply_status(uuid, text, text, text) from public, anon, authenticated;

-- a message just kept takes the states that arrived before it
create or replace function private.wa_take_early(p_org uuid, p_wa_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
begin
  delete from private.wa_early_status where at < now() - interval '1 day';
  for e in delete from private.wa_early_status where organization_id = p_org and wa_id = p_wa_id returning * loop
    perform private.wa_apply_status(p_org, p_wa_id, e.status, e.error);
  end loop;
end $$;
revoke all on function private.wa_take_early(uuid, text) from public, anon, authenticated;

-- 4. Files: private bucket, <org>/<thread>/<uuid>.<ext>, written by the server only ------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('wa-media', 'wa-media', false, 16777216)
on conflict (id) do nothing;
create policy wa_media_select on storage.objects for select to authenticated
  using (bucket_id = 'wa-media' and (select private.has_permission(private.storage_object_org(name), 'inbox.manage')));

-- 5. Notification kind 'wa_message' (inbox.manage) --------------------------------------------
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message'));

-- 6. Helpers ------------------------------------------------------------------------------------
-- the client whose phone this is (the forms clients are saved in: 9665…, 009665…, 96605…)
create or replace function private.wa_client(p_org uuid, p_phone text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.clients c
  where c.organization_id = p_org
    and c.phone in (p_phone, '00' || p_phone, case when p_phone like '966%' then '9660' || substr(p_phone, 4) end)
  order by c.created_at
  limit 1
$$;
revoke all on function private.wa_client(uuid, text) from public, anon, authenticated;

-- the conversation of a number (created on first use), locked for the caller's transaction
create or replace function private.wa_thread(p_org uuid, p_phone text)
returns public.wa_threads
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.wa_threads;
begin
  -- a new conversation has no message yet: the first one (dated by Meta, a little in the past) is its latest
  insert into public.wa_threads (organization_id, phone, client_id, last_message_at)
  values (p_org, p_phone, private.wa_client(p_org, p_phone), '-infinity')
  on conflict (organization_id, phone) do nothing;
  select * into t from public.wa_threads where organization_id = p_org and phone = p_phone for update;
  if t.client_id is null then
    update public.wa_threads set client_id = private.wa_client(p_org, p_phone) where id = t.id returning * into t;
  end if;
  return t;
end $$;
revoke all on function private.wa_thread(uuid, text) from public, anon, authenticated;

create or replace function private.wa_preview(p_kind text, p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(nullif(btrim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g')), ''), 300)
$$;

-- 7. Written by the webhook (service role) -------------------------------------------------------
-- A client's message. Returns the new message (null: unknown number of ours, or already recorded —
-- Meta repeats a delivery it didn't see answered).
create or replace function public.wa_inbound(p_phone_id text, p_from text, p_name text, p_wa_id text, p_kind text, p_body text,
                                             p_media jsonb, p_reply_to text, p_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  t public.wa_threads;
  v_id uuid;
  v_kind text := case when p_kind in ('text', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'contacts',
                                      'button', 'interactive', 'reaction') then p_kind else 'unsupported' end;
  v_at timestamptz := least(coalesce(p_at, now()), now());
  v_name text;
begin
  select id into v_org from public.organizations where wa_phone_number_id = p_phone_id;
  if v_org is null or p_from !~ '^[1-9][0-9]{7,14}$' or coalesce(p_wa_id, '') = '' then
    return null;
  end if;
  if exists (select 1 from public.wa_messages where organization_id = v_org and wa_id = p_wa_id) then
    return null;
  end if;
  t := private.wa_thread(v_org, p_from);
  insert into public.wa_messages (organization_id, thread_id, wa_id, direction, kind, body, media_id, media_mime, media_name,
                                  latitude, longitude, reply_to, status, sent_at)
  values (v_org, t.id, p_wa_id, 'in', v_kind, left(p_body, 4096),
          left(p_media ->> 'id', 200), left(p_media ->> 'mime', 200), left(p_media ->> 'filename', 300),
          case when (p_media ->> 'latitude') ~ '^-?[0-9]+(\.[0-9]+)?$' and abs((p_media ->> 'latitude')::numeric) <= 90 then round((p_media ->> 'latitude')::numeric, 6) end,
          case when (p_media ->> 'longitude') ~ '^-?[0-9]+(\.[0-9]+)?$' and abs((p_media ->> 'longitude')::numeric) <= 180 then round((p_media ->> 'longitude')::numeric, 6) end,
          left(p_reply_to, 200), 'received', v_at)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;
  update public.wa_threads set
    profile_name = coalesce(nullif(left(btrim(p_name), 200), ''), profile_name),
    last_message_at = greatest(last_message_at, v_at),
    last_in_at = greatest(coalesce(last_in_at, v_at), v_at),
    last_in_wa_id = case when last_in_at is null or v_at >= last_in_at then p_wa_id else last_in_wa_id end,
    last_preview = case when v_at >= last_message_at then private.wa_preview(v_kind, p_body) else last_preview end,
    last_direction = case when v_at >= last_message_at then 'in' else last_direction end,
    last_kind = case when v_at >= last_message_at then v_kind else last_kind end,
    unread = unread + 1
  where id = t.id;
  -- the bell once per unread run (a client writing five lines is one notice)
  if t.unread = 0 then
    select coalesce(c.name, nullif(btrim(p_name), ''), p_from) into v_name from (select 1) x left join public.clients c on c.id = t.client_id;
    perform private.notify(v_org, 'inbox.manage', 'wa_message',
      jsonb_strip_nulls(jsonb_build_object('name', v_name, 'body', left(private.wa_preview(v_kind, p_body), 120), 'kind', v_kind)),
      '/inbox?t=' || t.id, 'wa:' || v_id);
  end if;
  return jsonb_build_object('id', v_id, 'thread', t.id, 'organization', v_org);
end $$;
revoke all on function public.wa_inbound(text, text, text, text, text, text, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.wa_inbound(text, text, text, text, text, text, jsonb, text, timestamptz) to service_role;

-- The state of something we sent (sent → delivered → read; failed with Meta's code). Never backwards.
create or replace function public.wa_status(p_phone_id text, p_wa_id text, p_status text, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select id into v_org from public.organizations where wa_phone_number_id = p_phone_id;
  if v_org is null or p_status not in ('sent', 'delivered', 'read', 'failed') or coalesce(p_wa_id, '') = '' then
    return;
  end if;
  if not private.wa_apply_status(v_org, p_wa_id, p_status, p_error) then
    insert into private.wa_early_status (organization_id, wa_id, status, error)
    values (v_org, left(p_wa_id, 200), p_status, left(p_error, 200))
    on conflict do nothing;
  end if;
end $$;
revoke all on function public.wa_status(text, text, text, text) from public, anon, authenticated;
grant execute on function public.wa_status(text, text, text, text) to service_role;

-- What the system sent a client by itself (a template), so the conversation shows it. Only client
-- messages come here (never salaries, rewards or subcontractor payments — the app filters by kind).
create or replace function public.wa_record_out(p_org uuid, p_phone text, p_wa_id text, p_body text, p_template text, p_contract uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.wa_threads;
begin
  if p_phone !~ '^[1-9][0-9]{7,14}$' then
    return;
  end if;
  t := private.wa_thread(p_org, p_phone);
  insert into public.wa_messages (organization_id, thread_id, contract_id, wa_id, direction, kind, body, template, status)
  values (p_org, t.id, (select k.id from public.contracts k where k.id = p_contract and k.organization_id = p_org),
          nullif(left(p_wa_id, 200), ''), 'out', 'template', left(p_body, 4096), left(p_template, 100), 'sent')
  on conflict do nothing;
  update public.wa_threads set last_message_at = now(), last_preview = private.wa_preview('template', p_body), last_direction = 'out', last_kind = 'template'
  where id = t.id;
  if coalesce(p_wa_id, '') <> '' then
    perform private.wa_take_early(p_org, p_wa_id);
  end if;
end $$;
revoke all on function public.wa_record_out(uuid, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.wa_record_out(uuid, text, text, text, text, uuid) to service_role;

-- 8. Staff (inbox.manage) ---------------------------------------------------------------------------
-- Where a reply goes and whether WhatsApp lets us write freely (24 h after his last message).
create or replace function public.wa_reply_target(p_thread uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t public.wa_threads;
begin
  select * into t from public.wa_threads where id = p_thread;
  if t.id is null or not private.has_permission(t.organization_id, 'inbox.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object('phone', t.phone, 'open', t.last_in_at > now() - interval '24 hours', 'organization', t.organization_id);
end $$;
revoke all on function public.wa_reply_target(uuid) from public, anon;
grant execute on function public.wa_reply_target(uuid) to authenticated;

-- A staff reply Meta accepted: kept by the server (service role) only after Meta answered with its id,
-- in the name of the user who wrote it — a user can never record a reply that didn't go out.
create or replace function public.wa_record_reply(p_thread uuid, p_user uuid, p_body text, p_wa_id text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.wa_threads;
  v_id uuid;
begin
  select * into t from public.wa_threads where id = p_thread for update;
  if t.id is null or p_user is null
     or not exists (select 1 from public.memberships ms where ms.organization_id = t.organization_id and ms.user_id = p_user and ms.status = 'active')
     or not ('inbox.manage' = any (private.member_permissions(t.organization_id, p_user))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(btrim(p_body), '') = '' or char_length(p_body) > 4096 or coalesce(p_wa_id, '') = '' then
    raise exception 'invalid reply' using errcode = '22023';
  end if;
  insert into public.wa_messages (organization_id, thread_id, wa_id, direction, kind, body, status, created_by)
  values (t.organization_id, t.id, left(p_wa_id, 200), 'out', 'text', p_body, 'sent', p_user)
  returning id into v_id;
  update public.wa_threads set last_message_at = now(), last_preview = private.wa_preview('text', p_body), last_direction = 'out', last_kind = 'text', unread = 0
  where id = t.id;
  perform private.wa_take_early(t.organization_id, p_wa_id);
  return v_id;
end $$;
revoke all on function public.wa_record_reply(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.wa_record_reply(uuid, uuid, text, text) to service_role;

-- Opened: nothing unread; returns his last message's id (the server tells WhatsApp it was read).
create or replace function public.wa_mark_read(p_thread uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.wa_threads;
begin
  select * into t from public.wa_threads where id = p_thread for update;
  if t.id is null or not private.has_permission(t.organization_id, 'inbox.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if t.unread = 0 then
    return null;
  end if;
  update public.wa_threads set unread = 0 where id = t.id;
  -- the bell's notices for this conversation are read too
  update public.notifications set read_at = now()
  where organization_id = t.organization_id and user_id = auth.uid() and kind = 'wa_message' and link = '/inbox?t=' || t.id and read_at is null;
  return t.last_in_wa_id;
end $$;
revoke all on function public.wa_mark_read(uuid) from public, anon;
grant execute on function public.wa_mark_read(uuid) to authenticated;

-- 9. Copies of clients' files: the server reserves the ones still to fetch (≤ 5 tries, Meta keeps a
-- file about 30 days) — a dropped delivery or a failed download is fetched again later.
create or replace function public.wa_claim_media(p_limit integer)
returns setof public.wa_messages
language sql
security definer
set search_path = ''
as $$
  update public.wa_messages m set media_tries = m.media_tries + 1
  where m.id in (
    select x.id from public.wa_messages x
    where x.media_id is not null and x.media_path is null and x.media_tries < 5 and x.sent_at > now() - interval '25 days'
      and (x.media_tries = 0 or x.sent_at < now() - (interval '2 minutes' * power(2, x.media_tries)))
    order by x.sent_at
    limit greatest(1, least(p_limit, 50))
    for update skip locked
  )
  returning m.*
$$;
revoke all on function public.wa_claim_media(integer) from public, anon, authenticated;
grant execute on function public.wa_claim_media(integer) to service_role;
