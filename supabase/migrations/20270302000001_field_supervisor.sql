-- Field supervisor (owner, Dec 2026): a new role «مشرف ميداني» who runs the site without ever
-- seeing a selling price, a contract value, a payment, a profit, a subcontractor's money or a
-- repair's cost. Nothing is deleted: the existing roles keep exactly what they had.
--
--  1. role 'field' + permission projects.quantities (quantities of the agreed bill of quantities
--     and the framing plan, never a price);
--  2. project reads without prices: public.project_contracts (list / file / schedule / purchases /
--     maintenance), public.project_quantities, public.project_measurements_field,
--     public.project_addenda_field, public.project_subcontractors_field — all security definer,
--     checking the permission and the per-project access themselves;
--  3. prices closed to projects.view alone: addenda and measurement sheets are read directly with
--     quotes.view or finance.view only; measurement sheets are written / sent by those too;
--     measurement_basis needs them; subcontractor agreements / work / payments and petty cash
--     need costs.view next to purchases.view (a holder still sees his own petty cash);
--  4. repair cost: maintenance_requests.cost is no longer selectable by signed-in users (column
--     grants); costs.view reads it through public.maintenance_costs(); only costs.view may set
--     cost / covered (guard);
--  5. invoker guards that read contracts go through private.contract_state() (definer);
--  6. notifications about money (measurement sheets, subcontractor agreement reviews) reach only
--     those who may see it (private.notify_kind_ok).

-- 1. role + permission ----------------------------------------------------------------------
alter table public.memberships drop constraint memberships_role_check;
alter table public.memberships add constraint memberships_role_check check (role in ('owner', 'supervisor', 'finance', 'viewer', 'field'));
alter table public.member_invitations drop constraint member_invitations_role_check;
alter table public.member_invitations add constraint member_invitations_role_check check (role in ('supervisor', 'finance', 'viewer', 'field'));

create or replace function private.all_permissions()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'settings.manage', 'members.manage', 'audit.view',
    'clients.view', 'clients.manage',
    'catalogue.view', 'catalogue.manage', 'catalogue.delete', 'costs.view',
    'quotes.view', 'quotes.manage',
    'projects.view', 'projects.manage', 'projects.quantities',
    'schedule.view', 'schedule.manage',
    'purchases.view', 'purchases.manage',
    'finance.view', 'finance.manage',
    'approvals.decide', 'reports.view',
    'hr.view', 'hr.manage',
    'marketers.manage',
    'inbox.manage'
  ]::text[]
$$;

