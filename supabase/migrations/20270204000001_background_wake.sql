-- =============================================================================
-- The database wakes the sender (owner, Nov 2026: «notifications show inside the app, never on the
-- phone»). Notifications and client messages are made only by the database, from many paths (client
-- page, quotes, approvals, reminders…); most of them never ran the app's background work, so push and
-- WhatsApp waited for the daily job. Now any transaction that queues a delivery or a client message
-- makes ONE HTTPS call (pg_net, sent after commit — nothing if it rolls back) to the app's
-- /api/background, which sends the queue.
--   * The address is the app's production origin, set by the server (service role) — nothing until then.
--   * The call carries a secret generated here; only the server reads it (service role).
--   * Any failure (pg_net missing, network) is swallowed: a notification is never lost or refused
--     because the wake-up failed — the daily job still sends what is left.
-- Non-destructive: one extension, one private table, one secret, triggers.
-- =============================================================================

do $$
begin
  create extension if not exists pg_net;
exception when others then
  -- not available (local test database: supabase/tests/shim stands in for it)
  raise notice 'pg_net not available: %', sqlerrm;
end $$;

create table private.background_hook (
  id boolean primary key default true check (id),
  url text check (url ~ '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$'),
  updated_at timestamptz not null default now()
);
revoke all on private.background_hook from public;
insert into private.background_hook (id, url) values (true, null) on conflict do nothing;

insert into private.app_secrets (name, value)
values ('background', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

-- The server tells the database where it lives (null = leave it) and reads the shared secret.
create or replace function public.background_hook_config(p_url text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_url is not null then
    if p_url !~ '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$' then
      raise exception 'invalid url' using errcode = '22023';
    end if;
    update private.background_hook set url = p_url, updated_at = now() where id and url is distinct from p_url;
  end if;
  return (select value from private.app_secrets where name = 'background');
end $$;
revoke all on function public.background_hook_config(text) from public, anon, authenticated;
grant execute on function public.background_hook_config(text) to service_role;

-- One call per transaction that queued something to send.
create or replace function private.wake_background()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if current_setting('app.background_woken', true) = '1' then
    return null;
  end if;
  select url into v_url from private.background_hook where id;
  if v_url is null then
    return null;
  end if;
  select value into v_secret from private.app_secrets where name = 'background';
  if v_secret is null then
    return null;
  end if;
  perform set_config('app.background_woken', '1', true);
  begin
    perform net.http_post(
      url := v_url || '/api/background',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
      timeout_milliseconds := 15000
    );
  exception when others then
    -- never undo the notification because the wake-up failed
    null;
  end;
  return null;
end $$;
revoke all on function private.wake_background() from public;

create trigger notification_deliveries_wake
  after insert on public.notification_deliveries
  for each statement execute function private.wake_background();

create trigger client_messages_wake
  after insert on public.client_messages
  for each statement execute function private.wake_background();

-- -----------------------------------------------------------------------------
-- Each sender reserves what it sends. An action's own after() work, the database's wake-up and the
-- daily job may now run at the same moment: without a reservation two of them would read the same
-- queued row and the phone would ring twice (two WhatsApp messages to a client).
-- claim_* hands out queued rows nobody holds (skip locked), holding them for 5 minutes; a sender
-- that stops mid-way leaves its rows to be handed out again after that.
-- -----------------------------------------------------------------------------
alter table public.notification_deliveries add column if not exists claimed_until timestamptz;
alter table public.client_messages add column if not exists claimed_until timestamptz;

create or replace function public.claim_deliveries(p_channel text, p_limit int)
returns setof public.notification_deliveries
language sql
security definer
set search_path = ''
as $$
  update public.notification_deliveries d
     set claimed_until = now() + interval '5 minutes'
   where d.id in (
     select x.id from public.notification_deliveries x
      where x.channel = p_channel and x.status = 'queued' and x.attempts < 5
        and (x.claimed_until is null or x.claimed_until < now())
      order by x.created_at
      limit least(greatest(p_limit, 1), 500)
      for update skip locked
   )
  returning d.*
$$;
revoke all on function public.claim_deliveries(text, int) from public, anon, authenticated;
grant execute on function public.claim_deliveries(text, int) to service_role;

create or replace function public.claim_client_messages(p_limit int)
returns setof public.client_messages
language sql
security definer
set search_path = ''
as $$
  update public.client_messages m
     set claimed_until = now() + interval '5 minutes'
   where m.id in (
     select x.id from public.client_messages x
      where x.status = 'queued' and x.attempts < 5
        and (x.claimed_until is null or x.claimed_until < now())
      order by x.created_at
      limit least(greatest(p_limit, 1), 500)
      for update skip locked
   )
  returning m.*
$$;
revoke all on function public.claim_client_messages(int) from public, anon, authenticated;
grant execute on function public.claim_client_messages(int) to service_role;
