-- A contract without a warranty (warranty_months = 0, owner Dec 2026: «if there is no warranty,
-- don't mention the warranty at all»). Non-destructive: functions only.
--
-- * there is no warranty end → no maintenance requests from the client page, no «warranty
--   ending» reminder, no warranty in the handover message (that message isn't sent: the client
--   has just signed the handover on his page), and `contract_warranties` gives it a null warranty end (the maintenance page leaves it out);
-- * the client page still needs an end: 90 days after the final handover (his invoices,
--   receipts and certificate), and before handover the planned end + 30 days + 90 days.

create or replace function private.warranty_end(p_contract uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select case when c.warranty_months > 0
    then ((private.handover_at(p_contract) at time zone 'Asia/Riyadh')::date + make_interval(months => c.warranty_months))::date
  end
  from public.contracts c where c.id = p_contract;
$$;

-- the last day the client page stays open once the project is handed over: the warranty's end,
-- or 90 days after the handover when there is no warranty; null before the handover
create or replace function private.page_end(p_contract uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select case when c.warranty_months > 0 then private.warranty_end(c.id)
    else ((private.handover_at(c.id) at time zone 'Asia/Riyadh')::date + 90)
  end
  from public.contracts c where c.id = p_contract;
$$;
revoke all on function private.page_end(uuid) from public, anon, authenticated;

-- a contract that isn't handed over: start + duration + accepted addenda days + 30 days + warranty
-- (no warranty → 90 days)
create or replace function private.portal_planned_expiry(p_contract uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select ((c.start_date + c.duration_days
           + coalesce((select sum(a.extra_days) from public.addenda a where a.contract_id = c.id and a.status = 'accepted'), 0)::int
           + 30 + case when c.warranty_months > 0 then make_interval(months => c.warranty_months) else interval '90 days' end)::date)::timestamp at time zone 'Asia/Riyadh'
  from public.contracts c where c.id = p_contract
$$;

create or replace function private.portal_link_floor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v_end date;
  v_valid date;
begin
  if new.contract_id is null then
    if new.quote_id is not null then
      select q.valid_until into v_valid from public.quotes q where q.id = new.quote_id;
      new.expires_at := greatest(new.expires_at, private.quote_link_expiry(v_valid));
    end if;
    return new;
  end if;
  select * into c from public.contracts where id = new.contract_id;
  if c.id is null then
    return new;
  end if;
  v_end := private.page_end(c.id);
  if v_end is not null then
    if v_end < (now() at time zone 'Asia/Riyadh')::date then
      raise exception 'warranty_ended' using errcode = 'P0001', hint = 'the client page is closed (warranty ended / 90 days after handover)';
    end if;
    new.expires_at := (v_end + 1)::timestamp at time zone 'Asia/Riyadh';
    return new;
  end if;
  new.expires_at := greatest(new.expires_at, private.portal_planned_expiry(c.id));
  return new;
end;
$$;

create or replace function private.extend_link_on_handover()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_end date;
begin
  if new.is_final and new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    v_end := private.page_end(new.contract_id);
    if v_end is not null then
      update public.client_portal_links
      set expires_at = ((v_end + 1)::timestamp at time zone 'Asia/Riyadh')
      where contract_id = new.contract_id and revoked_at is null;
    end if;
  end if;
  return null;
end;
$$;

-- the final handover's message names the warranty's end: none without a warranty
create or replace function private.wa_stage_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_end date;
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    if new.is_final then
      v_end := private.warranty_end(new.contract_id);
      if v_end is not null then
        perform private.message_client(new.contract_id, 'handover_done',
          jsonb_build_object('warranty_end', v_end), 'handover:' || new.contract_id);
      end if;
    elsif new.confirmed_name is null then
      perform private.message_client(new.contract_id, 'stage_received', jsonb_build_object('stage', new.name), 'stage:ok:' || new.id);
    end if;
  end if;
  return null;
end;
$$;