create or replace function private.role_permissions(p_role text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'owner' then private.all_permissions()
    when 'supervisor' then array[
      'clients.view', 'clients.manage', 'catalogue.view', 'costs.view',
      'quotes.view', 'quotes.manage', 'projects.view', 'projects.manage',
      'schedule.view', 'schedule.manage', 'purchases.view', 'purchases.manage'
    ]::text[]
    when 'finance' then array[
      'clients.view', 'catalogue.view', 'costs.view', 'quotes.view', 'projects.view',
      'schedule.view', 'purchases.view', 'purchases.manage',
      'finance.view', 'finance.manage', 'reports.view', 'audit.view', 'hr.view'
    ]::text[]
    when 'field' then array[
      'projects.view', 'projects.manage', 'projects.quantities',
      'schedule.view', 'purchases.view', 'purchases.manage'
    ]::text[]
    when 'viewer' then array[
      'clients.view', 'quotes.view', 'projects.view', 'schedule.view'
    ]::text[]
    else array[]::text[]
  end
$$;

-- 2. helpers and project reads without prices --------------------------------------------------
create or replace function private.contract_state(p_contract uuid)
returns table (org uuid, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.organization_id, c.status from public.contracts c
  where c.id = p_contract and (auth.uid() is null or private.is_member(c.organization_id));
$$;
revoke all on function private.contract_state(uuid) from public;
grant execute on function private.contract_state(uuid) to authenticated, service_role;

-- quotes.view / finance.view see every contract (any status); projects.view alone sees accepted ones.
create or replace function private.sees_contract(p_org uuid, p_contract uuid, p_status text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.can_access_contract(p_org, p_contract)
    and (private.has_permission(p_org, 'quotes.view') or private.has_permission(p_org, 'finance.view')
         or (p_status = 'accepted' and private.has_permission(p_org, 'projects.view')));
$$;
revoke all on function private.sees_contract(uuid, uuid, text) from public;

create or replace function public.project_contracts(p_org uuid, p_number text default null)
returns table (id uuid, number text, status text, client_id uuid, client_number text, client_name text, client_phone text,
               client_city text, client_district text, client_location_url text, service text, project_type text,
               start_date date, duration_days integer, warranty_months integer, accepted_at timestamptz, created_at timestamptz,
               title text, site_city text, site_district text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.number, c.status, c.client_id,
         case when private.has_permission(p_org, 'clients.view') then cl.number end,
         cl.name, cl.phone, cl.city, cl.district, cl.location_url,
         c.service, c.project_type, c.start_date, c.duration_days, c.warranty_months, c.accepted_at, c.created_at,
         c.title, c.site_city, c.site_district
  from public.contracts c
  join public.clients cl on cl.id = c.client_id
  where c.organization_id = p_org
    and (p_number is null or c.number = p_number)
    and private.sees_contract(p_org, c.id, c.status)
  order by c.start_date desc nulls last, c.created_at desc;
$$;
revoke all on function public.project_contracts(uuid, text) from public, anon;
grant execute on function public.project_contracts(uuid, text) to authenticated, service_role;

-- the agreed version's quantities (no price) + the framing plan: projects.quantities on an accepted
-- contract, or quotes.view on any.
create or replace function public.project_quantities(p_contract uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v public.quote_versions;
  q public.quotes;
  v_items jsonb;
  v_needs jsonb;
begin
  select * into c from public.contracts where id = p_contract;
  if c.id is null or not private.can_access_contract(c.organization_id, c.id)
     or not (private.has_permission(c.organization_id, 'quotes.view')
             or (c.status = 'accepted' and private.has_permission(c.organization_id, 'projects.quantities'))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into q from public.quotes where id = c.quote_id;
  select * into v from public.quote_versions where quote_id = c.quote_id and version = c.quote_version;
  if v.id is null then
    return null;
  end if;
  select
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', i -> 'key', 'label', i -> 'label', 'brand', i -> 'brand', 'colour', i -> 'colour',
        'packs', coalesce((select jsonb_agg(jsonb_build_object('size', k -> 'size', 'count', k -> 'count')) from jsonb_array_elements(case when jsonb_typeof(i -> 'packs') = 'array' then i -> 'packs' else '[]'::jsonb end) k), '[]'::jsonb),
        'qty', i -> 'qty', 'unit', i -> 'unit', 'leftover', i -> 'leftover', 'productId', i -> 'productId'
      ) order by o)
      from jsonb_array_elements(qc.purchase_list) with ordinality as x (i, o)
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', l -> 'key', 'need', l -> 'need', 'needUnit', l -> 'needUnit',
        'perPack', case when l #>> '{purchase,kind}' = 'units' then l #> '{purchase,perPack}' else null end
      ) order by o)
      from jsonb_array_elements(qc.lines) with ordinality as y (l, o)
      where l ->> 'group' in ('material', 'hatch')
    ), '[]'::jsonb)
  into v_items, v_needs
  from public.quote_version_costs qc
  where qc.quote_version_id = v.id;
  return jsonb_build_object(
    'quote_number', q.number, 'version', v.version, 'created_at', v.created_at, 'options', c.options,
    'framing', v.quantities -> 'framing',
    -- measured rooms tell «priced before the plan existed» from «totals only» (framingOf)
    'has_rooms', coalesce(jsonb_array_length(case when jsonb_typeof(v.quantities -> 'gypsumRooms') = 'array' then v.quantities -> 'gypsumRooms' end), 0) > 0,
    'items', coalesce(v_items, '[]'::jsonb), 'needs', coalesce(v_needs, '[]'::jsonb));
