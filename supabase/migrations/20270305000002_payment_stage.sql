-- Owner, Dec 2026: «الدفعات يجب ان ربط بالمراحل، كل دفعه تربط بمرحله» — choice «التوقيع + مراحل الخدمة».
-- A contract payment may fall due on one of the project's stages: due_event = 'stage' and label = the
-- stage's name (so every text that names the payment — contract, invoice, WhatsApp, client page — names
-- the stage). The client's receipt of that stage (or its deemed receipt) requests the payment, as the
-- stage events do. Older events stay valid for older contracts. Non-destructive.

alter table public.contract_payments drop constraint if exists contract_payments_due_event_check;
alter table public.contract_payments add constraint contract_payments_due_event_check
  check (due_event in ('signing', 'material_supply', 'board_closing', 'primer_done', 'handover', 'custom', 'stage'));

-- the stages of a (non-items) service, in order, with the payment events matched by name: the service's
-- own stages, else the four defaults. One rule for the projects' stages and the contract editor's choices.
create or replace function private.service_template(p_org uuid, p_service text)
returns table (seq int, name text, payment_event text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := case p_service when 'gypsum' then 'gypsum' when 'interior' then 'interior-paint' else 'exterior-paint' end;
begin
  return query
  select (row_number() over (order by ss.sort_order, ss.created_at))::int, ss.name_ar,
         case
           when ss.kind = 'handover' then 'handover'
           when p_service = 'gypsum' and ss.name_ar like '%الألواح%' then 'board_closing'
           when ss.name_ar like '%الأساس%' then 'primer_done'
         end
  from public.service_stages ss
  join public.services s on s.id = ss.service_id
  where s.organization_id = p_org and s.code = v_code;
  if not found then
    return query
    select d.seq, d.name, d.ev
    from (values (1, 'تجهيز الموقع', null::text), (2, 'التنفيذ', null), (3, 'التشطيب', null), (4, 'التنظيف والتسليم', 'handover')) as d(seq, name, ev);
  end if;
end;
$$;
revoke all on function private.service_template(uuid, text) from public;

-- the contract editor's «تستحق عند»: the stages a contract of this service will have, in order,
-- with the payment event each one used to carry (the editor's default schedule picks those)
create or replace function public.service_stage_names(p_org uuid, p_service text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.has_permission(p_org, 'quotes.manage') and p_service in ('gypsum', 'interior', 'exterior')
    then (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'event', t.payment_event) order by t.seq), '[]'::jsonb)
          from private.service_template(p_org, p_service) t)
    else '[]'::jsonb end
$$;
revoke all on function public.service_stage_names(uuid, text) from public, anon;
grant execute on function public.service_stage_names(uuid, text) to authenticated, service_role;

