-- =============================================================================
-- Automatic WhatsApp messages from the company's number (owner, Dec 2026: «ليه مانخلي كل شي آلي…
-- تأكد إن القوالب تغطي كامل احتياجاتنا»). Every event the client, a success partner or a
-- subcontractor should hear about queues one row in public.client_messages (service role only);
-- the app sends it as the matching approved template (src/lib/whatsapp/templates.ts). Links to the
-- client / partner / subcontractor pages are sent by the actions that issue them (the token is
-- never stored), not from here.
--   * organizations.whatsapp_auto (off by default; Settings → Company, settings.manage): nothing is
--     queued while it is off — the owner switches it on once Meta approved the templates.
--   * client_messages: contract optional (survey booked, partner / subcontractor paid), more kinds,
--     dedupe_key (one message per event, never twice).
--   * events: payment asked for (contract payment / additional works), payment late 3 / 7 / 14 /
--     30 days (public.run_client_reminders(), daily job), stage sent (with its deadline) / final
--     stage, measurement sheet sent, additional works sent, transfer receipt rejected, maintenance
--     received / closed by staff / not covered (done = the existing message), survey booked /
--     request declined (website requests), partner reward paid, subcontractor paid; receipts as
--     before.
--   * messages queued before this (they were never sent: WhatsApp wasn't connected) are dropped, so
--     switching on never sends old news.
-- Non-destructive: columns, a widened check, functions, triggers.
-- =============================================================================

alter table public.organizations add column if not exists whatsapp_auto boolean not null default false;
grant update (whatsapp_auto) on public.organizations to authenticated;

alter table public.client_messages alter column contract_id drop not null;
alter table public.client_messages drop constraint if exists client_messages_kind_check;
alter table public.client_messages add constraint client_messages_kind_check check (kind in (
  'receipt', 'maintenance_done', 'maintenance_received', 'maintenance_closed', 'maintenance_rejected',
  'payment_request', 'payment_late', 'transfer_rejected', 'stage_done', 'stage_final', 'measurement', 'addendum',
  'survey_booked', 'request_declined', 'partner_paid', 'sub_paid'));
alter table public.client_messages add column if not exists dedupe_key text check (char_length(dedupe_key) <= 200);
create unique index if not exists client_messages_dedupe on public.client_messages (organization_id, dedupe_key) where dedupe_key is not null;

-- old news never goes out
update public.client_messages set status = 'failed', last_error = 'skipped:before_auto' where status = 'queued';

-- one queued message (only while the organization sends automatically; a valid number only)
create or replace function private.message_to(p_org uuid, p_contract uuid, p_phone text, p_name text, p_kind text, p_params jsonb, p_dedupe text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_phone is null or p_phone !~ '^[0-9]{8,15}$'
     or not coalesce((select o.whatsapp_auto from public.organizations o where o.id = p_org), false) then
    return;
  end if;
  insert into public.client_messages (organization_id, contract_id, phone, kind, params, dedupe_key)
  values (p_org, p_contract, p_phone, p_kind, coalesce(p_params, '{}'::jsonb) || jsonb_build_object('name', coalesce(p_name, '')), p_dedupe)
  on conflict (organization_id, dedupe_key) where dedupe_key is not null do nothing;
end;
$$;
revoke all on function private.message_to(uuid, uuid, text, text, text, jsonb, text) from public, anon, authenticated;

-- to the contract's client (adds the contract number)
create or replace function private.message_client(p_contract uuid, p_kind text, p_params jsonb, p_dedupe text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
begin
  select ct.organization_id, ct.number, cl.phone, cl.name into c
  from public.contracts ct join public.clients cl on cl.id = ct.client_id where ct.id = p_contract;
  if c.organization_id is null then
    return;
  end if;
  perform private.message_to(c.organization_id, p_contract, c.phone, c.name, p_kind,
    coalesce(p_params, '{}'::jsonb) || jsonb_build_object('contract', c.number), p_dedupe);
end;
$$;
revoke all on function private.message_client(uuid, text, jsonb, text) from public, anon, authenticated;
-- the old three-argument callers (receipts, maintenance done) reach the new one
create or replace function private.message_client(p_contract uuid, p_kind text, p_params jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.message_client(p_contract, p_kind, p_params, null::text);
$$;
revoke all on function private.message_client(uuid, text, jsonb) from public, anon, authenticated;

-- --- a payment asked for ------------------------------------------------------
create or replace function private.wa_payment_requested()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'requested' and old.status is distinct from 'requested'
     and new.amount - coalesce(new.paid_amount, 0) > 0.005 then
    perform private.message_client(new.contract_id, 'payment_request',
      jsonb_build_object('label', new.label, 'due_event', new.due_event, 'pay_kind', new.kind, 'amount', new.amount - coalesce(new.paid_amount, 0)),
      'pay:' || new.id);
  end if;
  return null;
end;
$$;
create trigger contract_payments_wa_requested after update of status on public.contract_payments
  for each row execute function private.wa_payment_requested();

create or replace function private.wa_addendum_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- sent to the client for acceptance
  if new.status = 'sent' and old.status is distinct from 'sent' then
    perform private.message_client(new.contract_id, 'addendum',
      jsonb_build_object('number', new.number, 'title', new.title, 'amount', new.total), 'addendum:' || new.id || ':' || extract(epoch from now())::bigint);
  end if;
  -- its own payment asked for
  if new.payment_status = 'requested' and old.payment_status is distinct from 'requested'
     and new.total - coalesce(new.paid_amount, 0) > 0.005 then
    perform private.message_client(new.contract_id, 'payment_request',
      jsonb_build_object('addendum', new.number, 'title', new.title, 'amount', new.total - coalesce(new.paid_amount, 0)),
      'pay:ad:' || new.id);
  end if;
  return null;
end;
$$;
create trigger addenda_wa_events after update of status, payment_status on public.addenda
  for each row execute function private.wa_addendum_events();

-- --- a stage sent to the client (again: a new notice) ------------------------
create or replace function private.wa_stage_sent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'awaiting_client' and new.sent_at is not null
     and (old.status is distinct from 'awaiting_client' or new.sent_at is distinct from old.sent_at) then
    perform private.message_client(new.contract_id, case when new.is_final then 'stage_final' else 'stage_done' end,
      jsonb_build_object('stage', new.name, 'deemed_at', new.deemed_at,
        'accepted_at', (select c.accepted_at from public.contracts c where c.id = new.contract_id)),
      'stage:' || new.id || ':' || extract(epoch from new.sent_at)::bigint);
  end if;
  return null;
end;
$$;
create trigger project_stages_wa_sent after update of status, sent_at on public.project_stages
  for each row execute function private.wa_stage_sent();

-- --- a measurement sheet sent ------------------------------------------------
create or replace function private.wa_measurement_sent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'sent' and old.status is distinct from 'sent' then
    perform private.message_client(new.contract_id, 'measurement', jsonb_build_object('number', new.number),
      'ms:' || new.id || ':' || extract(epoch from now())::bigint);
  end if;
  return null;
end;
$$;
create trigger contract_measurements_wa_sent after update of status on public.contract_measurements
  for each row execute function private.wa_measurement_sent();

-- --- a transfer receipt the company couldn't confirm -------------------------
create or replace function private.wa_transfer_rejected()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'rejected' and old.status is distinct from 'rejected' then
    perform private.message_client(new.contract_id, 'transfer_rejected',
      jsonb_build_object('amount', new.amount, 'reason', left(coalesce(new.reject_reason, ''), 200)), 'transfer:' || new.id);
  end if;
  return null;
end;
$$;
create trigger transfer_proofs_wa_rejected after update of status on public.transfer_proofs
  for each row execute function private.wa_transfer_rejected();

-- --- maintenance: received from the client page, closed by staff, not covered -
create or replace function private.wa_maintenance_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.source = 'client' then
      perform private.message_client(new.contract_id, 'maintenance_received', jsonb_build_object('number', new.number), 'mr:in:' || new.id);
    end if;
  elsif new.status is distinct from old.status then
    if new.status = 'closed' and new.closed_by is not null and new.client_confirmed_at is null then
      perform private.message_client(new.contract_id, 'maintenance_closed', jsonb_build_object('number', new.number),
        'mr:closed:' || new.id || ':' || extract(epoch from now())::bigint);
    elsif new.status = 'rejected' then
      perform private.message_client(new.contract_id, 'maintenance_rejected', jsonb_build_object('number', new.number),
        'mr:rejected:' || new.id || ':' || extract(epoch from now())::bigint);
    end if;
  end if;
  return null;
end;
$$;
create trigger maintenance_requests_wa_events after insert or update of status on public.maintenance_requests
  for each row execute function private.wa_maintenance_events();

-- --- website requests: survey booked / declined ------------------------------
create or replace function private.wa_request_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    perform private.message_to(new.organization_id, null, new.phone, new.name, 'survey_booked',
      jsonb_build_object('date', new.visit_date, 'time', new.visit_time), 'req:ok:' || new.id);
  elsif new.status = 'rejected' and old.status is distinct from 'rejected' then
    perform private.message_to(new.organization_id, null, new.phone, new.name, 'request_declined', '{}'::jsonb, 'req:no:' || new.id);
  end if;
  return null;
end;
$$;
create trigger service_requests_wa_events after update of status on public.service_requests
  for each row execute function private.wa_request_events();

-- --- partner reward paid / subcontractor paid --------------------------------
create or replace function private.wa_partner_paid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  m record;
begin
  select mk.phone, mk.name into m from public.marketers mk where mk.id = new.marketer_id;
  perform private.message_to(new.organization_id, null, m.phone, m.name, 'partner_paid',
    jsonb_build_object('amount', new.amount, 'voucher', new.number,
      'contract', (select c.number from public.contracts c where c.id = new.contract_id)), 'pv:' || new.id);
  return null;
end;
$$;
create trigger commission_payments_wa_paid after insert on public.commission_payments
  for each row execute function private.wa_partner_paid();

create or replace function private.wa_sub_paid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
begin
  select sc.phone, sc.name, c.number as project into s
  from public.subcontractor_agreements a
  join public.subcontractors sc on sc.id = a.subcontractor_id
  join public.contracts c on c.id = a.contract_id
  where a.id = new.agreement_id;
  perform private.message_to(new.organization_id, null, s.phone, s.name, 'sub_paid',
    jsonb_build_object('amount', new.amount, 'voucher', new.number, 'project', s.project), 'sp:' || new.id);
  return null;
end;
$$;
create trigger subcontractor_payments_wa_paid after insert on public.subcontractor_payments
  for each row execute function private.wa_sub_paid();

-- --- late payments: 3, 7, 14 and 30 days after they were asked for (one message per step;
-- a payment found late for the first time gets only the step it has reached) ----------
create or replace function public.run_client_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_days int;
  v_step int;
  n int := 0;
begin
  for r in
    select p.id, p.contract_id, p.label, p.due_event, p.kind, p.amount - coalesce(p.paid_amount, 0) as left_amount,
           (p.requested_at at time zone 'Asia/Riyadh')::date as asked_on, null::text as addendum, null::text as title
    from public.contract_payments p
    join public.contracts c on c.id = p.contract_id
    join public.organizations o on o.id = c.organization_id
    where p.status = 'requested' and p.requested_at is not null and o.whatsapp_auto and c.status = 'accepted'
      and p.amount - coalesce(p.paid_amount, 0) > 0.005
    union all
    select a.id, a.contract_id, null, null, null, a.total - coalesce(a.paid_amount, 0),
           (a.accepted_at at time zone 'Asia/Riyadh')::date, a.number, a.title
    from public.addenda a
    join public.contracts c on c.id = a.contract_id
    join public.organizations o on o.id = c.organization_id
    where a.status = 'accepted' and a.payment_status = 'requested' and a.accepted_at is not null and o.whatsapp_auto
      and a.total - coalesce(a.paid_amount, 0) > 0.005
  loop
    v_days := v_today - r.asked_on;
    v_step := case when v_days >= 30 then 30 when v_days >= 14 then 14 when v_days >= 7 then 7 when v_days >= 3 then 3 end;
    continue when v_step is null;
    perform private.message_client(r.contract_id, 'payment_late',
      jsonb_strip_nulls(jsonb_build_object('label', r.label, 'due_event', r.due_event, 'pay_kind', r.kind, 'addendum', r.addendum,
        'title', r.title, 'amount', r.left_amount, 'days', v_days)),
      'late:' || r.id || ':' || v_step);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.run_client_reminders() from public, anon, authenticated;
grant execute on function public.run_client_reminders() to service_role;
