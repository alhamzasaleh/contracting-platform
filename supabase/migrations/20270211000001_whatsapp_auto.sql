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
--   * messages queued before this (they were never sent: WhatsApp wasn't connected) are dropped —
--     client messages and staff WhatsApp alerts — so switching on never sends old news; a message
--     still queued after 3 days is dropped too, nothing goes out at night (22:00–07:00 Riyadh, it
--     waits for the morning), and switching off stops what is still queued.
--   * review (Dec 2026): late reminders from 7 days (as the app counts «late»), never while a
--     transfer receipt waits for finance, and only for payments asked for after the switch went on
--     (organizations.whatsapp_auto_since); «open the link we sent» reminders only when that link was
--     sent from the company's number (client_portal_links.wa_sent_at, stamped by the server).
--   * more events: stage taken as received, final handover (+ warranty end), warranty ending in 30
--     days, amount owed to the client after a measurement sheet / refunded, a staff reply on a
--     maintenance request, survey visits booked / moved in the app, quote / contract waiting 3 days,
--     partner reward due, subcontractor agreement recorded, salary paid, iqama / passport expiring.
-- Non-destructive: columns, a widened check, functions, triggers.
-- =============================================================================

alter table public.organizations add column if not exists whatsapp_auto boolean not null default false;
alter table public.organizations add column if not exists whatsapp_auto_since timestamptz;
grant update (whatsapp_auto) on public.organizations to authenticated;

-- when it went on: reminders never reach back to payments asked for before (database only)
create or replace function private.whatsapp_auto_since()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.whatsapp_auto and (tg_op = 'INSERT' or not coalesce(old.whatsapp_auto, false)) then
    new.whatsapp_auto_since := now();
  elsif tg_op = 'UPDATE' and current_user in ('authenticated', 'anon') then
    -- users never move it by hand
    new.whatsapp_auto_since := old.whatsapp_auto_since;
  end if;
  return new;
end;
$$;
create trigger organizations_whatsapp_auto_since before insert or update on public.organizations
  for each row execute function private.whatsapp_auto_since();

-- a page link the server sent from the company's number (only then may a reminder say «the link we sent»)
alter table public.client_portal_links add column if not exists wa_sent_at timestamptz;

alter table public.client_messages alter column contract_id drop not null;
alter table public.client_messages drop constraint if exists client_messages_kind_check;
alter table public.client_messages add constraint client_messages_kind_check check (kind in (
  'receipt', 'maintenance_done', 'maintenance_received', 'maintenance_closed', 'maintenance_rejected',
  'payment_request', 'payment_late', 'transfer_rejected', 'stage_done', 'stage_final', 'measurement', 'addendum',
  'survey_booked', 'request_declined', 'partner_paid', 'sub_paid',
  'maintenance_update', 'stage_received', 'handover_done', 'warranty_ending', 'credit_due', 'refund_paid',
  'quote_pending', 'contract_pending', 'partner_reward_due', 'sub_agreement', 'salary_paid', 'document_expiry'));
alter table public.client_messages add column if not exists dedupe_key text check (char_length(dedupe_key) <= 200);
create unique index if not exists client_messages_dedupe on public.client_messages (organization_id, dedupe_key) where dedupe_key is not null;

-- old news never goes out (client messages and staff WhatsApp alerts queued while nothing could send them)
update public.client_messages set status = 'failed', last_error = 'skipped:before_auto' where status = 'queued';
update public.notification_deliveries set status = 'failed', last_error = 'skipped:before_auto' where channel = 'whatsapp' and status = 'queued';

-- the senders' queues: only while the company sends automatically, nothing older than 3 days,
-- nothing at night (Riyadh) — a message waits for the morning
create or replace function private.wa_send_window()
returns boolean
language sql
stable
set search_path = ''
as $$
  select extract(hour from now() at time zone 'Asia/Riyadh') between 7 and 21;
$$;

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
       join public.organizations o on o.id = x.organization_id
      where x.status = 'queued' and x.attempts < 5
        and (x.claimed_until is null or x.claimed_until < now())
        and o.whatsapp_auto and x.created_at > now() - interval '3 days' and private.wa_send_window()
      order by x.created_at
      limit least(greatest(p_limit, 1), 500)
      for update of x skip locked
   )
  returning m.*