create or replace function private.stage_template(p_contract uuid)
returns table (seq int, name text, payment_event text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v_service uuid;
begin
  select * into c from public.contracts where id = p_contract;
  if c.id is null then
    return;
  end if;
  if c.service = 'items' then
    select q.service_id into v_service from public.quotes q where q.id = c.quote_id;
    return query
    select (row_number() over (order by ss.sort_order, ss.created_at))::int, ss.name_ar,
           case
             when ss.kind = 'handover' then 'handover'
             when ss.name_ar like '%توريد%' then 'material_supply'
           end
    from public.service_stages ss
    where ss.service_id = v_service and ss.organization_id = c.organization_id;
    if not found then
      return query
      select d.seq, d.name, d.ev
      from (values (1, 'توريد الأجهزة', 'material_supply'::text), (2, 'التمديد والتركيب', null), (3, 'البرمجة والتشغيل', null), (4, 'التسليم', 'handover')) as d(seq, name, ev);
    end if;
    return;
  end if;
  return query select * from private.service_template(c.organization_id, c.service);
end;
$$;

create or replace function public.save_contract_schedule(p_contract uuid, p_start date, p_duration int, p_warranty int, p_notes text, p_payments jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v_n int;
  v_sum numeric;
  v_paid numeric := 0;
  v_amount numeric;
  r record;
begin
  select * into c from public.contracts where id = p_contract for update;
  if c.id is null or not private.has_permission(c.organization_id, 'quotes.manage')
     or not private.can_access_contract(c.organization_id, c.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if c.status not in ('draft', 'sent') then
    raise exception 'the contract is locked (accepted or cancelled)' using errcode = '42501';
  end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' then
    raise exception 'invalid payment schedule' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_payments);
  if v_n < 1 or v_n > 12 or exists (
       select 1 from jsonb_array_elements(p_payments) e
       where jsonb_typeof(e) <> 'object'
          or jsonb_typeof(e -> 'percent') is distinct from 'number'
          or jsonb_typeof(e -> 'label') is distinct from 'string'
          or char_length(trim(e ->> 'label')) not between 1 and 120
          or (e ->> 'percent')::numeric <= 0 or (e ->> 'percent')::numeric > 100
          or coalesce(e ->> 'due_event', '') not in ('signing', 'material_supply', 'board_closing', 'primer_done', 'handover', 'custom', 'stage')) then
    raise exception 'invalid payment schedule' using errcode = '22023';
  end if;
  -- a payment on a stage names one of the stages this contract will have, in their order (owner, Dec 2026)
  if exists (
       select 1 from jsonb_array_elements(p_payments) e
       where e ->> 'due_event' = 'stage'
         and not exists (select 1 from private.stage_template(c.id) t where t.name = trim(e ->> 'label'))) then
    raise exception 'invalid payment schedule: unknown stage' using errcode = '22023';
  end if;
  if exists (
       select 1
       from (select (select min(t.seq) from private.stage_template(c.id) t where t.name = trim(x.e ->> 'label')) as st, x.ord
             from jsonb_array_elements(p_payments) with ordinality as x(e, ord) where x.e ->> 'due_event' = 'stage') a
       join (select (select min(t.seq) from private.stage_template(c.id) t where t.name = trim(x.e ->> 'label')) as st, x.ord
             from jsonb_array_elements(p_payments) with ordinality as x(e, ord) where x.e ->> 'due_event' = 'stage') b
         on b.ord > a.ord and b.st <= a.st) then
    raise exception 'invalid payment schedule: stages out of order' using errcode = '22023';
  end if;
  -- the signing payment comes first: one after another payment would wait for it (payments are recorded in order)
  if exists (
       select 1 from jsonb_array_elements(p_payments) with ordinality as x(e, ord)
       where x.e ->> 'due_event' = 'signing'
         and exists (select 1 from jsonb_array_elements(p_payments) with ordinality as y(e, ord) where y.ord < x.ord and y.e ->> 'due_event' <> 'signing')) then
    raise exception 'invalid payment schedule: signing first' using errcode = '22023';
  end if;
  select round(sum((e ->> 'percent')::numeric), 2) into v_sum from jsonb_array_elements(p_payments) e;
  if abs(v_sum - 100) >= 0.01 then
    raise exception 'invalid payment schedule: percentages must total 100 (%)', v_sum using errcode = '22023';
  end if;

  update public.contracts
  set start_date = p_start, duration_days = p_duration, warranty_months = p_warranty, notes = nullif(trim(p_notes), '')
  where id = c.id;

  delete from public.contract_payments where contract_id = c.id;
  for r in select e, ord::int as seq from jsonb_array_elements(p_payments) with ordinality as x(e, ord) order by ord loop
    if r.seq = v_n then
      v_amount := round(c.total - v_paid, 2);
    else
      v_amount := round(c.total * (r.e ->> 'percent')::numeric / 100, 2);
      v_paid := v_paid + v_amount;
    end if;
    insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event)
    values (c.organization_id, c.id, r.seq, trim(r.e ->> 'label'), (r.e ->> 'percent')::numeric, greatest(v_amount, 0), r.e ->> 'due_event');
  end loop;
end;
$$;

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
    select st.id, st.contract_id, st.name, st.payment_event, st.deemed_at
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
      where e.contract_id = p.contract_id and e.kind = 'schedule' and e.seq < p.seq
        and e.status = 'pending' and e.amount > 0.005
    ) then 'earlier payment not requested'
  end
$$;

