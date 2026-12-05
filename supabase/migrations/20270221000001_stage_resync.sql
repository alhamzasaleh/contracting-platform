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
  v_own text[];
begin
  select * into c from public.contracts where id = p_contract;
  if c.id is null or not private.has_permission(c.organization_id, 'projects.view') or not private.can_access_contract(c.organization_id, c.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if c.status <> 'accepted' then
    return null;
  end if;
  select coalesce(array_agg(t.name order by t.seq), '{}') into v_template from private.stage_template(c.id) t;
  select coalesce(array_agg(s.name order by s.seq), '{}') into v_own from public.project_stages s where s.contract_id = c.id and s.addendum_id is null;
  return jsonb_build_object(
    'template', to_jsonb(v_template),
    'differs', v_template is distinct from v_own,
    'started', private.stages_started(c.id)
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

  -- a client's note on an old stage stays, as a general note (on delete set null)
  delete from public.project_stages where contract_id = c.id;

  -- template stages; the last one (final handover) moves after the additional works
  insert into public.project_stages (organization_id, contract_id, seq, name, payment_event, is_final)
  select c.organization_id, c.id, case when t.seq = v_n then v_n + v_extra else t.seq end, t.name,
         case when t.seq = v_n then coalesce(t.payment_event, 'handover') else t.payment_event end, t.seq = v_n
  from private.stage_template(c.id) t;
  insert into public.project_stages (organization_id, contract_id, seq, name, addendum_id)
  select c.organization_id, c.id, v_n - 1 + a.ord::int, a.e ->> 'name', (a.e ->> 'addendum_id')::uuid
  from jsonb_array_elements(v_add) with ordinality as a(e, ord);
  return v_n + v_extra;
end;
$$;
revoke all on function public.resync_project_stages(uuid) from public, anon;
grant execute on function public.resync_project_stages(uuid) to authenticated;
