-- =============================================================================
-- WhatsApp inbox: messages sent from outside the system (owner, Dec 2026: «the conversation must show
-- everything the company's number sent, so I understand what the client is answering»).
--
-- Meta never sends us the TEXT of a message sent from its own screens (WhatsApp Manager) or straight
-- through its API — only its states (sent / delivered / read) with the recipient. Such a message now
-- shows in its place as «sent from outside the system» (kind 'outside', no text) — for a number that
-- already has a conversation or is a client (never a staff member's alert). When the system's own
-- message is kept a moment after its «sent» arrived, the same line is filled with its text.
-- =============================================================================

alter table public.wa_messages drop constraint wa_messages_kind_check;
alter table public.wa_messages add constraint wa_messages_kind_check check (kind in (
  'text', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'contacts',
  'button', 'interactive', 'reaction', 'template', 'unsupported', 'outside'));

-- what the system sends but never keeps in a conversation (staff alerts, salaries, partners,
-- subcontractors, sign-in codes): its id is noted, so its states never make an «outside» line
create table private.wa_sent_elsewhere (
  organization_id uuid not null,
  wa_id text not null,
  at timestamptz not null default now(),
  primary key (organization_id, wa_id)
);
revoke all on private.wa_sent_elsewhere from public;

create or replace function public.wa_note_sent(p_phone_id text, p_wa_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select id into v_org from public.organizations where wa_phone_number_id = p_phone_id;
  if v_org is null or coalesce(p_wa_id, '') = '' then
    return;
  end if;
  delete from private.wa_sent_elsewhere where at < now() - interval '7 days';
  insert into private.wa_sent_elsewhere (organization_id, wa_id) values (v_org, left(p_wa_id, 200)) on conflict do nothing;
  -- its «sent» came first and made a line: it wasn't from outside
  delete from public.wa_messages where organization_id = v_org and wa_id = p_wa_id and kind = 'outside';
  delete from private.wa_early_status where organization_id = v_org and wa_id = p_wa_id;
end $$;
revoke all on function public.wa_note_sent(text, text) from public, anon, authenticated;
grant execute on function public.wa_note_sent(text, text) to service_role;


create or replace function public.wa_status(p_phone_id text, p_wa_id text, p_status text, p_error text, p_recipient text, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  t public.wa_threads;
  v_at timestamptz := least(coalesce(p_at, now()), now());
begin
  select id into v_org from public.organizations where wa_phone_number_id = p_phone_id;
  if v_org is null or p_status not in ('sent', 'delivered', 'read', 'failed') or coalesce(p_wa_id, '') = '' then
    return;
  end if;
  -- an «outside» line is dated by the earliest state Meta reported (states may arrive out of order)
  update public.wa_messages set sent_at = v_at
  where organization_id = v_org and wa_id = p_wa_id and kind = 'outside' and sent_at > v_at;
  if private.wa_apply_status(v_org, p_wa_id, p_status, p_error) then
    return;
  end if;
  -- not kept here: a message sent from outside the system → its line, for a known conversation / client
  if exists (select 1 from private.wa_sent_elsewhere e where e.organization_id = v_org and e.wa_id = p_wa_id) then
    return;
  end if;
  if p_recipient ~ '^[1-9][0-9]{7,14}$'
     and (exists (select 1 from public.wa_threads x where x.organization_id = v_org and x.phone = p_recipient)
          or private.wa_client(v_org, p_recipient) is not null) then
    t := private.wa_thread(v_org, p_recipient);
    insert into public.wa_messages (organization_id, thread_id, wa_id, direction, kind, body, status, sent_at)
    values (v_org, t.id, left(p_wa_id, 200), 'out', 'outside', null, 'sent', v_at)
    on conflict (organization_id, wa_id) where wa_id is not null do nothing;
    perform private.wa_apply_status(v_org, p_wa_id, p_status, p_error);
    update public.wa_threads set
      last_message_at = greatest(last_message_at, v_at),
      last_preview = case when v_at >= last_message_at then null else last_preview end,
      last_direction = case when v_at >= last_message_at then 'out' else last_direction end,
      last_kind = case when v_at >= last_message_at then 'outside' else last_kind end
    where id = t.id;
    return;
  end if;
  insert into private.wa_early_status (organization_id, wa_id, status, error)
  values (v_org, left(p_wa_id, 200), p_status, left(p_error, 200))
  on conflict do nothing;
end $$;
revoke all on function public.wa_status(text, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.wa_status(text, text, text, text, text, timestamptz) to service_role;

-- the server deployed before this migration still calls the old form for a few minutes: it keeps working
create or replace function public.wa_status(p_phone_id text, p_wa_id text, p_status text, p_error text)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.wa_status(p_phone_id, p_wa_id, p_status, p_error, null::text, null::timestamptz)
$$;
revoke all on function public.wa_status(text, text, text, text) from public, anon, authenticated;
grant execute on function public.wa_status(text, text, text, text) to service_role;

-- the system's own message fills the «outside» line its «sent» made a moment before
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
  on conflict (organization_id, wa_id) where wa_id is not null do update
    set kind = 'template', body = excluded.body, template = excluded.template, contract_id = excluded.contract_id
    where public.wa_messages.kind = 'outside';
  update public.wa_threads set last_message_at = now(), last_preview = private.wa_preview('template', p_body), last_direction = 'out', last_kind = 'template'
  where id = t.id;
  if coalesce(p_wa_id, '') <> '' then
    perform private.wa_take_early(p_org, p_wa_id);
  end if;
end $$;
revoke all on function public.wa_record_out(uuid, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.wa_record_out(uuid, text, text, text, text, uuid) to service_role;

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
  on conflict (organization_id, wa_id) where wa_id is not null do update
    set kind = 'text', body = excluded.body, created_by = excluded.created_by
    where public.wa_messages.kind = 'outside' and public.wa_messages.thread_id = excluded.thread_id
  returning id into v_id;
  update public.wa_threads set last_message_at = now(), last_preview = private.wa_preview('text', p_body), last_direction = 'out', last_kind = 'text', unread = 0
  where id = t.id;
  perform private.wa_take_early(t.organization_id, p_wa_id);
  return v_id;
end $$;
revoke all on function public.wa_record_reply(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.wa_record_reply(uuid, uuid, text, text) to service_role;