end;
$$;
revoke all on function public.project_quantities(uuid) from public, anon;
grant execute on function public.project_quantities(uuid) to authenticated, service_role;

-- measurement sheets in metres only (no price, no money): projects.view on an accepted contract
create or replace function public.project_measurements_field(p_contract uuid)
returns table (id uuid, number text, status text, lines jsonb, sent_at timestamptz, client_decided_at timestamptz, client_note text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.number, m.status,
         coalesce((select jsonb_agg(jsonb_build_object('work_type', l -> 'work_type', 'agreed_area', l -> 'agreed_area', 'measured_area', l -> 'measured_area') order by o)
                   from jsonb_array_elements(m.lines) with ordinality as x (l, o)), '[]'::jsonb),
         m.sent_at, m.client_decided_at, m.client_note, m.created_at
  from public.contract_measurements m
  join public.contracts c on c.id = m.contract_id
  where m.contract_id = p_contract and m.status <> 'draft'
    and private.sees_contract(c.organization_id, c.id, c.status)
    and private.has_permission(c.organization_id, 'projects.view')
  order by m.created_at;
$$;
revoke all on function public.project_measurements_field(uuid) from public, anon;
grant execute on function public.project_measurements_field(uuid) to authenticated, service_role;

-- additional works without their price
create or replace function public.project_addenda_field(p_contract uuid)
returns table (id uuid, number text, title text, description text, extra_days integer, status text, accepted_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.number, a.title, a.description, a.extra_days, a.status, a.accepted_at
  from public.addenda a
  join public.contracts c on c.id = a.contract_id
  where a.contract_id = p_contract and a.status in ('sent', 'accepted')
    and private.sees_contract(c.organization_id, c.id, c.status)
    and private.has_permission(c.organization_id, 'projects.view')
  order by a.created_at;
$$;
revoke all on function public.project_addenda_field(uuid) from public, anon;
grant execute on function public.project_addenda_field(uuid) to authenticated, service_role;

-- who works on the project and how far: no rate, no amount, no payment
create or replace function public.project_subcontractors_field(p_contract uuid)
returns table (agreement_id uuid, subcontractor_id uuid, subcontractor_number text, name text, scope text, basis text,
               quantity_m2 numeric, done_m2 numeric, done_percent numeric, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select g.id, s.id, s.number, s.name, g.scope, g.basis, g.quantity_m2,
         coalesce((select sum(w.quantity_m2) from public.subcontractor_work w where w.agreement_id = g.id), 0),
         coalesce((select sum(w.percent) from public.subcontractor_work w where w.agreement_id = g.id), 0),
         g.status
  from public.subcontractor_agreements g
  join public.subcontractors s on s.id = g.subcontractor_id
  join public.contracts c on c.id = g.contract_id
  where g.contract_id = p_contract
    and private.sees_contract(c.organization_id, c.id, c.status)
    and private.has_permission(c.organization_id, 'purchases.view')
  order by g.created_at;
$$;
revoke all on function public.project_subcontractors_field(uuid) from public, anon;
grant execute on function public.project_subcontractors_field(uuid) to authenticated, service_role;

-- 3. prices closed to projects.view alone ------------------------------------------------------
drop policy addenda_select on public.addenda;
create policy addenda_select on public.addenda for select to authenticated
  using ((select private.has_permission(organization_id, 'quotes.view')) or (select private.has_permission(organization_id, 'finance.view')));

drop policy contract_measurements_select on public.contract_measurements;
create policy contract_measurements_select on public.contract_measurements for select to authenticated
  using ((select private.has_permission(organization_id, 'quotes.view')) or (select private.has_permission(organization_id, 'finance.view')));
drop policy contract_measurements_insert on public.contract_measurements;
create policy contract_measurements_insert on public.contract_measurements for insert to authenticated
  with check ((select private.has_permission(organization_id, 'projects.manage'))
              and ((select private.has_permission(organization_id, 'quotes.view')) or (select private.has_permission(organization_id, 'finance.view'))));
drop policy contract_measurements_update on public.contract_measurements;
create policy contract_measurements_update on public.contract_measurements for update to authenticated
  using ((select private.has_permission(organization_id, 'projects.manage'))
         and ((select private.has_permission(organization_id, 'quotes.view')) or (select private.has_permission(organization_id, 'finance.view'))))
  with check ((select private.has_permission(organization_id, 'projects.manage'))
              and ((select private.has_permission(organization_id, 'quotes.view')) or (select private.has_permission(organization_id, 'finance.view'))));

create or replace function public.measurement_basis(p_contract uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.contracts;
begin
  select * into c from public.contracts where id = p_contract;
  if c.id is null or not (private.has_permission(c.organization_id, 'quotes.view') or private.has_permission(c.organization_id, 'finance.view'))
     or not private.can_access_contract(c.organization_id, c.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return private.contract_measure_basis(c.id);
end;
$$;

create or replace function public.send_measurement(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.contract_measurements;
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
  if jsonb_array_length(m.lines) = 0 then
    raise exception 'empty measurement' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contracts c where c.id = m.contract_id and c.status = 'accepted') then
    raise exception 'the contract isn''t accepted' using errcode = '22023';
  end if;
  update public.contract_measurements
  set status = 'sent', sent_at = now(), sent_by = auth.uid(),
      client_decided_at = null, client_name = null, client_note = null, client_ip = null, client_user_agent = null, client_signature = null,
      sent_snapshot = jsonb_build_object('lines', m.lines, 'notes', m.notes, 'photos', to_jsonb(m.photos),
                                         'diff_subtotal', m.diff_subtotal, 'diff_vat', m.diff_vat, 'diff_total', m.diff_total)
  where id = m.id;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['subcontractor_agreements', 'subcontractor_work'] loop
    execute format($f$
      drop policy %1$s_select on public.%1$s;
      create policy %1$s_select on public.%1$s for select to authenticated
        using ((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')));
      drop policy %1$s_insert on public.%1$s;
      create policy %1$s_insert on public.%1$s for insert to authenticated
        with check ((select private.has_permission(organization_id, 'purchases.manage')) and (select private.has_permission(organization_id, 'costs.view')));
      drop policy %1$s_update on public.%1$s;
      create policy %1$s_update on public.%1$s for update to authenticated
        using ((select private.has_permission(organization_id, 'purchases.manage')) and (select private.has_permission(organization_id, 'costs.view')))
        with check ((select private.has_permission(organization_id, 'purchases.manage')) and (select private.has_permission(organization_id, 'costs.view')));
    $f$, t);
  end loop;
end $$;
drop policy subcontractor_work_delete on public.subcontractor_work;
create policy subcontractor_work_delete on public.subcontractor_work for delete to authenticated
  using ((select private.has_permission(organization_id, 'purchases.manage')) and (select private.has_permission(organization_id, 'costs.view')));
drop policy subcontractor_payments_select on public.subcontractor_payments;
create policy subcontractor_payments_select on public.subcontractor_payments for select to authenticated
  using (((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')))
         or (select private.has_permission(organization_id, 'finance.view')));

drop policy petty_cash_accounts_select on public.petty_cash_accounts;
create policy petty_cash_accounts_select on public.petty_cash_accounts for select to authenticated
  using (holder_id = (select auth.uid()) and (select private.is_member(organization_id))
         or (select private.has_permission(organization_id, 'finance.view'))
         or ((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view'))));
drop policy petty_cash_entries_select on public.petty_cash_entries;
create policy petty_cash_entries_select on public.petty_cash_entries for select to authenticated
  using ((select private.has_permission(organization_id, 'finance.view'))
         or ((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')))
         or exists (select 1 from public.petty_cash_accounts a where a.id = account_id and a.holder_id = (select auth.uid())));

create or replace function public.issue_subcontractor_link(p_sub uuid, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.subcontractors;
  v_id uuid;
begin
  select * into s from public.subcontractors where id = p_sub for update;
  if s.id is null or not private.has_permission(s.organization_id, 'purchases.manage') or not private.has_permission(s.organization_id, 'costs.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- his page shows every project he works on: only someone who can see all of them may issue it
  if exists (select 1 from public.subcontractor_agreements g where g.subcontractor_id = s.id
             and not private.can_access_contract(g.organization_id, g.contract_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid link' using errcode = '22023';
  end if;
  if not s.is_active then
    raise exception 'subcontractor inactive' using errcode = '22023';
  end if;
  insert into public.subcontractor_portal_links (organization_id, subcontractor_id, token_hash, expires_at)
  values (s.organization_id, s.id, p_token_hash, now() + interval '365 days')
  returning id into v_id;
  update public.subcontractor_portal_links set revoked_at = now() where subcontractor_id = s.id and revoked_at is null and id <> v_id;
  return v_id;
end;
$$;

create or replace function public.revoke_subcontractor_links(p_sub uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.subcontractors;
  v_count int;
begin
  select * into s from public.subcontractors where id = p_sub;
  if s.id is null or not private.has_permission(s.organization_id, 'purchases.manage') or not private.has_permission(s.organization_id, 'costs.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.subcontractor_agreements g where g.subcontractor_id = s.id
             and not private.can_access_contract(g.organization_id, g.contract_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.subcontractor_portal_links set revoked_at = now() where subcontractor_id = s.id and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 4. repair cost --------------------------------------------------------------------------------
revoke select on public.maintenance_requests from authenticated;
grant select (id, organization_id, number, contract_id, body, photos, source, status, assigned_to, covered, reply, internal_note,
              resolved_at, closed_at, client_confirmed_at, created_at, created_by, updated_at, closed_by)
  on public.maintenance_requests to authenticated;

create or replace function public.maintenance_costs(p_org uuid)
returns table (id uuid, contract_id uuid, created_at timestamptz, covered boolean, cost numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.contract_id, r.created_at, r.covered, r.cost
  from public.maintenance_requests r
  where r.organization_id = p_org
    and private.has_permission(p_org, 'costs.view')
    and private.can_access_contract(p_org, r.contract_id);
$$;
revoke all on function public.maintenance_costs(uuid) from public, anon;
grant execute on function public.maintenance_costs(uuid) to authenticated, service_role;

create or replace function private.guard_maintenance()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org uuid;
  v_user boolean := current_user in ('authenticated', 'anon');
begin
  -- who pays for a repair, and what it cost, are the owner's money decisions (costs.view)
  if v_user and not private.has_permission(new.organization_id, 'costs.view')
     and ((tg_op = 'INSERT' and (coalesce(new.cost, 0) <> 0 or new.covered is distinct from true))
          or (tg_op = 'UPDATE' and (new.cost is distinct from old.cost or new.covered is distinct from old.covered))) then
    raise exception 'repair cost needs costs.view' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    -- read through a definer helper: a field supervisor can't read contracts himself
    select s.org into v_org from private.contract_state(new.contract_id) s where s.status = 'accepted';
    if v_org is distinct from new.organization_id then
      raise exception 'contract not found' using errcode = '42501';
    end if;
    if v_user then
      new.source := 'staff';
      new.status := 'open';
      new.client_confirmed_at := null;
      new.resolved_at := null;
      new.closed_at := null;
      new.closed_by := null;
    end if;
  elsif v_user then
    if new.contract_id is distinct from old.contract_id or new.body is distinct from old.body or new.photos is distinct from old.photos
       or new.source is distinct from old.source or new.client_confirmed_at is distinct from old.client_confirmed_at
       or new.organization_id is distinct from old.organization_id then
      raise exception 'the request itself can''t change' using errcode = '42501';
    end if;
    -- the stamps follow the status only
    new.resolved_at := old.resolved_at;
    new.closed_at := old.closed_at;
    new.closed_by := old.closed_by;
  end if;
  if new.assigned_to is not null and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to)
     and not exists (select 1 from public.memberships m where m.organization_id = new.organization_id and m.user_id = new.assigned_to and m.status = 'active') then
    raise exception 'assignee is not a member' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'resolved' then
      new.resolved_at := now();
      new.closed_at := null;
      new.closed_by := null;
    elsif new.status in ('closed', 'rejected') then
      -- leaving a closed request (any way) drops the client's earlier confirmation
      if old.status = 'closed' then
        new.client_confirmed_at := null;
      end if;
      new.closed_at := now();
      -- staff closing (the client's own close comes through portal_confirm_maintenance)
      new.closed_by := case when v_user then auth.uid() end;
    elsif new.status in ('open', 'in_progress') then
      -- reopened: the client's earlier confirmation no longer stands (a later staff close
      -- must not read as his)
      new.resolved_at := null;
      new.closed_at := null;
      new.closed_by := null;
      new.client_confirmed_at := null;
    end if;
    if old.status = 'closed' and new.status = 'resolved' then
      new.client_confirmed_at := null;
    end if;
  end if;
  return new;
end;
$$;

-- 5. site guard reads the contract through the definer helper ----------------------------------
create or replace function private.guard_project_site()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_contract uuid := coalesce(new.contract_id, old.contract_id);
begin
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  if not exists (select 1 from private.contract_state(v_contract) s where s.status = 'accepted') then
    raise exception 'a project site can be changed only once the contract is accepted' using errcode = '42501';
  end if;
  if tg_op <> 'DELETE' and (new.from_survey or new.from_client
      or (tg_op = 'INSERT' and (new.survey_latitude is not null or new.survey_longitude is not null or new.snapshot_from is not null))
      or (tg_op = 'UPDATE' and (new.survey_latitude is distinct from old.survey_latitude or new.survey_longitude is distinct from old.survey_longitude
                                or new.snapshot_from is distinct from old.snapshot_from))) then
    raise exception 'copied pins are set by the database' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

-- 6. notifications about money reach only those who may see it -----------------------------------
create or replace function private.notify_kind_ok(p_org uuid, p_user uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_kind = 'agreement_review' then 'costs.view' = any (private.member_permissions(p_org, p_user))
    when p_kind in ('measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit') then
      'quotes.view' = any (private.member_permissions(p_org, p_user)) or 'finance.view' = any (private.member_permissions(p_org, p_user))
    else true
  end;
$$;
revoke all on function private.notify_kind_ok(uuid, uuid, text) from public;

create or replace function private.notify(p_org uuid, p_permission text, p_kind text, p_params jsonb, p_link text, p_dedupe text default null, p_contract uuid default null,
                                          p_also_permission text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m record;
  v_id uuid;
  v_pref public.notification_preferences;
  v_phone text;
  v_contract uuid := coalesce(p_contract, private.link_contract(p_org, p_link));
begin
  for m in select ms.user_id from public.memberships ms
           where ms.organization_id = p_org and ms.status = 'active' loop
    if not (p_permission = any (private.member_permissions(p_org, m.user_id)))
       or (p_also_permission is not null and not (p_also_permission = any (private.member_permissions(p_org, m.user_id)))) then
      continue;
    end if;
    if not private.notify_kind_ok(p_org, m.user_id, p_kind) then
      continue;
    end if;
    if v_contract is not null and not private.member_can_access(p_org, m.user_id, v_contract) then
      continue;
    end if;
    select * into v_pref from public.notification_preferences where organization_id = p_org and user_id = m.user_id and kind = p_kind;
    if v_pref.kind is null or v_pref.in_app then
      insert into public.notifications (organization_id, user_id, kind, params, link, dedupe_key)
      values (p_org, m.user_id, p_kind, coalesce(p_params, '{}'::jsonb), private.member_link(p_org, m.user_id, p_kind, p_link, v_contract), p_dedupe)
      on conflict (user_id, dedupe_key) do nothing
      returning id into v_id;
    else
      v_id := null;
    end if;
    if v_id is null then
      continue;
    end if;
    if v_pref.whatsapp then
      select p.phone into v_phone from public.profiles p where p.id = m.user_id;
      if v_phone ~ '^[0-9]{8,15}$' then
        insert into public.notification_deliveries (notification_id, organization_id, phone) values (v_id, p_org, v_phone);
      end if;
    end if;
    if (v_pref.kind is null or v_pref.push)
       and exists (select 1 from public.push_subscriptions s where s.user_id = m.user_id and s.organization_id = p_org) then
      insert into public.notification_deliveries (notification_id, organization_id, channel, user_id) values (v_id, p_org, 'push', m.user_id);
    end if;
  end loop;
end;
$$;

-- 9. Notification links open the project file at the right tab (owner, Dec 2026) ---------------------
create or replace function private.member_link(p_org uuid, p_user uuid, p_kind text, p_link text, p_contract uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_perms text[] := private.member_permissions(p_org, p_user);
  v_number text;
  v_project text;
begin
  if p_contract is null or p_kind not in ('payment_received', 'payment_late', 'project_over_budget', 'project_losing', 'agreement_review', 'transfer_proof') then
    return p_link;
  end if;
  select c.number into v_number from public.contracts c where c.id = p_contract and c.organization_id = p_org;
  if v_number is null then
    return p_link;
  end if;
  -- the project page reads its contract: projects.view with quotes.view or finance.view (contracts RLS)
  v_project := case
    when 'quotes.view' = any (v_perms) or 'projects.view' = any (v_perms) then '/projects/' || v_number
  end;
  if p_kind = 'transfer_proof' then
    return case
      when 'quotes.view' = any (v_perms) then '/projects/' || v_number || '?tab=payments#payments'
      when 'finance.view' = any (v_perms) then '/reports'
      else null
    end;
  elsif p_kind in ('payment_received', 'payment_late') then
    return case
      when 'quotes.view' = any (v_perms) then '/projects/' || v_number || '?tab=payments#payments'
      when 'projects.view' = any (v_perms) then '/projects/' || v_number
      else p_link
    end;
  elsif p_kind in ('project_over_budget', 'project_losing') then
    return case
      when 'projects.view' = any (v_perms) and 'costs.view' = any (v_perms) then '/projects/' || v_number || '?tab=costs'
      when 'projects.view' = any (v_perms) and ('quotes.view' = any (v_perms) or 'finance.view' = any (v_perms)) then '/projects/' || v_number
      when 'purchases.view' = any (v_perms) then p_link
      else null
    end;
  else -- agreement_review
    return case when 'purchases.view' = any (v_perms) then p_link else v_project end;
  end if;
end;
$$;
revoke all on function private.member_link(uuid, uuid, text, text, uuid) from public, anon, authenticated;

-- 10. Bank and tax numbers are money: a member who records purchases (field supervisor) can't change a
-- subcontractor's IBAN / VAT number nor a supplier's VAT number already on file (review, Dec 2026).
create or replace function private.guard_payee_numbers()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null
     or private.has_permission(new.organization_id, 'costs.view')
     or private.has_permission(new.organization_id, 'finance.manage') then
    return new;
  end if;
  if tg_table_name = 'subcontractors' then
    if (tg_op = 'INSERT' and (new.iban is not null or new.vat_number is not null))
       or (tg_op = 'UPDATE' and (new.iban is distinct from old.iban or new.vat_number is distinct from old.vat_number)) then
      raise exception 'payee numbers need costs.view' using errcode = '42501';
    end if;
  elsif tg_op = 'UPDATE' and old.vat_number is not null and new.vat_number is distinct from old.vat_number then
    raise exception 'payee numbers need costs.view' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists subcontractors_payee_numbers on public.subcontractors;
create trigger subcontractors_payee_numbers before insert or update on public.subcontractors
  for each row execute function private.guard_payee_numbers();
drop trigger if exists suppliers_payee_numbers on public.suppliers;
create trigger suppliers_payee_numbers before update on public.suppliers
  for each row execute function private.guard_payee_numbers();
