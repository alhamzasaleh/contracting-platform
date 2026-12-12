-- Batch 10 review (Dec 2026): one order for payments, stages received in order, no request for a payment that waits.
-- Owner: «ما اقدر اغلق مرحله ويوجد مرحله سابقه لم تغلق، او دفعه الثالثه قبل ماتدفع الي قبلها».

-- 1) one total order of a contract's schedule payments: the places held by stage payments whose stage exists
--    are filled by those payments in the stages' order; every other payment keeps its place (its seq).
--    (the mixed comparison before could loop: a waits for b waits for a)
create or replace function private.payment_rank(p public.contract_payments)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  with sch as (
    select e.id, e.seq,
           (select min(s.seq) from public.project_stages s where e.due_event = 'stage' and s.contract_id = e.contract_id and s.name = e.label) as sseq
    from public.contract_payments e
    where e.contract_id = p.contract_id and e.kind = 'schedule'),
  slots as (select seq, row_number() over (order by seq) as rn from sch where sseq is not null),
  fill as (select id, row_number() over (order by sseq, seq) as rn from sch where sseq is not null)
  select coalesce((select sl.seq from fill f join slots sl on sl.rn = f.rn where f.id = p.id), p.seq)
$$;
revoke all on function private.payment_rank(public.contract_payments) from public;

-- the earliest-ranked payment before this one with something left to pay (null = nothing waits)
create or replace function private.payment_waits_for(p public.contract_payments)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select e.seq
  from public.contract_payments e
  where p.kind = 'schedule' and e.contract_id = p.contract_id and e.kind = 'schedule' and e.id <> p.id
    and e.status <> 'paid' and e.amount - coalesce(e.paid_amount, 0) > 0.005
    and private.payment_rank(e) < private.payment_rank(p)
  order by private.payment_rank(e)
  limit 1
$$;
revoke all on function private.payment_waits_for(public.contract_payments) from public;

-- 2) asked for by hand in the same order
create or replace function private.payment_request_block(p public.contract_payments)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not exists (select 1 from public.contracts c where c.id = p.contract_id and c.status = 'accepted') then 'the contract isn''t accepted'
    -- stage payments follow the client's confirmation, unless the project has no such stage
    when p.due_event = 'signing'
         or (p.due_event = 'stage' and exists (select 1 from public.project_stages s where s.contract_id = p.contract_id and s.name = p.label))
         or (p.due_event not in ('material_supply', 'custom', 'stage')
             and exists (select 1 from public.project_stages s where s.contract_id = p.contract_id and s.payment_event = p.due_event))
      then 'stage payments are requested when the client confirms the stage'
    when p.status <> 'pending' then 'already requested'
    when p.kind = 'schedule' and exists (
      select 1 from public.contract_payments e
      where e.contract_id = p.contract_id and e.kind = 'schedule' and e.id <> p.id
        and e.status = 'pending' and e.amount > 0.005 and private.payment_rank(e) < private.payment_rank(p)
    ) then 'earlier payment not requested'
  end
$$;

