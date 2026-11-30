-- =============================================================================
-- A stage is taken as received two WORKING days after the notice (owner, Nov 2026: «بدل ٢٤
-- ساعة يومين عمل أكثر احترافية»), and no hourly checks («ضغط على النظام بشكل غير منطقي»):
--   * project_stages.deemed_at = the deadline, fixed by the database when the stage is sent (or
--     sent again): the same Riyadh clock time on the second working day after the notice — working
--     days = the company's (booking_settings.work_days, default Saturday–Thursday). Contracts the
--     client accepted before the change keep 72 hours (their text said 3 days). Stages already
--     waiting count from the change (private.stage_ack_cutoff()).
--   * public.auto_confirm_stages() confirms only stages whose deadline passed (an index on
--     deemed_at), dated AT the deadline (confirmed_at = deemed_at); only remarks written before the
--     deadline stop it. It runs when a page reads the project (client page, project / contract
--     pages and list, home) and once in the daily job — the hourly pg_cron job of 20270207000001
--     is removed.
-- Non-destructive: one nullable column, functions, one trigger replaced.
-- =============================================================================

alter table public.project_stages add column if not exists deemed_at timestamptz;
create index if not exists project_stages_deemed_idx on public.project_stages (deemed_at) where status = 'awaiting_client';

