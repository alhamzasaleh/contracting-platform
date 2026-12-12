-- Batch 10, second correctness review (Dec 2026).

-- 1) a sheet is decided by the rule in force: send_measurement recounts it first (a draft saved under the
--    old rule kept figures where fewer m² lowered the total)

create or replace function public.send_measurement(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.contract_measurements;
  v_lines jsonb;
begin
  select * into m from public.contract_measurements where id = p_id for update;
  if m.id is null or not private.has_permission(m.organization_id, 'projects.manage')
     or not (private.has_permission(m.organization_id, 'quotes.view') or private.has_permission(m.organization_id, 'finance.view'))
     or not private.can_access_contract(m.organization_id, m.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if m.status not in ('draft', 'objected') then
    raise exception 'already sent' using errcode = '22023';
  end if;
  -- recount with today's rule before deciding (the fill trigger runs while it is a draft / objected)
  update public.contract_measurements set lines = lines where id = m.id;
  select * into m from public.contract_measurements where id = m.id;
  if jsonb_array_length(m.lines) = 0 then
    raise exception 'empty measurement' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contracts c where c.id = m.contract_id and c.status = 'accepted') then
    raise exception 'the contract isn''t accepted' using errcode = '22023';
  end if;
  if m.diff_total <= 0 then
    update public.contract_measurements
    set status = 'approved', sent_at = now(), sent_by = auth.uid(), sent_snapshot = null,
        client_decided_at = null, client_name = null, client_note = null, client_ip = null, client_user_agent = null, client_signature = null
    where id = m.id;
    -- no money moves; per-m² subcontractor agreements are still flagged when the real m² differ
    perform private.apply_measurement(m.id);
    return;
  end if;
  select coalesce(jsonb_agg(case when (l ->> 'diff_area')::numeric < 0
           then l || jsonb_build_object('measured_area', l -> 'agreed_area', 'diff_area', 0, 'diff_amount', 0) else l end), '[]'::jsonb)
  into v_lines from jsonb_array_elements(m.lines) l;
  update public.contract_measurements
  set status = 'sent', sent_at = now(), sent_by = auth.uid(),
      client_decided_at = null, client_name = null, client_note = null, client_ip = null, client_user_agent = null, client_signature = null,
      sent_snapshot = jsonb_build_object('lines', v_lines, 'notes', m.notes, 'photos', to_jsonb(m.photos),
                                         'diff_subtotal', m.diff_subtotal, 'diff_vat', m.diff_vat, 'diff_total', m.diff_total)
  where id = m.id;
end;
$$;


-- existing drafts / objected sheets: recounted now
update public.contract_measurements set lines = lines where status in ('draft', 'objected');

-- sheets sent before the rule and not answered yet: recounted by it; nothing above the contract →
-- approved internally (as send_measurement does now), else the client's copy shows the new figures
do $$
declare
  r record;
  b jsonb;
  v_lines jsonb;
  v_sum numeric;
  v_sub numeric;
  v_vat numeric;
begin
  for r in select * from public.contract_measurements where status = 'sent' for update loop
    b := private.contract_measure_basis(r.contract_id);
    select coalesce(jsonb_agg(l || jsonb_build_object('diff_amount', round(greatest((l ->> 'diff_area')::numeric, 0) * (l ->> 'price_per_m2')::numeric, 2))), '[]'::jsonb),
           coalesce(sum(round(greatest((l ->> 'diff_area')::numeric, 0) * (l ->> 'price_per_m2')::numeric, 2)), 0)
    into v_lines, v_sum from jsonb_array_elements(r.lines) l;
    v_sub := round(v_sum * (1 - least(100, greatest(0, coalesce((b ->> 'discount_percent')::numeric, 0))) / 100), 2);
    v_vat := round(v_sub * greatest(0, coalesce((b ->> 'vat_percent')::numeric, 0)) / 100, 2);
    if v_sub + v_vat <= 0 then
      update public.contract_measurements
      set lines = v_lines, diff_subtotal = v_sub, diff_vat = v_vat, diff_total = v_sub + v_vat, status = 'approved', sent_snapshot = null
      where id = r.id;
      perform private.apply_measurement(r.id);
    else
      update public.contract_measurements
      set lines = v_lines, diff_subtotal = v_sub, diff_vat = v_vat, diff_total = v_sub + v_vat,
          sent_snapshot = jsonb_build_object('lines',
            (select coalesce(jsonb_agg(case when (l ->> 'diff_area')::numeric < 0
               then l || jsonb_build_object('measured_area', l -> 'agreed_area', 'diff_area', 0, 'diff_amount', 0) else l end), '[]'::jsonb)
             from jsonb_array_elements(v_lines) l),
            'notes', r.notes, 'photos', to_jsonb(r.photos), 'diff_subtotal', v_sub, 'diff_vat', v_vat, 'diff_total', v_sub + v_vat)
      where id = r.id;
    end if;
  end loop;
end;
$$;

-- 2) a stage held back by an earlier one: once that one is received, its two working days start again from
--    then (his remarks in between count), never a deadline already gone
create or replace function private.stage_release_next()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    update public.project_stages st
    set deemed_at = private.stage_deadline_for(st.contract_id, now())
    where st.contract_id = new.contract_id and st.seq > new.seq and st.status = 'awaiting_client'
      and not st.is_final and st.deemed_at is not null and st.deemed_at <= now()
      and not exists (select 1 from public.project_stages e where e.contract_id = st.contract_id and e.seq < st.seq and e.id <> new.id and e.status <> 'confirmed');
  end if;
  return null;