create or replace function public.project_stage_sync(p_contract uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v_template text[];
  v_tkey text[];
  v_own text[];
begin
  select * into c from public.contracts where id = p_contract;
  if c.id is null or not private.has_permission(c.organization_id, 'projects.view') or not private.can_access_contract(c.organization_id, c.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if c.status <> 'accepted' then
    return null;
  end if;
  -- name + the payment it carries (the last template stage = the final handover, as created)
  select coalesce(array_agg(t.name order by t.seq), '{}'),
         coalesce(array_agg(t.name || '|' || coalesce(case when t.seq = (select max(x.seq) from private.stage_template(c.id) x) then coalesce(t.payment_event, 'handover') else t.payment_event end, '') order by t.seq), '{}')
    into v_template, v_tkey from private.stage_template(c.id) t;
  select coalesce(array_agg(s.name || '|' || coalesce(s.payment_event, '') order by s.seq), '{}') into v_own
    from public.project_stages s where s.contract_id = c.id and s.addendum_id is null;
  return jsonb_build_object(
    'template', to_jsonb(v_template),
    'differs', v_tkey is distinct from v_own,
    'started', private.stages_started(c.id),
    'open_notes', to_jsonb(private.stage_notes_open(c.id)),
    -- payments asked when a stage is confirmed whose stage the new list wouldn't have:
    -- after the update they're asked by hand («طلب الدفعة») — said before pressing (warn, don't block)
    'lost_payments', coalesce((
      select jsonb_agg(jsonb_build_object('seq', p.seq, 'label', p.label, 'due_event', p.due_event) order by p.seq)
      from public.contract_payments p
      where p.contract_id = c.id and p.status = 'pending' and p.kind = 'schedule'
        and ((p.due_event not in ('signing', 'material_supply', 'custom', 'handover', 'stage')
              and exists (select 1 from public.project_stages s where s.contract_id = c.id and s.payment_event = p.due_event)
              and not exists (select 1 from private.stage_template(c.id) t where t.payment_event = p.due_event))
          -- a payment linked to a stage by name whose stage the new list wouldn't have
          or (p.due_event = 'stage'
              and exists (select 1 from public.project_stages s where s.contract_id = c.id and s.name = p.label)
              and not exists (select 1 from private.stage_template(c.id) t where t.name = p.label)))
    ), '[]'::jsonb)
  );
end;
$$;

-- One wording for a payment wherever the database names it (receipt vouchers, the client's transfer
-- card, finance's reminders): a payment on a stage reads «الدفعة n · عند استلام مرحلة …», others their name.
create or replace function private.payment_label(p public.contract_payments)
returns text
language sql
stable
set search_path = ''
as $$
  select case when p.due_event = 'stage' and coalesce(p.kind, 'schedule') = 'schedule'
              then 'الدفعة ' || p.seq || ' · عند استلام مرحلة ' || p.label
              else p.label end
$$;
revoke all on function private.payment_label(public.contract_payments) from public, anon, authenticated;


-- Review fixes (bug review, Dec 2026) ------------------------------------------------------------
-- (1) Payments on stages follow the PROJECT's stage order (the service's stages may be reordered
-- before acceptance, or resynced after): between two stage-linked payments whose stages exist, the
-- earlier stage comes first; otherwise the schedule's own order. One rule for recording and for the
-- screens (public.payments_waiting).
create or replace function private.payment_waits_for(p public.contract_payments)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  with ps as (
    select (select min(s.seq) from public.project_stages s where s.contract_id = p.contract_id and s.name = p.label) as seq
  )
  select min(e.seq)
  from public.contract_payments e, ps
  where p.kind = 'schedule' and e.contract_id = p.contract_id and e.kind = 'schedule' and e.id <> p.id
    and e.status <> 'paid' and e.amount - coalesce(e.paid_amount, 0) > 0.005
    and case
      when p.due_event = 'stage' and e.due_event = 'stage' and ps.seq is not null
           and exists (select 1 from public.project_stages s where s.contract_id = e.contract_id and s.name = e.label)
        then (select min(s.seq) from public.project_stages s where s.contract_id = e.contract_id and s.name = e.label) < ps.seq
      else e.seq < p.seq
    end
$$;
revoke all on function private.payment_waits_for(public.contract_payments) from public;

create or replace function private.earlier_payment_unpaid(p public.contract_payments)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.payment_waits_for(p) is not null
$$;
revoke all on function private.earlier_payment_unpaid(public.contract_payments) from public;

-- the screens: which payments wait for an earlier one (and which), so a button is never offered
-- that the database would refuse
create or replace function public.payments_waiting(p_org uuid, p_contract uuid default null)
returns table (payment_id uuid, waits_for int)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, private.payment_waits_for(p)
  from public.contract_payments p
  where p.organization_id = p_org and (p_contract is null or p.contract_id = p_contract)
    and p.status <> 'paid' and p.kind = 'schedule'
    and (private.has_permission(p_org, 'finance.view') or private.has_permission(p_org, 'quotes.view'))
    and private.can_access_contract(p_org, p.contract_id)
    and private.payment_waits_for(p) is not null
$$;
revoke all on function public.payments_waiting(uuid, uuid) from public, anon;
grant execute on function public.payments_waiting(uuid, uuid) to authenticated, service_role;

-- (3) a receipt for a stage payment names it as the schedule does, never by the stage's bare name
create or replace function private.receipt_on_contract_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.paid_amount, 0) > coalesce(old.paid_amount, 0) then
    insert into public.client_receipts (organization_id, contract_id, payment_id, label, amount, paid_on, method, reference)
    values (new.organization_id, new.contract_id, new.id,
            private.payment_label(new),
            new.paid_amount - coalesce(old.paid_amount, 0),
            coalesce(new.paid_at, (now() at time zone 'Asia/Riyadh')::date), new.paid_method, new.paid_reference);
  end if;
  return null;