-- the deadline for a notice sent at p_sent (definer: reads the company's working days)
create or replace function private.stage_deadline(p_org uuid, p_sent timestamptz, p_accepted timestamptz)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from timestamptz := greatest(p_sent, private.stage_ack_cutoff());
  v_local timestamp := v_from at time zone 'Asia/Riyadh';
  v_day date := v_local::date;
  v_days smallint[];
  n int := 0;
begin
  if p_accepted is not null and p_accepted < private.stage_ack_cutoff() then
    return v_from + interval '72 hours';
  end if;
  select b.work_days into v_days from public.booking_settings b where b.organization_id = p_org;
  if v_days is null or cardinality(v_days) = 0 then
    v_days := '{6,0,1,2,3,4}';
  end if;
  while n < 2 loop
    v_day := v_day + 1;
    if extract(dow from v_day)::smallint = any (v_days) then
      n := n + 1;
    end if;
  end loop;
  return (v_day + v_local::time) at time zone 'Asia/Riyadh';
end;
$$;
revoke all on function private.stage_deadline(uuid, timestamptz, timestamptz) from public, anon;

-- the deadline of a contract's stage (definer: the sender may not read the contract row)
create or replace function private.stage_deadline_for(p_contract uuid, p_sent timestamptz)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  -- a signed-in user only gets an answer for his own organization's contract (server calls have no user)
  select private.stage_deadline(c.organization_id, p_sent, c.accepted_at) from public.contracts c
  where c.id = p_contract and (auth.uid() is null or private.is_member(c.organization_id));
$$;
revoke all on function private.stage_deadline_for(uuid, timestamptz) from public, anon;
grant execute on function private.stage_deadline_for(uuid, timestamptz) to authenticated, service_role;

-- the notice time is the database's clock (signed-in users); the deadline follows it (everyone)
create or replace function private.stage_sent_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.status = 'awaiting_client' and (tg_op = 'INSERT' or old.status is distinct from 'awaiting_client' or new.sent_at is distinct from old.sent_at) then
      new.sent_at := now();
    elsif tg_op = 'UPDATE' and new.sent_at is distinct from old.sent_at then
      new.sent_at := old.sent_at;
    elsif tg_op = 'INSERT' then
      new.sent_at := null;
    end if;
    -- users never write the deadline
    if tg_op = 'INSERT' then
      new.deemed_at := null;
    else
      new.deemed_at := old.deemed_at;
    end if;
  end if;
  if new.status = 'awaiting_client' and not new.is_final and new.sent_at is not null then
    if tg_op = 'INSERT' or new.sent_at is distinct from old.sent_at or old.status is distinct from 'awaiting_client' or new.deemed_at is null then
      new.deemed_at := private.stage_deadline_for(new.contract_id, new.sent_at);
    end if;
  elsif new.status <> 'confirmed' then
    new.deemed_at := null;
  end if;
  return new;
end;
$$;

-- stages waiting now get their deadline
update public.project_stages st
set deemed_at = private.stage_deadline(st.organization_id, st.sent_at, c.accepted_at)
from public.contracts c
where c.id = st.contract_id and st.status = 'awaiting_client' and not st.is_final and st.sent_at is not null;

create or replace function public.auto_confirm_stages()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  n int := 0;
begin
  for s in
    select st.id, st.contract_id, st.payment_event, st.deemed_at
    from public.project_stages st
    join public.contracts c on c.id = st.contract_id
    where st.status = 'awaiting_client' and not st.is_final and st.deemed_at <= now()
      and c.status = 'accepted'
      -- his remarks WITHIN the period stop it: a note on this contract after the notice (on this
      -- stage or general), or a note on this stage still not resolved (sending again doesn't erase
      -- it); a note written after the deadline came too late (the receipt is dated at the deadline)
      and not exists (
        select 1 from public.client_notes cn
        where cn.contract_id = st.contract_id and cn.created_at < st.deemed_at
          and ((cn.created_at >= st.sent_at and (cn.stage_id = st.id or cn.stage_id is null))
               or (cn.stage_id = st.id and cn.status <> 'resolved')))
    for update of st skip locked
  loop
    -- its payment first, so the team's notification says whether one was requested
    if s.payment_event is not null then
      update public.contract_payments set status = 'requested'
      where contract_id = s.contract_id and due_event = s.payment_event and status = 'pending';
    end if;
    perform set_config('app.stage_payment_requested', case when s.payment_event is not null and found then 'on' else 'off' end, true);
    -- dated at the deadline: that is when it became received, whenever it is noticed
    update public.project_stages
    set status = 'confirmed', progress = 100, confirmed_at = s.deemed_at, confirmed_name = null
    where id = s.id;
    perform set_config('app.stage_payment_requested', 'off', true);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.auto_confirm_stages() from public, anon, authenticated;
grant execute on function public.auto_confirm_stages() to service_role;

-- the client page shows the deadline the database fixed
create or replace function public.portal_execution(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
begin
  if not private.portal_token_ok(p_token) or p_number is null or char_length(p_number) > 30 then
    return null;
  end if;
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null then
    return null;
  end if;
  return jsonb_build_object(
    'stages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'seq', s.seq, 'name', s.name, 'status', s.status, 'progress', s.progress, 'is_final', s.is_final,
        'report', case when s.status in ('awaiting_client', 'confirmed') then s.report end,
        'sent_at', s.sent_at, 'deemed_at', s.deemed_at, 'confirmed_at', s.confirmed_at, 'confirmed_name', s.confirmed_name,
        'photos', coalesce((select jsonb_agg(ph order by ph) from (
            select unnest(u.photos) as ph from public.progress_updates u
            where u.stage_id = s.id and u.visible_to_client order by u.created_at desc limit 4) x), '[]'::jsonb)
      ) order by s.seq)
      from public.project_stages s where s.contract_id = v_link.contract_id), '[]'::jsonb),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'photos', n.photos, 'status', n.status, 'reply', n.reply,
                                          'stage_id', n.stage_id, 'created_at', n.created_at) order by n.created_at desc)
      from public.client_notes n where n.contract_id = v_link.contract_id), '[]'::jsonb),
    'org_id', (select organization_id from public.contracts where id = v_link.contract_id),
    'contract_id', v_link.contract_id
  );
end;
$$;

-- no more hourly checks
do $do$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.unschedule('auto-confirm-stages');
    exception when others then
      raise notice 'no hourly job to remove: %', sqlerrm;
    end;
  end if;
end;
$do$;
