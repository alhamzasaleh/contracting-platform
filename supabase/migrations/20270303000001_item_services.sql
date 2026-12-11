-- Services priced by items (owner, Dec 2026: «cameras, security devices, internet — a
-- subcontractor supplies and installs them; I sell them to clients like the paint»).
--
-- A service is priced either by area (gypsum / interior / exterior paint — the pricing engine)
-- or by items (`services.pricing = 'items'`): a list of items with their cost to us (the
-- subcontractor's price, supply + install), chosen with quantities on the quote; the price per
-- item = cost + contingency + margin (computed and frozen by the server, like every quote).
--
-- No contract (owner): the client accepts the quote on his page and that is the agreement. The
-- database then opens an «order» = a contracts row of service 'items', accepted at once with the
-- client's name / time / IP / device, its payment schedule and duration / warranty taken from
-- the accepted version (`client_view.order`). Everything that follows a contract — stages,
-- payment requests, invoices, receipts, Qoyod, the project page, warranty, the subcontractor's
-- agreement (lump = the items' cost) — works unchanged. Staff can't make a contract from an
-- items quote.

-- 1. Services: how they are priced, who supplies them, their usual duration / warranty -------------
alter table public.services
  add column if not exists pricing text not null default 'area' check (pricing in ('area', 'items')),
  add column if not exists subcontractor_id uuid references public.subcontractors (id) on delete set null,
  add column if not exists order_days int check (order_days between 1 and 365),
  add column if not exists warranty_months int check (warranty_months between 0 and 120);

-- the three area services keep their pricing (their codes drive the engine)
alter table public.services add constraint services_items_code
  check (pricing = 'area' or code !~ '^(gypsum|interior|exterior)');

create or replace function private.check_service_items()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.subcontractor_id is not null
     and not exists (select 1 from public.subcontractors s where s.id = new.subcontractor_id and s.organization_id = new.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- a service's pricing never changes once a quote was made with it
  if tg_op = 'UPDATE' and new.pricing is distinct from old.pricing
     and exists (select 1 from public.quotes q where q.service_id = old.id) then
    raise exception 'service pricing in use' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.check_service_items() from public, anon, authenticated;

-- 2. The items of a service --------------------------------------------------------------------------
create table public.service_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  service_id uuid not null references public.services (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 200),
  -- the maker's model / part number (DS-2CD2087G2…) and brand (Hikvision…)
  model text check (char_length(model) <= 80),
  brand text check (char_length(brand) <= 80),
  unit text not null default 'pcs' check (unit in ('pcs', 'm', 'm2', 'set', 'lump')),
  -- our cost per unit before VAT (the subcontractor's price, supply + install)
  cost numeric(14, 2) not null check (cost >= 0),
  notes text check (char_length(notes) <= 500),
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index service_items_service on public.service_items (service_id, sort_order);
create trigger service_items_created_by before insert on public.service_items for each row execute function private.set_created_by();
create trigger service_items_updated_at before update on public.service_items for each row execute function private.set_updated_at();

create or replace function private.check_service_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.services s where s.id = new.service_id and s.organization_id = new.organization_id and s.pricing = 'items') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.check_service_item() from public, anon, authenticated;
create trigger service_items_check before insert or update on public.service_items
  for each row execute function private.check_service_item();

-- costs are purchasing information: costs.view to read, + catalogue.manage to write
alter table public.service_items enable row level security;
create policy service_items_select on public.service_items for select to authenticated
  using ((select private.has_permission(organization_id, 'costs.view')));
create policy service_items_insert on public.service_items for insert to authenticated
  with check ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
create policy service_items_update on public.service_items for update to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')))
  with check ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
create policy service_items_delete on public.service_items for delete to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
revoke all on public.service_items from anon;
grant select, insert, update, delete on public.service_items to authenticated;
grant all on public.service_items to service_role;
select private.enable_audit('public.service_items');

-- 3. Quotes and orders of an items service -----------------------------------------------------------
alter table public.quotes drop constraint if exists quotes_service_check;
alter table public.quotes add constraint quotes_service_check check (service in ('gypsum', 'interior', 'exterior', 'items'));
alter table public.contracts drop constraint if exists contracts_service_check;
alter table public.contracts add constraint contracts_service_check check (service in ('gypsum', 'interior', 'exterior', 'items'));

alter table public.quotes add column if not exists service_id uuid references public.services (id) on delete restrict;
alter table public.quotes add constraint quotes_items_service check ((service = 'items') = (service_id is not null));
-- an items quote has one offer (no options)
alter table public.quotes add constraint quotes_items_no_options check (service <> 'items' or options is null);

create trigger services_check before insert or update on public.services
  for each row execute function private.check_service_items();

create or replace function private.check_quote_service()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if current_user in ('authenticated', 'anon')
       and (new.service is distinct from old.service or new.service_id is distinct from old.service_id) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.service_id is not null and not private.items_service_ok(new.organization_id, new.service_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- the service is this organization's, priced by items and active (definer: users may not read services' columns otherwise)
create or replace function private.items_service_ok(p_org uuid, p_service uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.services s where s.id = p_service and s.organization_id = p_org and s.pricing = 'items' and s.is_active)
$$;
revoke all on function private.items_service_ok(uuid, uuid) from public, anon;
grant execute on function private.items_service_ok(uuid, uuid) to authenticated;
revoke all on function private.check_quote_service() from public, anon;
create trigger quotes_service_guard before insert or update of service, service_id on public.quotes
  for each row execute function private.check_quote_service();

-- staff never make a contract from an items quote: the client's acceptance opens the order
create or replace function private.guard_items_contract()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') and new.service = 'items'
     and (tg_op = 'INSERT' or new.service is distinct from old.service) then
    raise exception 'items quote has no contract' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_items_contract() from public, anon;
create trigger contracts_items_guard before insert or update of service on public.contracts
  for each row execute function private.guard_items_contract();

-- 4. Stages of an order: the service's own stages, else supply → install → programming → handover --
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

-- 5. The order: opened by the database when the client accepts an items quote -----------------------
-- client_view.order = { days, warrantyMonths, payments: [{ label, percent, event }] }
-- (event: signing = on acceptance, material_supply = after the supply stage, handover, custom)
create or replace function private.order_terms_ok(p_view jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  o jsonb := p_view -> 'order';
  p jsonb;
  v_sum numeric := 0;
  v_n int := 0;
begin
  if o is null or jsonb_typeof(o) <> 'object' or jsonb_typeof(o -> 'payments') <> 'array' then
    return false;
  end if;
  if coalesce((o ->> 'days')::int, 0) not between 1 and 365 or coalesce((o ->> 'warrantyMonths')::int, -1) not between 0 and 120 then
    return false;
  end if;
  for p in select * from jsonb_array_elements(o -> 'payments') loop
    v_n := v_n + 1;
    if coalesce((p ->> 'percent')::numeric, 0) <= 0 or (p ->> 'percent')::numeric > 100
       or coalesce(p ->> 'event', '') not in ('signing', 'material_supply', 'handover', 'custom')
       or char_length(coalesce(btrim(p ->> 'label'), '')) not between 1 and 120 then
      return false;
    end if;
    v_sum := v_sum + (p ->> 'percent')::numeric;
  end loop;
  return v_n between 1 and 12 and abs(v_sum - 100) < 0.01;
exception when others then
  return false;
end;
$$;
revoke all on function private.order_terms_ok(jsonb) from public, anon;

-- an items quote's version must carry its order terms (checked when saved, so the client never
-- accepts an offer the database can't turn into an order)
create or replace function private.check_items_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.quotes q where q.id = new.quote_id and q.service = 'items')
     and not private.order_terms_ok(new.client_view) then
    raise exception 'invalid order terms' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.check_items_version() from public, anon, authenticated;
create trigger quote_versions_items_check before insert on public.quote_versions
  for each row execute function private.check_items_version();

create or replace function private.create_order(p_quote uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  v public.quote_versions;
  s public.services;
  o jsonb;
  p jsonb;
  v_id uuid;
  v_number text;
  v_seq int := 0;
  v_n int;
  v_rest numeric;
  v_amount numeric;
  v_cost numeric;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null or q.service <> 'items' or q.client_decision is distinct from 'accepted' then
    raise exception 'not an accepted items quote' using errcode = '22023';
  end if;
  if exists (select 1 from public.contracts c where c.quote_id = q.id and c.status <> 'cancelled') then
    return null;
  end if;
  select * into v from public.quote_versions x where x.quote_id = q.id and x.version = q.client_version;
  if v.id is null or not private.order_terms_ok(v.client_view) then
    raise exception 'invalid order terms' using errcode = '22023';
  end if;
  o := v.client_view -> 'order';

  insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, project_type,
                                start_date, duration_days, warranty_months, total, terms, status)
  values (q.organization_id, q.id, v.version, q.client_id, 'items', 'full',
          v_today, (o ->> 'days')::int, (o ->> 'warrantyMonths')::int, v.total, '{}'::jsonb, 'sent')
  returning id, number into v_id, v_number;

  -- the payments: amounts from the agreed percentages, the last absorbs rounding
  v_n := jsonb_array_length(o -> 'payments');
  v_rest := v.total;
  for p in select * from jsonb_array_elements(o -> 'payments') loop
    v_seq := v_seq + 1;
    v_amount := case when v_seq = v_n then v_rest else round(v.total * (p ->> 'percent')::numeric / 100, 2) end;
    v_rest := v_rest - v_amount;
    insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event)
    values (q.organization_id, v_id, v_seq, left(btrim(p ->> 'label'), 120), (p ->> 'percent')::numeric, greatest(v_amount, 0), p ->> 'event');
  end loop;

  -- accepted with the client's own answer on the quote (stages, the signing payment, notifications follow)
  update public.contracts
  set status = 'accepted', accepted_at = q.client_decided_at, accepted_name = q.client_name,
      accepted_ip = q.client_ip, accepted_user_agent = q.client_user_agent
  where id = v_id;
  update public.quotes set status = 'accepted' where id = q.id;

  -- the service's subcontractor: one lump agreement = the items' cost to us
  select * into s from public.services where id = q.service_id;
  if s.subcontractor_id is not null
     and exists (select 1 from public.subcontractors x where x.id = s.subcontractor_id and x.is_active)
     and not exists (select 1 from public.subcontractor_agreements a where a.subcontractor_id = s.subcontractor_id and a.contract_id = v_id) then
    select c.cost into v_cost from public.quote_version_costs c where c.quote_version_id = v.id;
    -- a VAT-registered company prices on his cost before VAT (it claims the VAT back), but pays
    -- a VAT-registered subcontractor his price with VAT: the agreement is what we pay him
    if coalesce(v.vat_percent, 0) > 0 and exists (select 1 from public.subcontractors x where x.id = s.subcontractor_id and x.vat_number is not null) then
      v_cost := round(v_cost * (1 + v.vat_percent / 100), 2);
    end if;
    insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule)
    values (q.organization_id, s.subcontractor_id, v_id, left(s.name_ar || ' — ' || v_number, 1000), 'lump', greatest(coalesce(v_cost, 0), 0), 'progress');
  end if;
  return v_id;
end;
$$;
revoke all on function private.create_order(uuid) from public, anon, authenticated;

-- the client's acceptance (latest body: ID number) opens the order of an items quote
create or replace function public.portal_accept_quote(p_number text, p_token text, p_name text, p_ip text, p_user_agent text, p_version int default null, p_id_number text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
begin
  if p_name is null or char_length(trim(p_name)) < 2 or char_length(p_name) > 160 then
    raise exception 'name required' using errcode = '22023';
  end if;
  q := private.portal_open_quote(p_number, p_token);
  if q.id is null then
    return false;
  end if;
  if q.valid_until is not null and q.valid_until < (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'quote expired' using errcode = '22023';
  end if;
  if q.options is not null then
    if p_version is null or not exists (select 1 from jsonb_array_elements(q.options) e where (e ->> 'version')::int = p_version) then
      raise exception 'choose an option' using errcode = '22023';
    end if;
  elsif p_version is null or p_version <> q.current_version then
    raise exception 'offer changed' using errcode = '22023';
  end if;
  perform private.portal_take_client_id(q.client_id, p_id_number);
  update public.quotes
  set client_decision = 'accepted', client_decided_at = now(), client_name = trim(p_name), client_note = null,
      client_version = p_version, client_ip = left(p_ip, 64), client_user_agent = left(p_user_agent, 400)
  where id = q.id;
  insert into public.audit_log (organization_id, actor_id, action, table_name, record_id, after)
  values (q.organization_id, null, 'client_accept_quote', 'quotes', q.id::text,
          jsonb_build_object('name', trim(p_name), 'ip', left(p_ip, 64), 'version', p_version));
  if q.service = 'items' then
    perform private.create_order(q.id);
  end if;
  return true;
end;
$$;
revoke all on function public.portal_accept_quote(text, text, text, text, text, int, text) from public, anon, authenticated;
grant execute on function public.portal_accept_quote(text, text, text, text, text, int, text) to service_role;

-- 7. A work order takes no additional works: the quote is the whole agreement (owner) — more
--    items are a new quote (definer: users never read another way to the contract's service)
create or replace function private.guard_items_addendum()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.contracts c where c.id = new.contract_id and c.service = 'items') then
    raise exception 'work order has no addenda' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_items_addendum() from public, anon, authenticated;
create trigger addenda_items_guard before insert or update of contract_id on public.addenda
  for each row execute function private.guard_items_addendum();

-- 8. One notice for one answer: a work order is opened by the client's acceptance of the quote,
--    which already told staff (quote_accepted) — no second «accepted the contract»
create or replace function private.notify_on_contract()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'accepted' and old.status <> 'accepted' and new.service <> 'items' then
    perform private.notify(new.organization_id, 'quotes.view', 'contract_accepted',
      jsonb_build_object('number', new.number, 'name', new.accepted_name), '/contracts/' || new.number, 'contract:' || new.id, new.id);
  end if;
  return null;
end;
$$;
