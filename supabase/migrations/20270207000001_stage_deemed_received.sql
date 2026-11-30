-- =============================================================================
-- A stage is taken as received 24 hours after the notice (owner, Nov 2026: «بعد ٢٤ ساعة من
-- الإخطار»). The contract's «الاستلام» clause already said a stage without notes is deemed received
-- (3 days) but nothing applied it: a client who never pressed «تأكيد الاستلام» left the stage's
-- payment pending for ever (no invoice, no reminder, staff can't request it).
--   * the notice time (project_stages.sent_at) is the database's clock: sending a stage (or sending
--     it again after a note was answered) stamps now(); staff can't write a past time.
--   * public.auto_confirm_stages() (service role; hourly through pg_cron when the extension is
--     available, the daily job and the client page as fallbacks): an awaiting stage whose notice is
--     older than the contract's period and that has no client note written after it becomes
--     confirmed (confirmed_name null = automatic) and its payment is requested, as when the client
--     confirms. The final handover always needs the client's signature.
--   * period = 24 hours; contracts the client accepted before this change keep the 3 days
--     (72 hours) their text said — private.stage_ack_hours(accepted_at), cutoff
--     private.stage_ack_cutoff() = STAGE_ACK_CUTOFF in src/lib/execution (a unit test keeps them
--     equal). Stages already waiting count their period from the cutoff, never all at once.
--   * remarks stop it: a note after the notice (on the stage or general), or an unresolved note on it.
-- Non-destructive: functions and one trigger.
-- =============================================================================

create or replace function private.stage_ack_cutoff()
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select '2026-11-30T20:00:00Z'::timestamptz;
$$;

create or replace function private.stage_ack_hours(p_accepted_at timestamptz)
returns int
language sql
immutable
set search_path = ''
as $$
  select case when p_accepted_at is not null and p_accepted_at < private.stage_ack_cutoff() then 72 else 24 end;
$$;

-- the notice time is the database's clock (signed-in users only; the server functions set their own)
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
  end if;
  return new;
end;
$$;
create trigger project_stages_sent_at before insert or update on public.project_stages
  for each row execute function private.stage_sent_at();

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
    select st.id, st.contract_id, st.payment_event
    from public.project_stages st
    join public.contracts c on c.id = st.contract_id
    where st.status = 'awaiting_client' and not st.is_final and st.sent_at is not null
      and c.status = 'accepted'
      -- the period runs from the notice, never from before this change (stages already waiting start now)
      and greatest(st.sent_at, private.stage_ack_cutoff()) <= now() - make_interval(hours => private.stage_ack_hours(c.accepted_at))
      -- his remarks stop it: any note on this contract after the notice (on this stage or general),
      -- or a note on this stage still not resolved (sending again doesn't erase it)
      and not exists (
        select 1 from public.client_notes cn
        where cn.contract_id = st.contract_id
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
    update public.project_stages
    set status = 'confirmed', progress = 100, confirmed_at = now(), confirmed_name = null
    where id = s.id;
    perform set_config('app.stage_payment_requested', 'off', true);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.auto_confirm_stages() from public, anon, authenticated;
grant execute on function public.auto_confirm_stages() to service_role;

-- the team is told whether the client confirmed or the period passed
create or replace function private.notify_on_stage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number text;
begin
  if new.status = 'confirmed' and old.status <> 'confirmed' then
    select number into v_number from public.contracts where id = new.contract_id;
    perform private.notify(new.organization_id, 'projects.view', 'stage_confirmed',
      jsonb_build_object('number', v_number, 'stage', new.name, 'final', new.is_final, 'auto', new.confirmed_name is null,
        'payment', coalesce(current_setting('app.stage_payment_requested', true), 'off') = 'on'),
      '/projects/' || v_number, 'stage:' || new.id, new.contract_id);
  end if;
  return null;
end;
$$;

-- hourly, where the database offers pg_cron (Supabase); never fails the migration without it
do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.schedule('auto-confirm-stages', '7 * * * *', 'select public.auto_confirm_stages()');
    exception when others then
      raise notice 'pg_cron not scheduled: %', sqlerrm;
    end;
  end if;
end;
$do$;
