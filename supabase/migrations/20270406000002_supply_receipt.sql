-- «توريد فقط», piece B: the delivery & receipt (Saleh, 17 Dec 2026: «يتم إثبات التسليم والاستلام
-- والدفع»; Abdulaziz's sheet 2د). A supply-only order's one stage is sent to the client when the
-- items reach the site (a photo at least — checked by the app's saveProgress); the client confirms
-- receipt with his signature on his page, or it is deemed received two working days after the
-- notice when he wrote no remark — the one final stage taken as received by itself (the final
-- handover of an installation still needs his signature). No site-visit alerts: nobody works there.

-- 1. Deemed received: the final stage too, on a supply-only order ---------------------------------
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
    select st.id, st.contract_id, st.seq, st.name, st.payment_event, st.deemed_at
    from public.project_stages st
    join public.contracts c on c.id = st.contract_id
    where st.status = 'awaiting_client' and (not st.is_final or c.supply_only) and st.deemed_at <= now()
      and c.status = 'accepted'
      -- his remarks WITHIN the period stop it: a note on this contract after the notice (on this
      -- stage or general), or a note on this stage still not resolved (sending again doesn't erase
      -- it); a note written after the deadline came too late (the receipt is dated at the deadline)
      and not exists (
        select 1 from public.client_notes cn
        where cn.contract_id = st.contract_id and cn.created_at < st.deemed_at
          and ((cn.created_at >= st.sent_at and (cn.stage_id = st.id or cn.stage_id is null))
               or (cn.stage_id = st.id and cn.status <> 'resolved')))
    order by st.contract_id, st.seq
    for update of st skip locked
  loop
    -- in order: a stage whose earlier one isn't received yet waits for it (taken on the next read)
    continue when exists (select 1 from public.project_stages e where e.contract_id = s.contract_id and e.seq < s.seq and e.status <> 'confirmed');
    -- an earlier stage received in this run gave it a new deadline (private.stage_release_next)
    continue when (select st2.deemed_at from public.project_stages st2 where st2.id = s.id) > now();
    -- its payment first, so the team's notification says whether one was requested
    update public.contract_payments set status = 'requested'
    where contract_id = s.contract_id and status = 'pending'
      and (due_event = s.payment_event or (due_event = 'stage' and label = s.name));
    perform set_config('app.stage_payment_requested', case when found then 'on' else 'off' end, true);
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


-- 1b. The deadline is set for a supply-only order's one (final) stage too --------------------------
create or replace function private.is_supply_only(p_contract uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select c.supply_only from public.contracts c where c.id = p_contract), false)
$$;
revoke all on function private.is_supply_only(uuid) from public, anon;
grant execute on function private.is_supply_only(uuid) to authenticated, service_role;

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
  if new.status = 'awaiting_client' and (not new.is_final or private.is_supply_only(new.contract_id)) and new.sent_at is not null then
    if tg_op = 'INSERT' or new.sent_at is distinct from old.sent_at or old.status is distinct from 'awaiting_client' or new.deemed_at is null then
      new.deemed_at := private.stage_deadline_for(new.contract_id, new.sent_at);
    end if;
  elsif new.status <> 'confirmed' then
    new.deemed_at := null;
  end if;
  return new;
end;
$$;

-- 2. WhatsApp: the delivery, its receipt and its deemed receipt are said as such -----------------
create or replace function private.wa_stage_sent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
begin
  if new.status = 'awaiting_client' and new.sent_at is not null
     and (old.status is distinct from 'awaiting_client' or new.sent_at is distinct from old.sent_at) then
    select * into c from public.contracts where id = new.contract_id;
    perform private.message_client(new.contract_id, case when new.is_final then 'stage_final' else 'stage_done' end,
      jsonb_build_object('stage', new.name, 'deemed_at', new.deemed_at, 'accepted_at', c.accepted_at)
        || case when c.supply_only then jsonb_build_object('supply', true) else '{}'::jsonb end,
      'stage:' || new.id || ':' || extract(epoch from new.sent_at)::bigint);
  end if;
  return null;
end;
$$;

create or replace function private.wa_stage_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_end date;
  v_supply boolean;
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    if new.is_final then
      -- without a warranty the message (template lcp_handover_final) names none; a supply-only
      -- order says the items were received (or deemed received: no signature)
      v_end := private.warranty_end(new.contract_id);
      select c.supply_only into v_supply from public.contracts c where c.id = new.contract_id;
      perform private.message_client(new.contract_id, 'handover_done',
        jsonb_build_object('warranty_end', v_end)
          || case when v_supply then jsonb_build_object('supply', true, 'deemed', new.confirmed_name is null) else '{}'::jsonb end,
        'handover:' || new.contract_id);
    elsif new.confirmed_name is null then
      perform private.message_client(new.contract_id, 'stage_received', jsonb_build_object('stage', new.name), 'stage:ok:' || new.id);
    end if;
  end if;
  return null;
end;
$$;

-- 3. No «no site visit» alert on a supply-only order (nobody works on site) ----------------------
create or replace function private.notification_supply_skip()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'missed_visit' and new.dedupe_key ~ '^visit:[0-9a-f-]{36}:'
     and exists (select 1 from public.contracts c where c.id = substring(new.dedupe_key from 7 for 36)::uuid and c.supply_only) then
    return null;
  end if;
  return new;
end;
$$;
revoke all on function private.notification_supply_skip() from public, anon, authenticated;
drop trigger if exists notifications_supply_skip on public.notifications;
create trigger notifications_supply_skip before insert on public.notifications
  for each row execute function private.notification_supply_skip();

-- 4. Pages read whether an order is supply only (a field supervisor reads contracts only here) ----
drop function public.project_contracts(uuid, text);
create or replace function public.project_contracts(p_org uuid, p_number text default null)
returns table (id uuid, number text, status text, client_id uuid, client_number text, client_name text, client_phone text,
               client_city text, client_district text, client_location_url text, service text, project_type text,
               start_date date, duration_days integer, warranty_months integer, accepted_at timestamptz, created_at timestamptz,
               title text, site_city text, site_district text, extra_days integer, supply_only boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.number, c.status, c.client_id,
         case when private.has_permission(p_org, 'clients.view') then cl.number end,
         cl.name, cl.phone, cl.city, cl.district, cl.location_url,
         c.service, c.project_type, c.start_date, c.duration_days, c.warranty_months, c.accepted_at, c.created_at,
         c.title, c.site_city, c.site_district,
         coalesce((select sum(a.extra_days) from public.addenda a where a.contract_id = c.id and a.status = 'accepted'), 0)::integer,
         c.supply_only
  from public.contracts c
  join public.clients cl on cl.id = c.client_id
  where c.organization_id = p_org
    and (p_number is null or c.number = p_number)
    and private.sees_contract(p_org, c.id, c.status)
  order by c.start_date desc nulls last, c.created_at desc;
$$;
revoke all on function public.project_contracts(uuid, text) from public, anon;
grant execute on function public.project_contracts(uuid, text) to authenticated, service_role;

-- 5. The delivery & receipt record lists what was delivered, without prices: whoever sees the project
--    (projects.view + its access — the field supervisor too, he records the delivery) reads the items
create or replace function public.project_supply_items(p_contract uuid)
returns table (name text, model text, brand text, unit text, qty numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v_view jsonb;
begin
  select * into c from public.contracts where id = p_contract;
  if c.id is null or not private.can_access_contract(c.organization_id, c.id)
     or not (private.has_permission(c.organization_id, 'quotes.view')
             or (c.status = 'accepted' and private.has_permission(c.organization_id, 'projects.view'))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not c.supply_only then
    return;
  end if;
  select v.client_view into v_view from public.quote_versions v where v.quote_id = c.quote_id and v.version = c.quote_version;
  return query
    select i ->> 'name', nullif(i ->> 'model', ''), nullif(i ->> 'brand', ''), i ->> 'unit', (i ->> 'qty')::numeric
    from jsonb_array_elements(case when jsonb_typeof(v_view -> 'items') = 'array' then v_view -> 'items' else '[]'::jsonb end) with ordinality as x (i, o)
    order by o;
end;
$$;
revoke all on function public.project_supply_items(uuid) from public, anon;
grant execute on function public.project_supply_items(uuid) to authenticated, service_role;

-- (the photo the delivery is sent with is checked by saveProgress: the stage is written before its
-- update, so the database can't see it yet when the stage goes to the client)