-- 3) the client confirms stages in order (his page offers only the first one waiting)
create or replace function public.portal_confirm_stage(p_number text, p_token text, p_stage uuid, p_name text, p_signature text, p_ip text, p_user_agent text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  s public.project_stages;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null then
    return false;
  end if;
  if p_name is null or char_length(trim(p_name)) < 2 or char_length(p_name) > 160 then
    raise exception 'invalid name' using errcode = '22023';
  end if;
  if p_signature is not null and (char_length(p_signature) > 200000 or p_signature !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$') then
    raise exception 'invalid signature' using errcode = '22023';
  end if;
  select * into s from public.project_stages where id = p_stage and contract_id = v_link.contract_id for update;
  if s.id is null or s.status <> 'awaiting_client' then
    return false;
  end if;
  -- stages are received in order: an earlier one not received yet is answered first
  if exists (select 1 from public.project_stages e where e.contract_id = s.contract_id and e.seq < s.seq and e.status <> 'confirmed') then
    raise exception 'earlier stage open' using errcode = '22023';
  end if;
  if s.is_final and p_signature is null then
    raise exception 'the final handover needs a signature' using errcode = '22023';
  end if;
  if s.is_final and exists (select 1 from public.contract_measurements m where m.contract_id = s.contract_id and m.status = 'sent') then
    raise exception 'measurement pending' using errcode = '22023';
  end if;
  update public.project_stages
  set status = 'confirmed', progress = 100, confirmed_at = now(), confirmed_name = trim(p_name),
      confirmed_ip = left(p_ip, 64), confirmed_user_agent = left(p_user_agent, 400), confirmed_signature = p_signature
  where id = s.id;
  -- §3.7: a stage done → its payment is requested
  -- (a payment linked to the stage by its name too — owner, Dec 2026)
  update public.contract_payments set status = 'requested'
  where contract_id = v_link.contract_id and status = 'pending'
    and (due_event = s.payment_event or (due_event = 'stage' and label = s.name));
  return true;
end;
$$;

-- 4) taken as received in order too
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
    order by st.contract_id, st.seq
    for update of st skip locked
  loop
    -- in order: a stage whose earlier one isn't received yet waits for it (taken on the next read)
    continue when exists (select 1 from public.project_stages e where e.contract_id = s.contract_id and e.seq < s.seq and e.status <> 'confirmed');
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

-- 5) WhatsApp asks only for the payment the client can pay now
create or replace function private.wa_payment_requested()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.contract_payments;
begin
  -- asked for → the client is told, unless an earlier payment is still to pay (he is told once it is)
  if new.status = 'requested' and old.status is distinct from 'requested'
     and new.amount - coalesce(new.paid_amount, 0) > 0.005 and private.payment_waits_for(new) is null then
    perform private.message_client(new.contract_id, 'payment_request',
      jsonb_build_object('label', new.label, 'due_event', new.due_event, 'pay_kind', new.kind, 'seq', new.seq, 'amount', new.amount - coalesce(new.paid_amount, 0)),
      'pay:' || new.id);
  end if;
  -- paid → the payments it held back that were already asked for are asked now (once: same key)
  if new.status = 'paid' and old.status is distinct from 'paid' and new.kind = 'schedule' then
    for r in select * from public.contract_payments e
             where e.contract_id = new.contract_id and e.kind = 'schedule' and e.status = 'requested' and e.id <> new.id
               and e.amount - coalesce(e.paid_amount, 0) > 0.005
             order by e.seq loop
      if private.payment_waits_for(r) is null then
        perform private.message_client(r.contract_id, 'payment_request',
          jsonb_build_object('label', r.label, 'due_event', r.due_event, 'pay_kind', r.kind, 'seq', r.seq, 'amount', r.amount - coalesce(r.paid_amount, 0)),
          'pay:' || r.id);
      end if;
    end loop;
  end if;
  return null;
end;
$$;

