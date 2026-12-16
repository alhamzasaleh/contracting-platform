-- Piece 4d (Abdulaziz's sheet; Saleh, 16 Dec 2026): subcontractors are paid on one weekday — Thursday
-- by default. A work line is due from the later of its date and the Riyadh day it was recorded, and
-- paid on the first payday strictly after that (the week closes the day before). Payments cover his
-- lines oldest first over all his projects; what is left on a payday that passed is late. The app's
-- pure `subPayState()` (src/lib/subcontractors/payday.ts) is the same rule.

-- 1. The setting: 0 = Sunday … 6 = Saturday (as booking_settings.work_days) ------------------------
alter table public.finance_settings add column if not exists sub_payday smallint not null default 4
  check (sub_payday between 0 and 6);

create or replace function private.org_sub_payday(p_org uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select f.sub_payday from public.finance_settings f where f.organization_id = p_org), 4)::int
$$;
revoke all on function private.org_sub_payday(uuid) from public;

-- the subcontractors' pages need the weekday without finance.view (finance_settings' own read)
create or replace function public.sub_payday(p_org uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.is_member(p_org) then private.org_sub_payday(p_org) end
$$;
revoke all on function public.sub_payday(uuid) from public, anon;
grant execute on function public.sub_payday(uuid) to authenticated;

-- the first p_wd strictly after p_day
create or replace function private.next_payday(p_day date, p_wd int)
returns date
language sql
immutable
set search_path = ''
as $$
  select p_day + coalesce(nullif((p_wd - extract(dow from p_day)::int + 7) % 7, 0), 7)
$$;
revoke all on function private.next_payday(date, int) from public;

-- 2. What a subcontractor is owed on paydays up to a day, and of it what is late ---------------------
create or replace function private.sub_pay_due(p_sub uuid, p_wd int, p_today date)
returns table (due numeric, late numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with lines as (
    select w.id, w.amount, w.work_date,
           private.next_payday(greatest(w.work_date, (w.created_at at time zone 'Asia/Riyadh')::date), p_wd) as payday
    from public.subcontractor_work w
    join public.subcontractor_agreements a on a.id = w.agreement_id
    where a.subcontractor_id = p_sub
  ), paid as (
    select coalesce(sum(p.amount), 0) as v
    from public.subcontractor_payments p
    join public.subcontractor_agreements a on a.id = p.agreement_id
    where a.subcontractor_id = p_sub
  ), run as (
    select l.payday, l.amount, sum(l.amount) over (order by l.payday, l.work_date, l.id) as cum from lines l
  ), rest as (
    select r.payday, greatest(0, least(r.amount, r.cum - (select v from paid))) as v from run r
  )
  select coalesce(sum(v) filter (where payday <= p_today), 0), coalesce(sum(v) filter (where payday < p_today), 0) from rest
$$;
revoke all on function private.sub_pay_due(uuid, int, date) from public;

-- 3. One member's notification (private.notify's own body, for a list of members chosen here) -------
create or replace function private.notify_member(p_org uuid, p_user uuid, p_kind text, p_params jsonb, p_link text, p_dedupe text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_pref public.notification_preferences;
  v_phone text;
begin
  if not private.notify_kind_ok(p_org, p_user, p_kind) then
    return;
  end if;
  select * into v_pref from public.notification_preferences where organization_id = p_org and user_id = p_user and kind = p_kind;
  if v_pref.kind is null or v_pref.in_app then
    insert into public.notifications (organization_id, user_id, kind, params, link, dedupe_key)
    values (p_org, p_user, p_kind, coalesce(p_params, '{}'::jsonb), p_link, p_dedupe)
    on conflict (user_id, dedupe_key) do nothing
    returning id into v_id;
  end if;
  if v_id is null then
    return;
  end if;
  if v_pref.whatsapp then
    select p.phone into v_phone from public.profiles p where p.id = p_user;
    if v_phone ~ '^[0-9]{8,15}$' then
      insert into public.notification_deliveries (notification_id, organization_id, phone) values (v_id, p_org, v_phone);
    end if;
  end if;
  if (v_pref.kind is null or v_pref.push)
     and exists (select 1 from public.push_subscriptions s where s.user_id = p_user and s.organization_id = p_org) then
    insert into public.notification_deliveries (notification_id, organization_id, channel, user_id) values (v_id, p_org, 'push', p_user);
  end if;
end;
$$;
revoke all on function private.notify_member(uuid, uuid, text, jsonb, text, text) from public;

-- 4. The payday notice: once, at 08:00 Riyadh on the payday (the daily job), to finance.manage with
--    costs.view who see every project (the total covers them all — the rule of his page link) ---------
create or replace function public.run_sub_payday()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  o record;
  m record;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_wd int;
  v_count int;
  v_total numeric;
  v_late numeric;
  v_n int := 0;
begin
  for o in select g.id from public.organizations g loop
    v_wd := private.org_sub_payday(o.id);
    if extract(dow from v_today)::int <> v_wd then
      continue;
    end if;
    select count(*) filter (where x.due > 0.005), coalesce(sum(x.due), 0), coalesce(sum(x.late), 0)
    into v_count, v_total, v_late
    from public.subcontractors s
    cross join lateral private.sub_pay_due(s.id, v_wd, v_today) x
    where s.organization_id = o.id;
    if v_total <= 0.005 then
      continue;
    end if;
    for m in
      select ms.user_id from public.memberships ms
      where ms.organization_id = o.id and ms.status = 'active'
        and (ms.role = 'owner' or ms.project_scope = 'all')
        and 'finance.manage' = any (private.member_permissions(o.id, ms.user_id))
        and 'costs.view' = any (private.member_permissions(o.id, ms.user_id))
    loop
      perform private.notify_member(o.id, m.user_id, 'subcontractor_payday',
        jsonb_build_object('count', v_count, 'amount', round(v_total, 2), 'late', round(v_late, 2), 'day', v_today),
        '/projects/subcontractors?view=owed', 'sub_payday:' || v_today);
      v_n := v_n + 1;
    end loop;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.run_sub_payday() from public, anon, authenticated;
grant execute on function public.run_sub_payday() to service_role;

-- 5. The 7 / 14 / 30-day reminders stop: the payday notice names what is late every week (criterion 17)
create or replace function public.run_sub_due_reminders()
returns int
language sql
security definer
set search_path = ''
as $$
  select 0
$$;

-- 6. A stage payment falling due says on which payday it is paid ----------------------------------
create or replace function private.mark_sub_due(p_due uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.subcontractor_dues;
  v_work uuid;
  v_number text;
  v_sub record;
  v_left numeric;
begin
  select * into d from public.subcontractor_dues where id = p_due for update;
  if d.id is null or d.due_at is not null then
    return;
  end if;
  perform set_config('app.sub_due', 'on', true);
  insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount, note, auto)
  values (d.organization_id, d.agreement_id, (now() at time zone 'Asia/Riyadh')::date, d.percent, d.amount,
          'الدفعة ' || d.seq || ' · ' || case when d.event = 'signing' then 'عند الموافقة على العرض' else 'عند استلام العميل مرحلة ' || d.stage end, true)
  returning id into v_work;
  perform set_config('app.sub_due', '', true);
  update public.subcontractor_dues set due_at = now(), work_id = v_work where id = d.id;
  -- what is left to pay him of it (paid oldest first: an advance he already had covers it)
  select least(d.amount, greatest(
           (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = d.agreement_id)
         - (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p where p.agreement_id = d.agreement_id), 0))
  into v_left;
  if v_left <= 0.005 then
    return;
  end if;
  select c.number into v_number from public.contracts c where c.id = d.contract_id;
  select s.name, s.number into v_sub from public.subcontractor_agreements a join public.subcontractors s on s.id = a.subcontractor_id where a.id = d.agreement_id;
  -- paid on the first payday after today (piece 4d): «يُصرف الخميس …»
  perform private.notify(d.organization_id, 'finance.manage', 'subcontractor_due',
    jsonb_build_object('number', v_number, 'name', v_sub.name, 'amount', round(v_left, 2), 'seq', d.seq, 'stage', d.stage,
                       'payday', private.next_payday((now() at time zone 'Asia/Riyadh')::date, private.org_sub_payday(d.organization_id))),
    '/purchases/subcontractors?s=' || v_sub.number, 'sub_due:' || d.id, d.contract_id, 'costs.view');
end;
$$;

-- 7. The new notification kind -----------------------------------------------------------------------
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday'));