$$;
revoke all on function public.claim_client_messages(int) from public, anon, authenticated;
grant execute on function public.claim_client_messages(int) to service_role;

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
        -- staff WhatsApp alerts follow the company's switch and the same window
        and (p_channel <> 'whatsapp' or (
              coalesce((select o.whatsapp_auto from public.organizations o where o.id = x.organization_id), false)
              and x.created_at > now() - interval '3 days' and private.wa_send_window()))
      order by x.created_at
      limit least(greatest(p_limit, 1), 500)
      for update skip locked
   )
  returning d.*
$$;
revoke all on function public.claim_deliveries(text, int) from public, anon, authenticated;
grant execute on function public.claim_deliveries(text, int) to service_role;

-- one queued message (only while the organization sends automatically; a valid number only)
create or replace function private.message_to(p_org uuid, p_contract uuid, p_phone text, p_name text, p_kind text, p_params jsonb, p_dedupe text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- an international number without its leading 0 (a stored «9660 5…» is malformed, never guessed)
  if p_phone is null or p_phone !~ '^[1-9][0-9]{7,14}$' or p_phone like '9660%'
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

-- taken as received when the period passed / the final handover signed (+ the warranty's end)
create or replace function private.wa_stage_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    if new.is_final then
      perform private.message_client(new.contract_id, 'handover_done',
        jsonb_build_object('warranty_end', private.warranty_end(new.contract_id)), 'handover:' || new.contract_id);
    elsif new.confirmed_name is null then
      perform private.message_client(new.contract_id, 'stage_received', jsonb_build_object('stage', new.name), 'stage:ok:' || new.id);
    end if;
  end if;
  return null;
end;
$$;
create trigger project_stages_wa_confirmed after update of status on public.project_stages
  for each row execute function private.wa_stage_confirmed();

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

-- an amount owed to the client after a signed sheet / paid back to him
create or replace function private.wa_measurement_money()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.credit_amount, 0) > 0.005 and coalesce(old.credit_amount, 0) <= 0.005 then
    perform private.message_client(new.contract_id, 'credit_due', jsonb_build_object('number', new.number, 'amount', new.credit_amount), 'credit:' || new.id);
  end if;
  if new.refunded_at is not null and old.refunded_at is null and coalesce(new.credit_amount, 0) > 0.005 then
    perform private.message_client(new.contract_id, 'refund_paid', jsonb_build_object('amount', new.credit_amount), 'refund:' || new.id);
  end if;
  return null;
end;
$$;
create trigger contract_measurements_wa_money after update of credit_amount, refunded_at on public.contract_measurements
  for each row execute function private.wa_measurement_money();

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
  -- the staff's reply (while still open): one message per new reply text
  if tg_op = 'UPDATE' and new.status in ('open', 'in_progress') and nullif(trim(new.reply), '') is not null
     and new.reply is distinct from old.reply then
    perform private.message_client(new.contract_id, 'maintenance_update',
      jsonb_build_object('number', new.number, 'reply', left(new.reply, 300)), 'mr:reply:' || new.id || ':' || md5(new.reply));
  end if;
  return null;
end;
$$;
create trigger maintenance_requests_wa_events after insert or update of status, reply on public.maintenance_requests
  for each row execute function private.wa_maintenance_events();

-- --- website requests: survey booked / declined ------------------------------
create or replace function private.wa_request_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- confirming books the survey: the survey's own message tells him the visit (never twice)
  if new.status = 'rejected' and old.status is distinct from 'rejected' then
    perform private.message_to(new.organization_id, null, new.phone, new.name, 'request_declined', '{}'::jsonb, 'req:no:' || new.id);
  end if;
  return null;
end;
$$;
create trigger service_requests_wa_events after update of status on public.service_requests
  for each row execute function private.wa_request_events();

-- --- a survey visit booked or moved (in the app, or confirmed from a website request) -----------
create or replace function private.wa_survey_visit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cl record;
begin
  if new.visit_date is null or new.visit_date < (now() at time zone 'Asia/Riyadh')::date then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.visit_date is not distinct from old.visit_date and new.visit_time is not distinct from old.visit_time then
    return null;
  end if;
  select c.phone, c.name into cl from public.clients c where c.id = new.client_id;
  perform private.message_to(new.organization_id, null, cl.phone, cl.name, 'survey_booked',
    jsonb_build_object('date', new.visit_date, 'time', new.visit_time),
    'survey:' || new.id || ':' || new.visit_date || ':' || coalesce(new.visit_time::text, ''));
  return null;
end;
$$;
create trigger surveys_wa_visit after insert or update of visit_date, visit_time on public.surveys
  for each row execute function private.wa_survey_visit();

-- --- a success partner's reward became due -----------------------------------------------------
create or replace function private.wa_reward_due()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  m record;
begin
  if new.status = 'due' and old.status is distinct from 'due' and new.amount - coalesce(new.paid_amount, 0) > 0.005 then
    select mk.phone, mk.name into m from public.marketers mk where mk.id = new.marketer_id;
    perform private.message_to(new.organization_id, null, m.phone, m.name, 'partner_reward_due',
      jsonb_build_object('amount', new.amount - coalesce(new.paid_amount, 0),
        'contract', (select c.number from public.contracts c where c.id = new.contract_id)),
      'reward:' || new.id || ':' || coalesce(new.paid_amount, 0));
  end if;
  return null;
end;
$$;
create trigger marketer_commissions_wa_due after update of status on public.marketer_commissions
  for each row execute function private.wa_reward_due();

-- --- a subcontractor's agreement recorded on a project ----------------------------------------
create or replace function private.wa_sub_agreement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
begin
  select sc.phone, sc.name, c.number as project into s
  from public.subcontractors sc join public.contracts c on c.id = new.contract_id
  where sc.id = new.subcontractor_id;
  perform private.message_to(new.organization_id, null, s.phone, s.name, 'sub_agreement',
    jsonb_build_object('project', s.project), 'agreement:' || new.id);
  return null;
end;
$$;
create trigger subcontractor_agreements_wa_new after insert on public.subcontractor_agreements
  for each row execute function private.wa_sub_agreement();

-- --- salaries paid: each employee on his own phone ------------------------------------------
create or replace function private.wa_salary_paid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  l record;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' then
    for l in
      select pl.id, pl.net, e.phone, coalesce(e.full_name, pl.full_name) as name
      from public.payroll_lines pl join public.employees e on e.id = pl.employee_id
      where pl.run_id = new.id and pl.net > 0
    loop
      perform private.message_to(new.organization_id, null, l.phone, l.name, 'salary_paid',
        jsonb_build_object('month', new.month, 'amount', l.net), 'salary:' || l.id);
    end loop;
  end if;
  return null;
end;
$$;
create trigger payroll_runs_wa_paid after update of status on public.payroll_runs
  for each row execute function private.wa_salary_paid();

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

-- --- the daily reminders (service role, daily job) --------------------------------------------
--   * late payments: 7 / 14 / 30 days after they were asked for (as the app counts «late»), one
--     message per step (a payment found late for the first time gets only the step it reached),
--     never while a transfer receipt for it waits for finance, never for payments asked for before
--     the switch went on;
--   * a quote / contract whose page link was sent from the company's number, unanswered 3 days;
--   * the warranty ending within 30 days (once);
--   * an employee's iqama / passport expiring in 30 and in 7 days;
--   * client messages left queued more than 3 days are dropped.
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
  update public.client_messages set status = 'failed', last_error = 'expired'
  where status = 'queued' and created_at < now() - interval '3 days';

  for r in
    select p.id, p.contract_id, p.label, p.due_event, p.kind, p.amount - coalesce(p.paid_amount, 0) as left_amount,
           (p.requested_at at time zone 'Asia/Riyadh')::date as asked_on, null::text as addendum, null::text as title
    from public.contract_payments p
    join public.contracts c on c.id = p.contract_id
    join public.organizations o on o.id = c.organization_id
    where p.status = 'requested' and p.requested_at is not null and o.whatsapp_auto and c.status = 'accepted'
      and p.requested_at >= o.whatsapp_auto_since
      and p.amount - coalesce(p.paid_amount, 0) > 0.005
      and not exists (select 1 from public.transfer_proofs tp where tp.payment_id = p.id and tp.status = 'pending')
    union all
    select a.id, a.contract_id, null, null, null, a.total - coalesce(a.paid_amount, 0),
           (a.accepted_at at time zone 'Asia/Riyadh')::date, a.number, a.title
    from public.addenda a
    join public.contracts c on c.id = a.contract_id
    join public.organizations o on o.id = c.organization_id
    where a.status = 'accepted' and a.payment_status = 'requested' and a.accepted_at is not null and o.whatsapp_auto
      and a.accepted_at >= o.whatsapp_auto_since
      and a.total - coalesce(a.paid_amount, 0) > 0.005
      and not exists (select 1 from public.transfer_proofs tp where tp.addendum_id = a.id and tp.status = 'pending')
  loop
    v_days := v_today - r.asked_on;
    v_step := case when v_days >= 30 then 30 when v_days >= 14 then 14 when v_days >= 7 then 7 end;
    continue when v_step is null;
    perform private.message_client(r.contract_id, 'payment_late',
      jsonb_strip_nulls(jsonb_build_object('label', r.label, 'due_event', r.due_event, 'pay_kind', r.kind, 'addendum', r.addendum,
        'title', r.title, 'amount', r.left_amount, 'days', v_days)),
      'late:' || r.id || ':' || v_step);
    n := n + 1;
  end loop;

  -- a quote waiting 3 days for his answer (its link went out from the company's number, still valid)
  for r in
    select q.id, q.organization_id, q.number, l.id as link, cl.phone, cl.name
    from public.quotes q
    join public.client_portal_links l on l.quote_id = q.id and l.contract_id is null and l.revoked_at is null and l.expires_at > now()
    join public.clients cl on cl.id = q.client_id
    join public.organizations o on o.id = q.organization_id
    where q.status = 'issued' and q.client_decision is null and o.whatsapp_auto
      and l.wa_sent_at is not null and l.wa_sent_at <= now() - interval '3 days'
      and (q.valid_until is null or q.valid_until >= v_today)
      and not exists (select 1 from public.contracts c where c.quote_id = q.id and c.status <> 'cancelled')
  loop
    perform private.message_to(r.organization_id, null, r.phone, r.name, 'quote_pending', jsonb_build_object('number', r.number), 'qpend:' || r.link);
    n := n + 1;
  end loop;

  -- a contract sent for signature 3 days ago, not signed (its link went out from the company's number)
  for r in
    select c.id, l.id as link
    from public.contracts c
    join public.client_portal_links l on l.contract_id = c.id and l.revoked_at is null and l.expires_at > now()
    join public.organizations o on o.id = c.organization_id
    where c.status = 'sent' and o.whatsapp_auto and l.wa_sent_at is not null and l.wa_sent_at <= now() - interval '3 days'
  loop
    perform private.message_client(r.id, 'contract_pending', '{}'::jsonb, 'cpend:' || r.link);
    n := n + 1;
  end loop;

  -- the warranty ending within 30 days (once per project)
  for r in
    select c.id, private.warranty_end(c.id) as ends
    from public.contracts c
    join public.organizations o on o.id = c.organization_id
    where c.status = 'accepted' and o.whatsapp_auto
  loop
    continue when r.ends is null or r.ends < v_today or r.ends > v_today + 30;
    perform private.message_client(r.id, 'warranty_ending', jsonb_build_object('warranty_end', r.ends), 'warranty:' || r.id);
    n := n + 1;
  end loop;

  -- employees: iqama / passport expiring in 30 and in 7 days (their own phone)
  for r in
    select e.id, e.organization_id, e.phone, e.full_name, x.doc, x.expires
    from public.employees e
    join public.organizations o on o.id = e.organization_id
    cross join lateral (values ('id', e.id_expiry), ('passport', e.passport_expiry)) as x(doc, expires)
    where e.status <> 'final_exit' and o.whatsapp_auto and x.expires is not null
      and x.expires between v_today and v_today + 30
  loop
    v_step := case when r.expires - v_today <= 7 then 7 else 30 end;
    perform private.message_to(r.organization_id, null, r.phone, r.full_name, 'document_expiry',
      jsonb_build_object('doc', r.doc, 'expires', r.expires), 'doc:' || r.id || ':' || r.doc || ':' || r.expires || ':' || v_step);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.run_client_reminders() from public, anon, authenticated;
grant execute on function public.run_client_reminders() to service_role;