end;
$$;

-- What the client can pay now: payments asked for, in their order (a payment waiting for an earlier
-- one isn't offered yet), and additional works asked for.
create or replace function private.transfer_due(p_contract uuid)
returns table (target text, payment_id uuid, addendum_id uuid, label text, left_amount numeric, kind text, ord int, seq int)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id::text, p.id, null::uuid, private.payment_label(p), round(p.amount - coalesce(p.paid_amount, 0), 2), coalesce(p.kind, 'schedule'), 0, p.seq
    from public.contract_payments p
   where p.contract_id = p_contract and p.status = 'requested' and p.amount - coalesce(p.paid_amount, 0) > 0.005
     and private.payment_waits_for(p) is null
  union all
  select 'ad:' || a.id::text, null::uuid, a.id, a.title, round(a.total - coalesce(a.paid_amount, 0), 2), 'addendum', 1,
         (row_number() over (order by a.number))::int
    from public.addenda a
   where a.contract_id = p_contract and a.status = 'accepted' and a.payment_status = 'requested'
     and a.total - coalesce(a.paid_amount, 0) > 0.005
$$;
revoke all on function private.transfer_due(uuid) from public, anon, authenticated;

create or replace function public.portal_bank(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  o public.organizations;
  c public.contracts;
  v_due jsonb;
  v_proofs jsonb;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null or v_link.contract_id is null then
    return null;
  end if;
  select * into c from public.contracts where id = v_link.contract_id and status in ('sent', 'accepted');
  if c.id is null then
    return null;
  end if;
  select * into o from public.organizations where id = c.organization_id;
  if o.bank_iban is null then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('label', d.label, 'amount', d.left_amount, 'kind', d.kind, 'target', d.target) order by d.ord, d.seq), '[]'::jsonb)
    into v_due
    from private.transfer_due(c.id) d;
  -- each receipt names its payment (also once paid and no longer due)
  select coalesce(jsonb_agg(jsonb_build_object(
           'target', coalesce(t.payment_id::text, 'ad:' || t.addendum_id::text), 'amount', t.amount, 'date', t.transfer_date,
           'reference', t.reference, 'status', t.status, 'reason', t.reject_reason, 'recorded', t.recorded, 'created_at', t.created_at,
           'label', coalesce(case when p.id is not null then private.payment_label(p) end, a.title), 'kind', case when t.addendum_id is not null then 'addendum' else coalesce(p.kind, 'schedule') end)
           order by t.created_at desc), '[]'::jsonb)
    into v_proofs
    from (select * from public.transfer_proofs where contract_id = c.id and not by_staff order by created_at desc limit 20) t
    left join public.contract_payments p on p.id = t.payment_id
    left join public.addenda a on a.id = t.addendum_id;
  return jsonb_build_object('bank_name', o.bank_name, 'account_name', o.bank_account_name, 'iban', o.bank_iban, 'due', v_due, 'proofs', v_proofs);
end $$;
revoke all on function public.portal_bank(text, text) from public, anon, authenticated;
grant execute on function public.portal_bank(text, text) to service_role;

create or replace function public.run_transfer_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  v_days int;
  v_n int := 0;
begin
  for t in
    select tp.*, c.number, cl.name as client_name, coalesce(case when p.id is not null then private.payment_label(p) end, a.title) as label
      from public.transfer_proofs tp
      join public.contracts c on c.id = tp.contract_id
      left join public.clients cl on cl.id = c.client_id
      left join public.contract_payments p on p.id = tp.payment_id
      left join public.addenda a on a.id = tp.addendum_id
     where tp.status = 'pending' and tp.created_at < now() - interval '1 day'
  loop
    v_days := floor(extract(epoch from now() - t.created_at) / 86400)::int;
    v_days := case when v_days >= 7 then 7 when v_days >= 3 then 3 else 1 end;
    perform private.notify(t.organization_id, 'finance.manage', 'transfer_proof',
      jsonb_build_object('number', t.number, 'client', t.client_name, 'label', t.label, 'amount', t.amount, 'waiting', v_days),
      '/contracts/' || t.number || '#payments', 'transfer_proof:' || t.id || ':' || v_days, t.contract_id, 'finance.view');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.run_transfer_reminders() from public, anon, authenticated;
grant execute on function public.run_transfer_reminders() to service_role;