end;
$$;
revoke all on function private.stage_release_next() from public;
drop trigger if exists project_stages_release_next on public.project_stages;
create trigger project_stages_release_next after update of status on public.project_stages
  for each row execute function private.stage_release_next();

-- 3) a payment is late from when it could be paid: asked for, and every payment before it paid
create or replace function private.payment_late_from(p public.contract_payments)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(p.requested_at, (
    select max(e.paid_at) from public.contract_payments e
    where p.kind = 'schedule' and e.contract_id = p.contract_id and e.kind = 'schedule' and e.id <> p.id
      and e.status = 'paid' and private.payment_rank(e) < private.payment_rank(p)))
$$;
revoke all on function private.payment_late_from(public.contract_payments) from public;

-- 2b) the automatic receipt reads the deadline again (an earlier stage received in the same run moves it)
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

-- 3b) the client's late reminders count from then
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
           (private.payment_late_from(p) at time zone 'Asia/Riyadh')::date as asked_on, null::text as addendum, null::text as title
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

-- 3c) and staff's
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
           (v_today - (private.payment_late_from(p) at time zone 'Asia/Riyadh')::date) as age
    from public.contract_payments p join public.contracts c on c.id = p.contract_id
    where p.status = 'requested' and p.requested_at is not null
      and (v_today - (private.payment_late_from(p) at time zone 'Asia/Riyadh')::date) in (7, 14, 30, 60, 90)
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

-- 4) no lost request when a payment is recorded while the next one is asked for
create or replace function private.wa_payment_requested()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.contract_payments;
begin
  -- one at a time per contract: a payment recorded while the next one is asked for can't both miss it
  if (new.status = 'requested' and old.status is distinct from 'requested') or (new.status = 'paid' and old.status is distinct from 'paid') then
    perform 1 from public.contracts where id = new.contract_id for update;
  end if;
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

-- 3d) screens count lateness the same way: the day each requested schedule payment became payable
create or replace function public.payments_late_from(p_org uuid, p_contract uuid default null)
returns table (payment_id uuid, late_from timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, private.payment_late_from(p)
  from public.contract_payments p
  where p.organization_id = p_org and (p_contract is null or p.contract_id = p_contract)
    and p.status = 'requested' and p.kind = 'schedule'
    and (private.has_permission(p_org, 'finance.view') or private.has_permission(p_org, 'quotes.view'))
    and private.can_access_contract(p_org, p.contract_id)
$$;
revoke all on function public.payments_late_from(uuid, uuid) from public, anon;
grant execute on function public.payments_late_from(uuid, uuid) to authenticated, service_role;