-- 6) late reminders to the client skip a payment that waits for an earlier one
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
    select p.id, p.contract_id, p.label, p.due_event, p.kind, p.seq, p.amount - coalesce(p.paid_amount, 0) as left_amount,
           (p.requested_at at time zone 'Asia/Riyadh')::date as asked_on, null::text as addendum, null::text as title
    from public.contract_payments p
    join public.contracts c on c.id = p.contract_id
    join public.organizations o on o.id = c.organization_id
    where p.status = 'requested' and p.requested_at is not null and o.whatsapp_auto and c.status = 'accepted'
      and p.requested_at >= o.whatsapp_auto_since
      and p.amount - coalesce(p.paid_amount, 0) > 0.005
      and not exists (select 1 from public.transfer_proofs tp where tp.payment_id = p.id and tp.status = 'pending')
      and private.payment_waits_for(p) is null
    union all
    select a.id, a.contract_id, null, null, null, null, a.total - coalesce(a.paid_amount, 0),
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
      jsonb_strip_nulls(jsonb_build_object('label', r.label, 'due_event', r.due_event, 'pay_kind', r.kind, 'seq', r.seq, 'addendum', r.addendum,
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

-- 7) staff notifications name a payment as the schedule does («الدفعة n · عند استلام مرحلة …»)
create or replace function private.notify_on_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number text;
begin
  if new.paid_amount is distinct from old.paid_amount and coalesce(new.paid_amount, 0) > coalesce(old.paid_amount, 0) then
    select number into v_number from public.contracts where id = new.contract_id;
    perform private.notify(new.organization_id, 'finance.view', 'payment_received',
      jsonb_build_object('number', v_number, 'label', private.payment_label(new), 'amount', new.paid_amount - coalesce(old.paid_amount, 0)),
      '/reports', 'paid:' || new.id || ':' || new.paid_amount, new.contract_id);
  end if;
  return null;
end;
$$;

-- 8) late payment alerts to staff: the payment's schedule name; one held back by an earlier payment isn't late itself
create or replace function public.run_daily_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  t record;
  v_count int := 0;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_act record;
  v_est_mat numeric;
  v_est_all numeric;
  v_add_mat numeric;
  v_add_all numeric;
  v_revenue numeric;
  v_ratio numeric;
  v_bucket int;
  v_expected numeric;
  v_actual numeric;
  v_cost numeric;
  v_last date;
  v_gap int;
