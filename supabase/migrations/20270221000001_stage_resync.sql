-- =============================================================================
-- «تحديث المراحل من إعدادات الخدمة» (owner, Dec 2026)
--   A project's stages are copied from its service's stages once, when the
--   client accepts the contract. When the owner changes the service's stages
--   later, a project where nothing has started yet can take the new list.
--   One rule for the template (accept + resync): private.stage_template().
--   "Started" = any stage not pending, with progress, sent, or a report, or any
--   progress update on the contract — then the project keeps its own stages.
--   Accepted additional-works stages stay, before the final handover.
-- =============================================================================

-- The service's stages for a contract, in order (or the sensible defaults).
create or replace function private.stage_template(p_contract uuid)
returns table (seq int, name text, payment_event text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v_code text;
begin
  select * into c from public.contracts where id = p_contract;
  if c.id is null then
    return;
  end if;
  v_code := case c.service when 'gypsum' then 'gypsum' when 'interior' then 'interior-paint' else 'exterior-paint' end;
  return query
  select (row_number() over (order by ss.sort_order, ss.created_at))::int, ss.name_ar,
         case
           when ss.kind = 'handover' then 'handover'
           when c.service = 'gypsum' and ss.name_ar like '%الألواح%' then 'board_closing'
           when ss.name_ar like '%الأساس%' then 'primer_done'
         end
  from public.service_stages ss
  join public.services s on s.id = ss.service_id
  where s.organization_id = c.organization_id and s.code = v_code;
  if not found then
    return query
    select d.seq, d.name, d.ev
    from (values (1, 'تجهيز الموقع', null::text), (2, 'التنفيذ', null), (3, 'التشطيب', null), (4, 'التنظيف والتسليم', 'handover')) as d(seq, name, ev);
  end if;
end;
$$;
revoke all on function private.stage_template(uuid) from public;

create or replace function private.create_project_stages(p_contract uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
begin
  select * into c from public.contracts where id = p_contract;
  if c.id is null or exists (select 1 from public.project_stages where contract_id = p_contract) then
    return;
  end if;
  insert into public.project_stages (organization_id, contract_id, seq, name, payment_event, is_final)
  select c.organization_id, p_contract, t.seq, t.name, t.payment_event, false
  from private.stage_template(p_contract) t;
  -- the last stage is always the final handover (certificate)
  update public.project_stages set is_final = true, payment_event = coalesce(payment_event, 'handover')
  where contract_id = p_contract and seq = (select max(seq) from public.project_stages where contract_id = p_contract);
end;
$$;
revoke all on function private.create_project_stages(uuid) from public;

-- Has work started on this project? (then its stages are its own)
create or replace function private.stages_started(p_contract uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.project_stages s
    where s.contract_id = p_contract
      and (s.status <> 'pending' or s.progress > 0 or s.sent_at is not null or s.report is not null or s.confirmed_at is not null)
  ) or exists (select 1 from public.progress_updates u where u.contract_id = p_contract)
$$;
revoke all on function private.stages_started(uuid) from public;

-- For the project page (projects.view + project access): the service's stages now,
-- whether they differ from the project's own (additional works aside) and whether work started.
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
    -- payments asked when a stage is confirmed whose stage the new list wouldn't have:
    -- after the update they're asked by hand («طلب الدفعة») — said before pressing (warn, don't block)
    'lost_payments', coalesce((
      select jsonb_agg(jsonb_build_object('seq', p.seq, 'label', p.label, 'due_event', p.due_event) order by p.seq)
      from public.contract_payments p
      where p.contract_id = c.id and p.status = 'pending' and p.kind = 'schedule'
        and p.due_event not in ('signing', 'material_supply', 'custom', 'handover')
        and exists (select 1 from public.project_stages s where s.contract_id = c.id and s.payment_event = p.due_event)
        and not exists (select 1 from private.stage_template(c.id) t where t.payment_event = p.due_event)
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.project_stage_sync(uuid) from public, anon;
grant execute on function public.project_stage_sync(uuid) to authenticated;

-- Replace a project's stages with its service's current stages (projects.manage + project access).
-- Refused once work has started. Accepted additional-works stages are kept, before the final handover.
-- Returns the number of stages the project has afterwards. Deletes and inserts are in the audit log.
create or replace function public.resync_project_stages(p_contract uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v_add jsonb;
  v_notes jsonb;
  v_n int;
  v_extra int;
begin
  select * into c from public.contracts where id = p_contract for update;
  if c.id is null or not private.has_permission(c.organization_id, 'projects.manage') or not private.can_access_contract(c.organization_id, c.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if c.status <> 'accepted' then
    raise exception 'work starts after the client accepts the contract' using errcode = '22023';
  end if;
  -- the stages can't move under a concurrent progress update / sending
  perform 1 from public.project_stages where contract_id = c.id for update;
  if private.stages_started(c.id) then
    raise exception 'work started' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('addendum_id', s.addendum_id, 'name', s.name) order by s.seq), '[]')
    into v_add from public.project_stages s where s.contract_id = c.id and s.addendum_id is not null;
  v_extra := jsonb_array_length(v_add);
  select count(*) into v_n from private.stage_template(c.id);
  if v_n + v_extra > 50 then
    raise exception 'too many stages' using errcode = '22023';
  end if;

  -- a client's note on an old stage follows the new stage of the same name (else it stays a general note)
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'name', s.name)), '[]') into v_notes
    from public.client_notes n join public.project_stages s on s.id = n.stage_id where s.contract_id = c.id;
  delete from public.project_stages where contract_id = c.id;

  -- template stages; the last one (final handover) moves after the additional works
  insert into public.project_stages (organization_id, contract_id, seq, name, payment_event, is_final)
  select c.organization_id, c.id, case when t.seq = v_n then v_n + v_extra else t.seq end, t.name,
         case when t.seq = v_n then coalesce(t.payment_event, 'handover') else t.payment_event end, t.seq = v_n
  from private.stage_template(c.id) t;
  insert into public.project_stages (organization_id, contract_id, seq, name, addendum_id)
  select c.organization_id, c.id, v_n - 1 + a.ord::int, a.e ->> 'name', (a.e ->> 'addendum_id')::uuid
  from jsonb_array_elements(v_add) with ordinality as a(e, ord);
  update public.client_notes n
     set stage_id = (select s.id from public.project_stages s where s.contract_id = c.id and s.name = x.e ->> 'name' order by s.seq limit 1)
    from jsonb_array_elements(v_notes) as x(e)
   where n.id = (x.e ->> 'id')::uuid;
  return v_n + v_extra;
