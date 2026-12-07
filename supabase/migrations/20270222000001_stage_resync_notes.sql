-- =============================================================================
-- «تحديث المراحل من إعدادات الخدمة» — the client's open remarks (owner, Dec 2026)
--   A client's note on a stage the service's new list doesn't have (no stage of
--   the same name) would become a general note after the update, and would no
--   longer hold back that stage's «taken as received». While such a note is not
--   resolved the update is refused and the project page says which stage.
-- =============================================================================

-- Names of the project's own stages (additional works aside — they're kept) that carry an
-- unresolved client note and have no stage of the same name in the service's list.
create or replace function private.stage_notes_open(p_contract uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct s.name order by s.name), '{}')
  from public.client_notes n
  join public.project_stages s on s.id = n.stage_id
  where s.contract_id = p_contract and s.addendum_id is null and n.status <> 'resolved'
    and not exists (select 1 from private.stage_template(p_contract) t where t.name = s.name)
$$;
revoke all on function private.stage_notes_open(uuid) from public;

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
        and p.due_event not in ('signing', 'material_supply', 'custom', 'handover')
        and exists (select 1 from public.project_stages s where s.contract_id = c.id and s.payment_event = p.due_event)
        and not exists (select 1 from private.stage_template(c.id) t where t.payment_event = p.due_event)
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.project_stage_sync(uuid) from public, anon;
grant execute on function public.project_stage_sync(uuid) to authenticated;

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

  -- the client's open remark on a stage the new list won't have would lose its stage (and stop
  -- holding back «taken as received»): answered first
  -- a note can't be reopened / moved between this check and the move below
  perform 1 from public.client_notes where contract_id = c.id for update;
  if cardinality(private.stage_notes_open(c.id)) > 0 then
    raise exception 'client notes open' using errcode = '22023';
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

-- The client page: a note on a stage that no longer exists (the page was opened before the update).
create or replace function public.portal_add_note(p_number text, p_token text, p_stage uuid, p_body text, p_photos text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  v_org uuid;
  v_id uuid;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null then
    return null;
  end if;
  select organization_id into v_org from public.contracts where id = v_link.contract_id and status = 'accepted';
  if v_org is null then
    return null;
  end if;
  if p_body is null or char_length(trim(p_body)) < 1 or char_length(p_body) > 2000 or cardinality(coalesce(p_photos, '{}')) > 6 then
    raise exception 'invalid note' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_photos, '{}')) ph where ph !~ ('^' || v_org::text || '/' || v_link.contract_id::text || '/client/[0-9a-f-]{36}\.jpg$')) then
    raise exception 'invalid photo path' using errcode = '22023';
  end if;
  -- one at a time with «تحديث المراحل» (resync_project_stages locks the contract): a page opened
  -- before the update names a stage that's gone — refused (the page reloads its stages), never
  -- turned silently into a general note
  perform 1 from public.contracts where id = v_link.contract_id for share;
  if p_stage is not null and not exists (select 1 from public.project_stages where id = p_stage and contract_id = v_link.contract_id) then
    raise exception 'stages changed' using errcode = '22023';
  end if;
  insert into public.client_notes (organization_id, contract_id, stage_id, body, photos)
  values (v_org, v_link.contract_id, p_stage, trim(p_body), coalesce(p_photos, '{}'))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.portal_add_note(text, text, uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.portal_add_note(text, text, uuid, text, text[]) to service_role;