begin
  for r in
    select p.id, p.organization_id, p.contract_id, private.payment_label(p) as label, p.amount - coalesce(p.paid_amount, 0) as left_amount, c.number,
           (v_today - (p.requested_at at time zone 'Asia/Riyadh')::date) as age
    from public.contract_payments p join public.contracts c on c.id = p.contract_id
    where p.status = 'requested' and p.requested_at is not null
      and (v_today - (p.requested_at at time zone 'Asia/Riyadh')::date) in (7, 14, 30, 60, 90)
      and private.payment_waits_for(p) is null
  loop
    perform private.notify(r.organization_id, 'finance.view', 'payment_late',
      jsonb_build_object('number', r.number, 'label', r.label, 'amount', r.left_amount, 'days', r.age),
      '/reports', 'late:' || r.id || ':' || r.age, r.contract_id);
    v_count := v_count + 1;
  end loop;

  -- addenda: their payment is requested when the client accepts
  for r in
    select a.id, a.organization_id, a.contract_id, a.number || ' — ' || a.title as label, a.total - coalesce(a.paid_amount, 0) as left_amount, c.number,
           (v_today - (a.accepted_at at time zone 'Asia/Riyadh')::date) as age
    from public.addenda a join public.contracts c on c.id = a.contract_id
    where a.status = 'accepted' and a.payment_status = 'requested' and a.accepted_at is not null
      and (v_today - (a.accepted_at at time zone 'Asia/Riyadh')::date) in (7, 14, 30, 60, 90)
  loop
    perform private.notify(r.organization_id, 'finance.view', 'payment_late',
      jsonb_build_object('number', r.number, 'label', r.label, 'amount', r.left_amount, 'days', r.age),
      '/reports', 'late:' || r.id || ':' || r.age, r.contract_id);
    v_count := v_count + 1;
  end loop;

  for r in
    select e.organization_id, e.id, e.full_name, d.kind, d.expiry, (d.expiry - v_today) as days
    from public.employees e
    cross join lateral (values ('id', e.id_expiry), ('passport', e.passport_expiry), ('insurance', e.insurance_expiry)) as d(kind, expiry)
    where e.status <> 'final_exit' and d.expiry is not null and (d.expiry - v_today) in (60, 30, 7, 0)
  loop
    perform private.notify(r.organization_id, 'hr.view', 'doc_expiry',
      jsonb_build_object('name', r.full_name, 'doc', r.kind, 'days', r.days, 'date', r.expiry), '/team/payroll', 'doc:' || r.id || ':' || r.kind || ':' || r.days);
    v_count := v_count + 1;
  end loop;

  for r in
    select a.id, a.organization_id, a.kind, a.entity, a.entity_id, a.details ->> 'number' as number
    from public.approvals a
    where a.status = 'pending' and a.created_at < now() - interval '1 day'
  loop
    select * into t from private.approval_target(r.entity, r.entity_id);
    perform private.notify(r.organization_id, 'approvals.decide', 'approval_reminder',
      jsonb_build_object('approval_id', r.id, 'kind', r.kind, 'number', r.number), t.link, 'remind:' || r.id || ':' || v_today, t.contract_id);
    v_count := v_count + 1;
  end loop;

  -- Projects under way (accepted, not handed over) + handed over, still in warranty (profit only).
  for r in
    select x.* from (
      select c.id, c.organization_id, c.number, c.total, c.start_date, c.duration_days, c.quote_id, c.quote_version, c.accepted_at,
             cl.name as client,
             c.start_date + c.duration_days + coalesce((select sum(a.extra_days) from public.addenda a where a.contract_id = c.id and a.status = 'accepted'), 0)::int as due,
             exists (select 1 from public.project_stages s where s.contract_id = c.id and s.is_final and s.status = 'confirmed') as handed
      from public.contracts c
      join public.clients cl on cl.id = c.client_id
      where c.status = 'accepted'
    ) x
    where not x.handed or private.warranty_end(x.id) >= v_today
  loop
    -- delay
    if not r.handed and v_today - r.due in (1, 7, 14, 30, 60) then
      perform private.notify(r.organization_id, 'projects.view', 'project_delay',
        jsonb_build_object('number', r.number, 'client', r.client, 'days', v_today - r.due, 'due', r.due),
        '/projects/' || r.number, 'delay:' || r.id || ':' || (v_today - r.due), r.id);
      v_count := v_count + 1;
    end if;

    -- missed visits (work started)
    if not r.handed and r.start_date <= v_today then
      select max((v.checked_in_at at time zone 'Asia/Riyadh')::date) into v_last from public.site_visits v where v.contract_id = r.id;
      v_last := greatest(coalesce(v_last, r.start_date), r.start_date);
      v_gap := v_today - v_last;
      if v_gap in (3, 7, 14) then
        perform private.notify(r.organization_id, 'projects.manage', 'missed_visit',
          jsonb_build_object('number', r.number, 'client', r.client, 'days', v_gap),
          '/projects/' || r.number, 'visit:' || r.id || ':' || v_last || ':' || v_gap, r.id);
        v_count := v_count + 1;
      end if;
    end if;

    -- costs (costs.view only): the quote's estimate + accepted addenda estimates
    select coalesce(sum((l ->> 'cost')::numeric) filter (where l ->> 'group' = 'material'), 0), coalesce(sum((l ->> 'cost')::numeric), 0)
    into v_est_mat, v_est_all
    from public.quote_versions qv
    join public.quote_version_costs qc on qc.quote_version_id = qv.id
    cross join lateral jsonb_array_elements(qc.lines) l
    where qv.quote_id = r.quote_id and qv.version = r.quote_version;
    select coalesce(sum(k.material_cost), 0), coalesce(sum(k.material_cost + k.other_cost), 0) into v_add_mat, v_add_all
    from public.addendum_costs k join public.addenda a on a.id = k.addendum_id
    where a.contract_id = r.id and a.status = 'accepted';
    v_est_mat := v_est_mat + v_add_mat;
    v_est_all := v_est_all + v_add_all;
    -- the marketer's commission is part of the expected cost (the price carries it); paid → actual
    v_est_all := v_est_all + coalesce((select k.amount from public.marketer_commissions k where k.contract_id = r.id and k.status <> 'cancelled'), 0);
    select * into v_act from private.project_actuals(r.id);

    if not r.handed and v_est_mat > 0 and v_act.materials > v_est_mat then
      v_ratio := v_act.materials / v_est_mat;
      v_bucket := case when v_ratio >= 1.5 then 150 when v_ratio >= 1.25 then 125 when v_ratio >= 1.1 then 110 else 100 end;
      perform private.notify(r.organization_id, 'costs.view', 'project_over_budget',
        jsonb_build_object('number', r.number, 'client', r.client, 'percent', round((v_ratio - 1) * 100), 'actual', round(v_act.materials, 2), 'estimated', round(v_est_mat, 2)),
        '/purchases/costs', 'budget:' || r.id || ':' || v_bucket, r.id);
      v_count := v_count + 1;
    end if;

    select r.total - coalesce((qv.client_view ->> 'vat')::numeric, 0) into v_revenue
    from public.quote_versions qv where qv.quote_id = r.quote_id and qv.version = r.quote_version;
    v_revenue := coalesce(v_revenue, r.total)
      + coalesce((select sum(a.amount) from public.addenda a where a.contract_id = r.id and a.status = 'accepted'), 0)
      -- the quantity settlement the client signed (measurement sheets), before VAT — same as the app's profit
      + coalesce((select sum(m.diff_subtotal) from public.contract_measurements m where m.contract_id = r.id and m.status = 'approved'), 0);
    v_cost := v_act.materials + v_act.subcontractors + v_act.labour + v_act.maintenance + v_act.commission;
    v_actual := v_revenue - v_cost;
    v_expected := case when v_est_all > 0 then v_revenue - v_est_all end;
    -- the profit includes in-house labour (built from salaries): costs.view and hr.view
    if v_cost > 0 and (v_actual < 0 or (v_expected is not null and v_expected > 0 and v_actual < v_expected * 0.5)) then
      perform private.notify(r.organization_id, 'costs.view', 'project_losing',
        jsonb_build_object('number', r.number, 'client', r.client, 'profit', round(v_actual, 2), 'expected', round(v_expected, 2)),
        '/purchases/costs', 'losing:' || r.id || ':' || case when v_actual < 0 then 'loss' else 'low' end, r.id, 'hr.view');
      v_count := v_count + 1;
    end if;
  end loop;

  -- success partners' rewards due and still unpaid after 7 / 14 / 30 days (finance.manage)
  for r in
    select k.id, k.organization_id, k.contract_id, round(k.amount - k.paid_amount, 2) as amount, k.paid_amount, c.number, m.name as marketer,
           (v_today - (k.due_at at time zone 'Asia/Riyadh')::date) as age
    from public.marketer_commissions k
    join public.contracts c on c.id = k.contract_id
    join public.marketers m on m.id = k.marketer_id
    where k.status = 'due' and k.due_at is not null and k.amount - k.paid_amount > 0.005
      and (v_today - (k.due_at at time zone 'Asia/Riyadh')::date) in (7, 14, 30)
  loop
    perform private.notify(r.organization_id, 'finance.manage', 'commission_due',
      jsonb_build_object('number', r.number, 'marketer', r.marketer, 'amount', r.amount, 'days', r.age),
      '/partners?k=' || r.id, 'commission_due:' || r.id || ':' || r.age || case when r.paid_amount > 0 then ':' || r.paid_amount else '' end, r.contract_id);
    v_count := v_count + 1;
  end loop;

  -- measurement sheets waiting for the client's answer 3 / 7 / 14 days (they hold the final handover)
  for r in
    select m.id, m.organization_id, m.contract_id, m.number as measurement, c.number,
           (v_today - (m.sent_at at time zone 'Asia/Riyadh')::date) as age
    from public.contract_measurements m join public.contracts c on c.id = m.contract_id
    where m.status = 'sent' and m.sent_at is not null and c.status = 'accepted'
      and (v_today - (m.sent_at at time zone 'Asia/Riyadh')::date) in (3, 7, 14)
  loop
    perform private.notify(r.organization_id, 'projects.manage', 'measurement_waiting',
      jsonb_build_object('number', r.number, 'measurement', r.measurement, 'days', r.age),
      '/projects/' || r.number || '?m=' || r.measurement, 'measurement_waiting:' || r.id || ':' || r.age, r.contract_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;