end;
$$;
revoke all on function public.resync_project_stages(uuid) from public, anon;
grant execute on function public.resync_project_stages(uuid) to authenticated;

-- Accepting additional works inserts its stage before the final handover: serialise it with the
-- resync above on the contract row (body unchanged from 20261211000001 otherwise).
create or replace function public.portal_accept_addendum(p_number text, p_token text, p_addendum uuid, p_name text, p_signature text, p_ip text, p_user_agent text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  a public.addenda;
  v_final public.project_stages;
  v_seq int;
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
  -- one at a time with «تحديث المراحل» (resync_project_stages locks the contract too)
  perform 1 from public.contracts where id = v_link.contract_id for update;
  select * into a from public.addenda where id = p_addendum and contract_id = v_link.contract_id for update;
  if a.id is null or a.status <> 'sent' then
    return false;
  end if;
  update public.addenda
  set status = 'accepted', payment_status = 'requested', accepted_at = now(), accepted_name = trim(p_name),
      accepted_ip = left(p_ip, 64), accepted_user_agent = left(p_user_agent, 400), accepted_signature = p_signature
  where id = a.id;

  -- its own work stage, before the final handover (unless already handed over)
  select * into v_final from public.project_stages where contract_id = a.contract_id and is_final order by seq desc limit 1;
  if v_final.id is not null and v_final.status <> 'confirmed' then
    v_seq := v_final.seq;
    update public.project_stages set seq = (select max(seq) + 1 from public.project_stages where contract_id = a.contract_id) where id = v_final.id;
  else
    select coalesce(max(seq), 0) + 1 into v_seq from public.project_stages where contract_id = a.contract_id;
  end if;
  insert into public.project_stages (organization_id, contract_id, seq, name, addendum_id)
  values (a.organization_id, a.contract_id, v_seq, left(a.number || ' — ' || a.title, 120), a.id);
  return true;
end;
$$;
revoke all on function public.portal_accept_addendum(text, text, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.portal_accept_addendum(text, text, uuid, text, text, text, text) to service_role;
