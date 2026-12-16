-- Piece 4ح (Abdulaziz's sheet, Saleh's approval, Dec 2026): «مدّد الرابط 90 يوم» keeps the SAME link.
--   * public.extend_subcontractor_link(sub): the same permission as issuing one (purchases.manage + costs.view,
--     seeing every project he works on), an active subcontractor; his latest link that was never revoked —
--     live or expired, whatever its age — runs to the end of the 90th day from today (Riyadh). Never longer
--     (it doesn't add up), never shorter: already there → nothing changes, no audit row. A revoked link
--     never comes back (a leak is revoked on purpose): «no link to extend».
--   * Forwarding a warranty request to him is a movement too: his live link is extended like the others.
--   * WhatsApp messages say until when his page opens, read when SENT: public.client_message_sub_link(msg)
--     finds his live link from the message's own record (voucher / agreement / forwarded request).
--   * Staff are told 7 days before a link ends when he still has something to follow there: an active
--     agreement, a balance that isn't zero, or a forwarded request not finished (public.run_sub_link_reminders,
--     daily job). Never a message to him.
-- Non-destructive: new functions and a trigger; the notification kind lists gain one kind.

create or replace function public.extend_subcontractor_link(p_sub uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.subcontractors;
  l public.subcontractor_portal_links;
  v_end timestamptz := private.sub_link_end(now());
begin
  select * into s from public.subcontractors where id = p_sub for update;
  if s.id is null or not private.has_permission(s.organization_id, 'purchases.manage') or not private.has_permission(s.organization_id, 'costs.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- his page shows every project he works on: only someone who sees all of them may keep it open
  if exists (select 1 from public.subcontractor_agreements g where g.subcontractor_id = s.id
             and not private.can_access_contract(g.organization_id, g.contract_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not s.is_active then
    raise exception 'subcontractor inactive' using errcode = '22023';
  end if;
  select * into l from public.subcontractor_portal_links
  where subcontractor_id = s.id and revoked_at is null
  order by created_at desc limit 1
  for update;
  if l.id is null then
    raise exception 'no link to extend' using errcode = '22023';
  end if;
  if l.expires_at >= v_end then
    return jsonb_build_object('id', l.id, 'expires_at', l.expires_at, 'changed', false);
  end if;
  update public.subcontractor_portal_links set expires_at = v_end where id = l.id;
  return jsonb_build_object('id', l.id, 'expires_at', v_end, 'changed', true);
end;
$$;
revoke all on function public.extend_subcontractor_link(uuid) from public, anon;
grant execute on function public.extend_subcontractor_link(uuid) to authenticated;

-- a forwarded warranty request is a movement on his account (piece 4b's rule)
create or replace function private.sub_link_on_movement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name in ('subcontractor_agreements', 'maintenance_forwards') then
    perform private.extend_sub_link(new.subcontractor_id);
  else
    perform private.extend_sub_link((select g.subcontractor_id from public.subcontractor_agreements g where g.id = new.agreement_id));
  end if;
  return null;
end;
$$;
revoke all on function private.sub_link_on_movement() from public;

drop trigger if exists maintenance_forwards_zz_link on public.maintenance_forwards;
create trigger maintenance_forwards_zz_link after insert on public.maintenance_forwards
  for each row execute function private.sub_link_on_movement();

-- the last day his live link opens (Riyadh), null = none live
create or replace function private.sub_link_until(p_sub uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select ((max(l.expires_at) - interval '1 millisecond') at time zone 'Asia/Riyadh')::date
  from public.subcontractor_portal_links l
  where l.subcontractor_id = p_sub and l.revoked_at is null and l.expires_at > now()
$$;
revoke all on function private.sub_link_until(uuid) from public;

-- read when the message is sent (the sender, service role): the subcontractor the message is about, from
-- its own record (dedupe key), and the last day his live link opens. found = false: not a message of his.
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
  if m.id is null or m.kind not in ('sub_paid', 'sub_agreement', 'sub_warranty') then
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
    elsif m.kind = 'sub_agreement' then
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

-- the page itself says until when its link opens
create or replace function public.subcontractor_portal_link_until(p_number text, p_token text)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select ((l.expires_at - interval '1 millisecond') at time zone 'Asia/Riyadh')::date
  from private.subcontractor_link(p_number, p_token) l
  where l.id is not null
$$;
revoke all on function public.subcontractor_portal_link_until(text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_link_until(text, text) to service_role;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring'));

-- 7 days before his link's last day, once per link and day, when he still has something to follow there;
-- told to whoever may extend it (purchases.manage + costs.view, seeing every project of his)
create or replace function public.run_sub_link_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  m record;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_n int := 0;
begin
  for r in
    select l.id as link_id, s.id as sub, s.organization_id as org, s.name, s.number,
           ((l.expires_at - interval '1 millisecond') at time zone 'Asia/Riyadh')::date as last_day
    from public.subcontractor_portal_links l
    join public.subcontractors s on s.id = l.subcontractor_id
    where l.revoked_at is null and l.expires_at > now() and s.is_active
      and ((l.expires_at - interval '1 millisecond') at time zone 'Asia/Riyadh')::date between v_today and v_today + 7
      and (
        exists (select 1 from public.subcontractor_agreements g where g.subcontractor_id = s.id and g.status = 'active')
        or exists (select 1 from public.maintenance_forwards f where f.subcontractor_id = s.id and f.status in ('sent', 'accepted'))
        or abs(
             coalesce((select sum(w.amount) from public.subcontractor_work w join public.subcontractor_agreements g on g.id = w.agreement_id where g.subcontractor_id = s.id), 0)
           - coalesce((select sum(p.amount) from public.subcontractor_payments p join public.subcontractor_agreements g on g.id = p.agreement_id where g.subcontractor_id = s.id), 0)
           - private.sub_backcharged(s.id)) > 0.005
      )
  loop
    for m in
      select ms.user_id from public.memberships ms
      where ms.organization_id = r.org and ms.status = 'active'
        and 'purchases.manage' = any (private.member_permissions(r.org, ms.user_id))
        and 'costs.view' = any (private.member_permissions(r.org, ms.user_id))
        and not exists (select 1 from public.subcontractor_agreements g where g.subcontractor_id = r.sub
                        and not private.member_can_access(r.org, ms.user_id, g.contract_id))
    loop
      perform private.notify_member(r.org, m.user_id, 'sub_link_expiring',
        jsonb_build_object('name', r.name, 'number', r.number, 'day', r.last_day),
        '/projects/subcontractors/' || r.number, 'sub_link_expiring:' || r.link_id || ':' || r.last_day);
      v_n := v_n + 1;
    end loop;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.run_sub_link_reminders() from public, anon, authenticated;
grant execute on function public.run_sub_link_reminders() to service_role;
