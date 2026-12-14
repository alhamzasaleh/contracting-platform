-- The subcontractor of an items quote, from his own quote (owner, Dec 2026 — the cameras quote
-- Q-2026-005 was sent while its service had no subcontractor: on acceptance no agreement would open).
--
--  * The subcontractor is matched or added from what his quote says — VAT number, then unified
--    number (`subcontractors.cr_number`, new), then the name folded — `public.ensure_subcontractor`;
--    our own numbers (printed in his «client» box) are never taken as his; an empty number on file
--    is filled, never replaced; a name on file with another VAT number is never linked by itself.
--  * A service may have several subcontractors (`service_subcontractors`); `services.subcontractor_id`
--    stays the default for quotes built from the saved items.
--  * Each items quote carries its own subcontractor and his payment terms (`quotes.subcontractor_id`,
--    `quote_sub_terms.terms`: [{percent, event: signing | stage, stage}] — percentages only, costs.view), written
--    only by `public.set_quote_subcontractor`. Issuing / sending needs one (the quote's or the
--    service's default).
--  * On the client's acceptance the agreement opens with the quote's subcontractor on a `stages`
--    schedule: `subcontractor_dues` (the terms, else a copy of the client's payments), the last
--    absorbing the rounding. A due falls due at acceptance (signing) or when the client receives its
--    stage (or the final stage, whatever is left); it then becomes earned work (subcontractor_work,
--    so his account, statement and page follow) and finance.manage is told (`subcontractor_due`,
--    reminders at 7 / 14 / 30 days). No automatic progress on such an agreement; paying more than is
--    due is allowed, never more than the agreement. A cancelled order drops the dues not yet due and
--    tells finance what was paid ahead.
--  * His own page shows his schedule.

-- 1. The unified number on his card -------------------------------------------------------------
alter table public.subcontractors add column if not exists cr_number text check (cr_number ~ '^[0-9]{10}$');

-- 2. Several subcontractors per service ---------------------------------------------------------
create table public.service_subcontractors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  service_id uuid not null references public.services (id) on delete cascade,
  subcontractor_id uuid not null references public.subcontractors (id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  unique (service_id, subcontractor_id)
);
create index service_subcontractors_sub_idx on public.service_subcontractors (subcontractor_id);
alter table public.service_subcontractors enable row level security;
create policy service_subcontractors_select on public.service_subcontractors for select to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.view')));
create policy service_subcontractors_insert on public.service_subcontractors for insert to authenticated
  with check ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
create policy service_subcontractors_delete on public.service_subcontractors for delete to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
revoke all on public.service_subcontractors from anon;
grant select, insert, delete on public.service_subcontractors to authenticated;
grant all on public.service_subcontractors to service_role;

create or replace function private.check_service_subcontractor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.services s where s.id = new.service_id and s.organization_id = new.organization_id and s.pricing = 'items')
     or not exists (select 1 from public.subcontractors x where x.id = new.subcontractor_id and x.organization_id = new.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.check_service_subcontractor() from public;
grant execute on function private.check_service_subcontractor() to authenticated, service_role;
create trigger service_subcontractors_check before insert on public.service_subcontractors
  for each row execute function private.check_service_subcontractor();
select private.enable_audit('public.service_subcontractors');

-- the service's current default and every subcontractor priced on it already belong to it
insert into public.service_subcontractors (organization_id, service_id, subcontractor_id)
select s.organization_id, s.id, s.subcontractor_id from public.services s
where s.pricing = 'items' and s.subcontractor_id is not null
on conflict do nothing;

-- 3. The order's stages of an items service (one rule for the project's stages and the terms) ----
create or replace function private.items_stages(p_org uuid, p_service uuid)
returns table (seq int, name text, payment_event text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
  select (row_number() over (order by ss.sort_order, ss.created_at))::int, ss.name_ar,
         case
           when ss.kind = 'handover' then 'handover'
           when ss.name_ar like '%توريد%' then 'material_supply'
         end
  from public.service_stages ss
  where ss.service_id = p_service and ss.organization_id = p_org;
  if not found then
    return query
    select d.seq, d.name, d.ev
    from (values (1, 'توريد الأجهزة', 'material_supply'::text), (2, 'التمديد والتركيب', null), (3, 'البرمجة والتشغيل', null), (4, 'التسليم', 'handover')) as d(seq, name, ev);
  end if;
end;
$$;
revoke all on function private.items_stages(uuid, uuid) from public;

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
    return query select * from private.items_stages(c.organization_id, v_service);
    return;
  end if;
  return query select * from private.service_template(c.organization_id, c.service);
end;
$$;

-- the stages a subcontractor's payment can be tied to, for the editor (quotes.view)
create or replace function public.items_service_stages(p_service uuid)
returns table (seq int, name text, payment_event text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select s.organization_id into v_org from public.services s where s.id = p_service and s.pricing = 'items';
  if v_org is null or not private.has_permission(v_org, 'quotes.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query select * from private.items_stages(v_org, p_service);
end;
$$;
revoke all on function public.items_service_stages(uuid) from public, anon;
grant execute on function public.items_service_stages(uuid) to authenticated, service_role;

-- 4. Matching or adding the subcontractor ---------------------------------------------------------
-- a name folded for matching: letters / digits only, Arabic letter forms unified, words that only
-- say what kind of company it is dropped
create or replace function private.fold_company_name(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(string_agg(t.w, '' order by t.n), '')
  from regexp_split_to_table(
         regexp_replace(translate(lower(coalesce(p, '')), 'أإآٱةىـ', 'ااااهي'), '[^ء-ي0-9a-z]+', ' ', 'g'), ' ')
       with ordinality as t(w, n)
  where t.w <> '' and t.w not in ('مؤسسه', 'موسسه', 'شركه', 'للتجاره', 'التجاريه', 'للمقاولات', 'est', 'establishment', 'co', 'company', 'corp', 'ltd', 'llc', 'trading')
$$;

create or replace function public.ensure_subcontractor(p_org uuid, p_name text, p_vat text default null, p_cr text default null,
                                                     p_id uuid default null, p_service uuid default null)
returns table (id uuid, matched text, created boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.organizations;
  v_name text := left(btrim(coalesce(p_name, '')), 160);
  v_vat text := nullif(regexp_replace(coalesce(p_vat, ''), '[^0-9]', '', 'g'), '');
  v_cr text := nullif(regexp_replace(coalesce(p_cr, ''), '[^0-9]', '', 'g'), '');
  v_id uuid;
  v_how text;
  v_new boolean := false;
begin
  if p_org is null or not ((private.has_permission(p_org, 'quotes.manage') or private.has_permission(p_org, 'catalogue.manage'))
                           and private.has_permission(p_org, 'costs.view')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- one at a time per organization: two saves of his quote at once never make him twice
  perform pg_advisory_xact_lock(hashtext('ensure_subcontractor:' || p_org::text));
  select * into o from public.organizations where organizations.id = p_org;
  -- never our own numbers (his quote prints them in its «client» box), never a malformed one
  if v_vat is not null and (v_vat = o.vat_number or v_vat !~ '^3[0-9]{13}3$') then
    v_vat := null;
  end if;
  if v_cr is not null and (v_cr = o.cr_number or v_cr !~ '^[0-9]{10}$') then
    v_cr := null;
  end if;
  if p_id is not null then
    select s.id into v_id from public.subcontractors s where s.id = p_id and s.organization_id = p_org;
    if v_id is null then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    v_how := 'picked';
  end if;
  if v_id is null and v_vat is not null then
    select s.id into v_id from public.subcontractors s where s.organization_id = p_org and s.vat_number = v_vat order by s.created_at limit 1;
    v_how := case when v_id is not null then 'vat' end;
  end if;
  if v_id is null and v_cr is not null then
    select s.id into v_id from public.subcontractors s where s.organization_id = p_org and s.cr_number = v_cr order by s.created_at limit 1;
    -- the same unified number with another VAT number on file: the user says which
    if v_id is not null and v_vat is not null and exists (select 1 from public.subcontractors s where s.id = v_id and s.vat_number is not null and s.vat_number <> v_vat) then
      raise exception 'subcontractor number taken' using errcode = '23505';
    end if;
    v_how := case when v_id is not null then 'cr' end;
  end if;
  if v_id is null then
    if char_length(v_name) < 2 then
      raise exception 'subcontractor name required' using errcode = '22023';
    end if;
    -- an active one first (the editor lists active ones); two of them with that name → the user picks
    select s.id into v_id from public.subcontractors s
    where s.organization_id = p_org and private.fold_company_name(s.name) = private.fold_company_name(v_name)
      and private.fold_company_name(v_name) <> ''
    order by s.is_active desc, s.created_at limit 1;
    if (select count(*) from public.subcontractors s
        where s.organization_id = p_org and s.is_active
          and private.fold_company_name(s.name) = private.fold_company_name(v_name)
          and private.fold_company_name(v_name) <> '') > 1 then
      raise exception 'subcontractor name taken' using errcode = '23505';
    end if;
    if v_id is not null then
      -- the same name with another VAT or unified number on file: the user says which (never linked by itself)
      if exists (select 1 from public.subcontractors s where s.id = v_id
                 and (v_vat is not null and s.vat_number is not null and s.vat_number <> v_vat
                      or v_cr is not null and s.cr_number is not null and s.cr_number <> v_cr)) then
        raise exception 'subcontractor name taken' using errcode = '23505';
      end if;
      v_how := 'name';
    end if;
  end if;
  -- a stopped subcontractor is never taken by itself: the user turns him on again first
  if v_id is not null and not exists (select 1 from public.subcontractors s where s.id = v_id and s.is_active) then
    raise exception 'subcontractor inactive' using errcode = '22023';
  end if;
  if v_id is null then
    if exists (select 1 from public.subcontractors s where s.organization_id = p_org and s.name = v_name) then
      raise exception 'subcontractor name taken' using errcode = '23505';
    end if;
    insert into public.subcontractors (organization_id, name, vat_number, cr_number, created_by)
    values (p_org, v_name, v_vat, v_cr, auth.uid())
    returning subcontractors.id into v_id;
    v_new := true;
  else
    -- an empty number on file is filled, never replaced, never one another card holds
    update public.subcontractors s
    set vat_number = coalesce(s.vat_number, case when not exists (select 1 from public.subcontractors x where x.organization_id = p_org and x.vat_number = v_vat) then v_vat end),
        cr_number = coalesce(s.cr_number, case when not exists (select 1 from public.subcontractors x where x.organization_id = p_org and x.cr_number = v_cr) then v_cr end)
    where s.id = v_id and ((s.vat_number is null and v_vat is not null) or (s.cr_number is null and v_cr is not null));
  end if;
  if p_service is not null then
    if not exists (select 1 from public.services s where s.id = p_service and s.organization_id = p_org and s.pricing = 'items') then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    insert into public.service_subcontractors (organization_id, service_id, subcontractor_id, created_by)
    values (p_org, p_service, v_id, auth.uid()) on conflict do nothing;
    update public.services s set subcontractor_id = v_id where s.id = p_service and s.subcontractor_id is null;
  end if;
  return query select v_id, v_how, v_new;
end;
$$;
revoke all on function public.ensure_subcontractor(uuid, text, text, text, uuid, uuid) from public, anon;
grant execute on function public.ensure_subcontractor(uuid, text, text, text, uuid, uuid) to authenticated, service_role;

-- 5. The quote's subcontractor and his terms -----------------------------------------------------
alter table public.quotes
  add column if not exists subcontractor_id uuid references public.subcontractors (id) on delete set null;

-- his payment terms are what we pay him: a table of their own, read with costs.view (never on the
-- quote row, which quotes.view reads — and its audit rows with it)
create table public.quote_sub_terms (
  quote_id uuid primary key references public.quotes (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  terms jsonb not null check (jsonb_typeof(terms) = 'array'),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);
alter table public.quote_sub_terms enable row level security;
create policy quote_sub_terms_select on public.quote_sub_terms for select to authenticated
  using ((select private.has_permission(organization_id, 'quotes.view')) and (select private.has_permission(organization_id, 'costs.view')));
revoke all on public.quote_sub_terms from anon, authenticated;
grant select on public.quote_sub_terms to authenticated;
grant all on public.quote_sub_terms to service_role;
select private.enable_audit('public.quote_sub_terms');

-- users never write them: only set_quote_subcontractor (a definer)
create or replace function private.guard_quote_subcontractor()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' and new.subcontractor_id is not null
       or tg_op = 'UPDATE' and new.subcontractor_id is distinct from old.subcontractor_id then
      raise exception 'the quote''s subcontractor is set by set_quote_subcontractor' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
grant execute on function private.guard_quote_subcontractor() to authenticated, service_role;
create trigger quotes_subcontractor_guard before insert or update on public.quotes
  for each row execute function private.guard_quote_subcontractor();

-- terms: [{percent > 0, event signing | stage, stage = one of the order's stages}], Σ = 100, signing
-- first, each stage once and in the stages' order, ≤ 12
create or replace function private.sub_terms_ok(p_org uuid, p_service uuid, p_terms jsonb, p_contract uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  e jsonb;
  i int := 0;
  v_sum numeric := 0;
  v_last int := 0;
  v_seq int;
  v_pct numeric;
begin
  if p_terms is null then
    return true;
  end if;
  if jsonb_typeof(p_terms) <> 'array' or jsonb_array_length(p_terms) not between 1 and 12 then
    return false;
  end if;
  for e in select x from jsonb_array_elements(p_terms) x loop
    i := i + 1;
    if jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'percent') <> 'number'
       or exists (select 1 from jsonb_object_keys(e) k where k not in ('percent', 'event', 'stage')) then
      return false;
    end if;
    v_pct := (e ->> 'percent')::numeric;
    -- two decimals at most: his dues keep percent(5,2), so a third decimal would round them past 100
    if v_pct <= 0 or v_pct > 100 or v_pct <> round(v_pct, 2) then
      return false;
    end if;
    v_sum := v_sum + v_pct;
    if e ->> 'event' = 'signing' then
      if i <> 1 or e ? 'stage' then
        return false;
      end if;
    elsif e ->> 'event' = 'stage' then
      -- an accepted order's own stages (copied when the client accepted), else the service's
      if p_contract is not null then
        select st.seq into v_seq from public.project_stages st where st.contract_id = p_contract and st.name = e ->> 'stage' order by st.seq limit 1;
      else
        select t.seq into v_seq from private.items_stages(p_org, p_service) t where t.name = e ->> 'stage';
      end if;
      if v_seq is null or v_seq <= v_last then
        return false;
      end if;
      v_last := v_seq;
    else
      return false;
    end if;
  end loop;
  return abs(v_sum - 100) < 0.01;
end;
$$;
revoke all on function private.sub_terms_ok(uuid, uuid, jsonb, uuid) from public;

-- 6. His schedule ----------------------------------------------------------------------------------
alter table public.subcontractor_agreements drop constraint if exists subcontractor_agreements_schedule_check;
alter table public.subcontractor_agreements add constraint subcontractor_agreements_schedule_check
  check (schedule in ('weekly', 'progress', 'stages'));

create table public.subcontractor_dues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  agreement_id uuid not null references public.subcontractor_agreements (id) on delete cascade,
  contract_id uuid not null references public.contracts (id) on delete cascade,
  seq int not null check (seq between 1 and 12),
  percent numeric(5, 2) not null check (percent > 0 and percent <= 100),
  amount numeric(14, 2) not null check (amount >= 0),
  event text not null check (event in ('signing', 'stage')),
  stage text check (char_length(stage) <= 200),
  due_at timestamptz,
  work_id uuid references public.subcontractor_work (id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  unique (agreement_id, seq),
  check ((event = 'stage') = (stage is not null))
);
create index subcontractor_dues_contract_idx on public.subcontractor_dues (contract_id);
alter table public.subcontractor_dues enable row level security;
create policy subcontractor_dues_select on public.subcontractor_dues for select to authenticated
  using ((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')));
create policy subcontractor_dues_project_scope on public.subcontractor_dues as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, contract_id))
  with check (private.can_access_contract(organization_id, contract_id));
revoke all on public.subcontractor_dues from anon, authenticated;
grant select on public.subcontractor_dues to authenticated;
grant all on public.subcontractor_dues to service_role;
select private.enable_audit('public.subcontractor_dues');

-- a due's earned work keeps the due's own amount (the schedule absorbs the rounding on its last line)
create or replace function private.price_subcontractor_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_others numeric;
  v_due boolean := coalesce(current_setting('app.sub_due', true), '') = 'on';
begin
  select * into g from public.subcontractor_agreements where id = new.agreement_id for update;
  if g.status = 'closed' then
    raise exception 'the agreement is closed' using errcode = '22023';
  end if;
  -- an agreement paid by its schedule earns only from its dues
  if g.schedule = 'stages' and not v_due then
    raise exception 'the agreement is paid by its schedule' using errcode = '22023';
  end if;
  if g.basis = 'per_m2' then
    if new.quantity_m2 is null then
      raise exception 'enter the executed area' using errcode = '22023';
    end if;
    select coalesce(sum(w.quantity_m2), 0) into v_others from public.subcontractor_work w
    where w.agreement_id = g.id and w.id <> new.id;
    if v_others + new.quantity_m2 > coalesce(g.quantity_m2, 0) + 0.01 then
      raise exception 'more than the agreement (area)' using errcode = '22023';
    end if;
    new.percent := null;
    if tg_op = 'UPDATE' and coalesce(current_setting('app.measure_sub', true), '') = 'on' and coalesce(old.quantity_m2, 0) > 0 then
      new.amount := round(old.amount * new.quantity_m2 / old.quantity_m2, 2);
    else
      new.amount := round(new.quantity_m2 * g.rate, 2);
    end if;
  else
    if new.percent is null then
      raise exception 'enter the share of the job done' using errcode = '22023';
    end if;
    select coalesce(sum(w.percent), 0) into v_others from public.subcontractor_work w
    where w.agreement_id = g.id and w.id <> new.id;
    -- a due's share comes from his schedule (its amounts add up to the agreement by construction)
    if not v_due and v_others + new.percent > 100.01 then
      raise exception 'more than the agreement (share)' using errcode = '22023';
    end if;
    new.quantity_m2 := null;
    if not v_due then
      new.amount := round(g.rate * new.percent / 100, 2);
    end if;
  end if;
  return new;
end;
$$;

-- what an agreement is worth to him (lump sum, or rate × agreed area)
create or replace function private.agreement_value(g public.subcontractor_agreements)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when g.basis = 'lump' then g.rate else round(g.rate * coalesce(g.quantity_m2, 0), 2) end
$$;

-- a due falls due: its earned work, and finance is told
create or replace function private.mark_sub_due(p_due uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.subcontractor_dues;
  v_work uuid;
  v_number text;
  v_sub record;
  v_left numeric;
begin
  select * into d from public.subcontractor_dues where id = p_due for update;
  if d.id is null or d.due_at is not null then
    return;
  end if;
  perform set_config('app.sub_due', 'on', true);
  insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount, note, auto)
  values (d.organization_id, d.agreement_id, (now() at time zone 'Asia/Riyadh')::date, d.percent, d.amount,
          'الدفعة ' || d.seq || ' · ' || case when d.event = 'signing' then 'عند الموافقة على العرض' else 'عند استلام العميل مرحلة ' || d.stage end, true)
  returning id into v_work;
  perform set_config('app.sub_due', '', true);
  update public.subcontractor_dues set due_at = now(), work_id = v_work where id = d.id;
  -- what is left to pay him of it (paid oldest first: an advance he already had covers it)
  select least(d.amount, greatest(
           (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = d.agreement_id)
         - (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p where p.agreement_id = d.agreement_id), 0))
  into v_left;
  if v_left <= 0.005 then
    return;
  end if;
  select c.number into v_number from public.contracts c where c.id = d.contract_id;
  select s.name, s.number into v_sub from public.subcontractor_agreements a join public.subcontractors s on s.id = a.subcontractor_id where a.id = d.agreement_id;
  perform private.notify(d.organization_id, 'finance.manage', 'subcontractor_due',
    jsonb_build_object('number', v_number, 'name', v_sub.name, 'amount', round(v_left, 2), 'seq', d.seq, 'stage', d.stage),
    '/purchases/subcontractors?s=' || v_sub.number, 'sub_due:' || d.id, d.contract_id, 'costs.view');
end;
$$;
revoke all on function private.mark_sub_due(uuid) from public;

-- the agreement of an accepted items order: the quote's subcontractor (else the service's default),
-- worth what we pay him, on a schedule from the quote's terms (else a copy of the client's payments)
create or replace function private.open_items_agreement(p_contract uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  q public.quotes;
  v public.quote_versions;
  s public.services;
  v_sub uuid;
  v_cost numeric;
  v_ag uuid;
  v_terms jsonb;
  v_final text;
  v_supply text;
  t jsonb;
  v_n int;
  v_i int := 0;
  v_rest numeric;
  v_amount numeric;
  v_due uuid;
begin
  select * into c from public.contracts where id = p_contract for update;
  if c.id is null or c.service <> 'items' or c.status <> 'accepted' then
    return null;
  end if;
  if exists (select 1 from public.subcontractor_agreements a where a.contract_id = c.id) then
    return null;
  end if;
  select * into q from public.quotes where id = c.quote_id;
  select * into s from public.services where id = q.service_id;
  v_sub := coalesce(q.subcontractor_id, s.subcontractor_id);
  if v_sub is null or not exists (select 1 from public.subcontractors x where x.id = v_sub and x.is_active) then
    return null;
  end if;
  select * into v from public.quote_versions x where x.quote_id = q.id and x.version = c.quote_version;
  select x.cost into v_cost from public.quote_version_costs x where x.quote_version_id = v.id;
  -- a VAT-registered company prices on his cost before VAT (it claims the VAT back), but pays a
  -- VAT-registered subcontractor his price with VAT …and his VAT on the lines his quote charged it on
  -- (`subVat`) when his VAT number isn't on file; an unregistered company already has it in the cost
  if coalesce(v.vat_percent, 0) > 0 and exists (select 1 from public.subcontractors x where x.id = v_sub and x.vat_number is not null) then
    v_cost := round(v_cost * (1 + v.vat_percent / 100), 2);
  elsif coalesce(v.vat_percent, 0) > 0 then
    v_cost := v_cost + round(coalesce((
      select sum((l ->> 'qty')::numeric * (l ->> 'cost')::numeric)
      from jsonb_array_elements(coalesce(v.selection -> 'lines', '[]'::jsonb)) l
      where coalesce((l ->> 'subVat')::boolean, false)
    ), 0) * v.vat_percent / 100, 2);
  end if;
  v_cost := round(coalesce(v_cost, 0), 2);
  if v_cost <= 0 then
    return null;
  end if;
  insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule, auto_progress)
  values (c.organization_id, v_sub, c.id, left(s.name_ar, 1000), 'lump', v_cost, 'stages', false)
  returning id into v_ag;

  -- the terms: his own, else the client's payments mapped onto the order's stages
  select x.terms into v_terms from public.quote_sub_terms x where x.quote_id = q.id;
  if v_terms is null then
    select st.name into v_final from public.project_stages st where st.contract_id = c.id order by st.is_final desc, st.seq desc limit 1;
    select st.name into v_supply from public.project_stages st where st.contract_id = c.id and st.payment_event = 'material_supply' order by st.seq limit 1;
    select coalesce(jsonb_agg(jsonb_build_object('percent', x.pct) || case when x.stage is null then jsonb_build_object('event', 'signing')
                                                                          else jsonb_build_object('event', 'stage', 'stage', x.stage) end
                              order by x.ord), '[]'::jsonb)
    into v_terms
    from (
      -- in the stages' order (the advance first), whatever the client's payments' order: the same rows
      -- as `defaultSubTerms` on screen (a «حسب الاتفاق» payment goes with the last stage — Abdulaziz, Dec 2026)
      select y.pct, y.stage,
             case when y.stage is null then 0
                  else coalesce((select min(st.seq) from public.project_stages st where st.contract_id = c.id and st.name = y.stage), 2147483647) end as ord
      from (
        select sum(p.percent) as pct,
               case when p.due_event = 'signing' then null
                    when p.due_event = 'material_supply' and v_supply is not null then v_supply
                    else v_final end as stage
        from public.contract_payments p
        where p.contract_id = c.id and p.kind = 'schedule'
        group by 2
      ) y
    ) x;
  end if;
  v_n := jsonb_array_length(v_terms);
  v_rest := v_cost;
  for t in select x from jsonb_array_elements(v_terms) x loop
    v_i := v_i + 1;
    v_amount := case when v_i = v_n then v_rest else round(v_cost * (t ->> 'percent')::numeric / 100, 2) end;
    v_rest := v_rest - v_amount;
    insert into public.subcontractor_dues (organization_id, agreement_id, contract_id, seq, percent, amount, event, stage)
    values (c.organization_id, v_ag, c.id, v_i, (t ->> 'percent')::numeric, greatest(v_amount, 0), t ->> 'event',
            case when t ->> 'event' = 'stage' then t ->> 'stage' end);
  end loop;
  -- a stage his terms name that the order doesn't have (the service's stages changed after the quote)
  perform private.realign_sub_dues(c.id);
  -- already due: the advance (the client accepted), and stages the client already received
  for v_due in
    select d.id from public.subcontractor_dues d
    where d.agreement_id = v_ag
      and (d.event = 'signing'
           or exists (select 1 from public.project_stages st where st.contract_id = c.id and st.status = 'confirmed'
                      and (st.name = d.stage or st.is_final)))
    order by d.seq
  loop
    perform private.mark_sub_due(v_due);
  end loop;
  return v_ag;
end;
$$;
revoke all on function private.open_items_agreement(uuid) from public;

create or replace function public.set_quote_subcontractor(p_quote uuid, p_subcontractor uuid, p_terms jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  c public.contracts;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null or not private.has_permission(q.organization_id, 'quotes.manage') or not private.has_permission(q.organization_id, 'costs.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if q.service <> 'items' then
    raise exception 'not an items quote' using errcode = '22023';
  end if;
  select * into c from public.contracts x where x.quote_id = q.id and x.status <> 'cancelled' order by x.created_at desc limit 1;
  if c.id is not null and not private.can_access_contract(q.organization_id, c.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if c.id is not null and exists (select 1 from public.subcontractor_agreements a where a.contract_id = c.id) then
    raise exception 'the order''s agreement already exists' using errcode = '22023';
  end if;
  if p_subcontractor is not null and not exists (
    select 1 from public.subcontractors s where s.id = p_subcontractor and s.organization_id = q.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_subcontractor is not null and not exists (select 1 from public.subcontractors s where s.id = p_subcontractor and s.is_active) then
    raise exception 'subcontractor inactive' using errcode = '22023';
  end if;
  if p_subcontractor is null and c.id is not null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if (p_terms is not null and jsonb_typeof(p_terms) = 'null') then
    p_terms := null;
  end if;
  -- an offer on the client's screen keeps its subcontractor: a change comes with a new version (back to draft)
  if (c.id is null or c.status <> 'accepted') and q.status not in ('draft', 'pending_approval') then
    raise exception 'the quote is issued' using errcode = '22023';
  end if;
  if not private.sub_terms_ok(q.organization_id, q.service_id, p_terms, case when c.status = 'accepted' then c.id end) then
    raise exception 'invalid payment terms' using errcode = '22023';
  end if;
  update public.quotes set subcontractor_id = p_subcontractor where id = q.id;
  if p_subcontractor is null or p_terms is null then
    delete from public.quote_sub_terms where quote_id = q.id;
  else
    insert into public.quote_sub_terms (quote_id, organization_id, terms, created_by) values (q.id, q.organization_id, p_terms, auth.uid())
    on conflict (quote_id) do update set terms = excluded.terms;
  end if;
  if p_subcontractor is not null then
    insert into public.service_subcontractors (organization_id, service_id, subcontractor_id, created_by)
    values (q.organization_id, q.service_id, p_subcontractor, auth.uid()) on conflict do nothing;
  end if;
  -- accepted without one (Q-2026-005): linking him opens the agreement now
  if c.id is not null and c.status = 'accepted' then
    perform private.open_items_agreement(c.id);
  end if;
end;
$$;
revoke all on function public.set_quote_subcontractor(uuid, uuid, jsonb) from public, anon;
grant execute on function public.set_quote_subcontractor(uuid, uuid, jsonb) to authenticated, service_role;

-- 7. The order opens his agreement (replaces the service-default block of create_order) ---------
create or replace function private.create_order(p_quote uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  v public.quote_versions;
  o jsonb;
  p jsonb;
  v_id uuid;
  v_number text;
  v_seq int := 0;
  v_n int;
  v_rest numeric;
  v_amount numeric;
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

  -- the quote's subcontractor (else the service's default): his agreement and its schedule
  perform private.open_items_agreement(v_id);
  return v_id;
end;
$$;

-- 8. Issuing / sending an items quote needs a subcontractor -------------------------------------
create or replace function private.items_quote_has_subcontractor(q public.quotes)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select q.service <> 'items'
      or exists (select 1 from public.subcontractors x
                 where x.id = coalesce(q.subcontractor_id, (select s.subcontractor_id from public.services s where s.id = q.service_id))
                   and x.is_active)
$$;
revoke all on function private.items_quote_has_subcontractor(public.quotes) from public;

CREATE OR REPLACE FUNCTION public.issue_quote(p_quote uuid, p_valid_until date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  q public.quotes;
  v int;
  v_min numeric;
  v_margin numeric;
  v_discount numeric;
  v_decider boolean;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null or not private.has_permission(q.organization_id, 'quotes.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if q.status = 'accepted' then
    raise exception 'an accepted quote can''t be issued again' using errcode = '22023';
  end if;
  if q.current_version = 0 then
    raise exception 'nothing to issue' using errcode = '22023';
  end if;
  if p_valid_until is not null and (p_valid_until < current_date or p_valid_until > current_date + 366) then
    raise exception 'invalid validity date' using errcode = '22023';
  end if;
  -- an items quote goes to the client only with the subcontractor who supplies it (owner, Dec 2026)
  if not private.items_quote_has_subcontractor(q) then
    raise exception 'the items quote needs a subcontractor' using errcode = '22023';
  end if;
  if q.service = 'items' and not private.sub_terms_ok(q.organization_id, q.service_id, (select x.terms from public.quote_sub_terms x where x.quote_id = q.id)) then
    raise exception 'invalid payment terms' using errcode = '22023';
  end if;
  select s.min_margin_percent into v_min from public.pricing_settings s where s.organization_id = q.organization_id;
  v_min := coalesce(v_min, 20);
  v_decider := private.has_permission(q.organization_id, 'approvals.decide');
  foreach v in array private.offered_versions(q.id) loop
    if not exists (select 1 from public.quote_versions x where x.quote_id = q.id and x.version = v) then
      raise exception 'option is not a version of this quote' using errcode = '22023';
    end if;
    if exists (select 1 from public.quote_versions x where x.quote_id = q.id and x.version = v and x.problems > 0) then
      raise exception 'unpriced items' using errcode = '22023';
    end if;
    if exists (select 1 from public.approvals a where a.entity = 'quote' and a.entity_id = q.id
               and a.status in ('pending', 'rejected') and a.details ->> 'version' = v::text) then
      raise exception 'waiting for the owner''s approval' using errcode = '22023';
    end if;
    -- the owner approves by issuing; anyone else needs an approved request
    if not v_decider then
      select c.margin_percent, x.discount into v_margin, v_discount
      from public.quote_versions x left join public.quote_version_costs c on c.quote_version_id = x.id
      where x.quote_id = q.id and x.version = v;
      if (v_margin is null or v_margin < v_min
          or private.manual_line_below_min((select x.id from public.quote_versions x where x.quote_id = q.id and x.version = v), v_min))
        and not exists (
        select 1 from public.approvals a where a.entity = 'quote' and a.entity_id = q.id and a.kind = 'quote_margin'
          and a.status = 'approved' and a.details ->> 'version' = v::text) then
        raise exception 'the margin needs the owner''s approval' using errcode = '22023';
      end if;
      if coalesce(v_discount, 0) > 0 and not exists (
        select 1 from public.approvals a where a.entity = 'quote' and a.entity_id = q.id and a.kind = 'quote_discount'
          and a.status = 'approved' and a.details ->> 'version' = v::text) then
        raise exception 'the discount needs the owner''s approval' using errcode = '22023';
      end if;
    end if;
  end loop;
  update public.quotes set status = 'issued', valid_until = coalesce(p_valid_until, valid_until) where id = q.id;
  -- issued again = the client's change request has been answered: his page shows the offer with its buttons
  update public.quotes
  set client_decision = null, client_decided_at = null, client_version = null, client_name = null,
      client_note = null, client_ip = null, client_user_agent = null
  where id = q.id and client_decision = 'changes_requested';
end;
$function$;

create or replace function public.issue_quote_link(p_quote uuid, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  v_id uuid;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null or not private.has_permission(q.organization_id, 'quotes.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid link' using errcode = '22023';
  end if;
  if q.status <> 'issued' then
    raise exception 'quote not issued' using errcode = '22023';
  end if;
  if exists (select 1 from public.contracts c where c.quote_id = q.id and c.status <> 'cancelled') then
    raise exception 'a contract exists: send it from the contract' using errcode = '22023';
  end if;
  if not private.items_quote_has_subcontractor(q) then
    raise exception 'the items quote needs a subcontractor' using errcode = '22023';
  end if;
  if q.service = 'items' and not private.sub_terms_ok(q.organization_id, q.service_id, (select x.terms from public.quote_sub_terms x where x.quote_id = q.id)) then
    raise exception 'invalid payment terms' using errcode = '22023';
  end if;
  insert into public.client_portal_links (organization_id, quote_id, token_hash, expires_at)
  values (q.organization_id, q.id, p_token_hash, private.quote_link_expiry(q.valid_until))
  returning id into v_id;
  update public.client_portal_links set revoked_at = now()
  where quote_id = q.id and revoked_at is null and id <> v_id and not single;
  return v_id;
end;
$$;

-- 9. A stage the client receives makes its payment due; the final stage what is left -------------
create or replace function private.sub_dues_on_stage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_due uuid;
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    -- waits for a subcontractor being linked to this order at this moment (open_items_agreement locks it)
    perform 1 from public.contracts c where c.id = new.contract_id for share;
    for v_due in
      select d.id from public.subcontractor_dues d
      join public.subcontractor_agreements a on a.id = d.agreement_id and a.status = 'active'
      where d.contract_id = new.contract_id and d.due_at is null
        and (d.stage = new.name or new.is_final)
      order by d.seq
    loop
      perform private.mark_sub_due(v_due);
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function private.sub_dues_on_stage() from public;
create trigger project_stages_sub_dues after update of status on public.project_stages
  for each row execute function private.sub_dues_on_stage();

-- 10. Never more than the agreement on a scheduled agreement (more than is due: a warning on screen)
create or replace function private.cap_sub_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_others numeric;
  v_cap numeric;
begin
  select * into g from public.subcontractor_agreements where id = new.agreement_id for update;
  if g.schedule <> 'stages' then
    return new;
  end if;
  select coalesce(sum(p.amount), 0) into v_others from public.subcontractor_payments p where p.agreement_id = g.id and p.id <> new.id;
  -- open: up to the agreement (more than is due is a warning on screen); closed (a cancelled order):
  -- up to what he earned
  v_cap := case when g.status = 'closed'
                then (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = g.id)
                else private.agreement_value(g) end;
  if v_others + new.amount > v_cap + 0.005 then
    -- a closed agreement: no more than he earned — said apart (Munira, Dec 2026)
    if g.status = 'closed' then
      raise exception 'more than he earned on a closed agreement' using errcode = '22023';
    end if;
    raise exception 'more than the agreement' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.cap_sub_payment() from public;
grant execute on function private.cap_sub_payment() to authenticated, service_role;
create trigger subcontractor_payments_cap before insert or update of amount, agreement_id on public.subcontractor_payments
  for each row execute function private.cap_sub_payment();

-- users never re-price or re-schedule a scheduled agreement (closing it stays theirs)
create or replace function private.guard_scheduled_agreement()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and ((old.schedule = 'stages' and (new.schedule, new.rate, new.basis, new.quantity_m2, new.contract_id, new.subcontractor_id, new.auto_progress)
                                       is distinct from (old.schedule, old.rate, old.basis, old.quantity_m2, old.contract_id, old.subcontractor_id, old.auto_progress))
          or (old.schedule <> 'stages' and new.schedule = 'stages')) then
    raise exception 'the agreement is set by its schedule' using errcode = '42501';
  end if;
  return new;
end;
$$;
grant execute on function private.guard_scheduled_agreement() to authenticated, service_role;
create trigger subcontractor_agreements_scheduled_guard before update on public.subcontractor_agreements
  for each row execute function private.guard_scheduled_agreement();
create or replace function private.guard_scheduled_agreement_insert()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') and new.schedule = 'stages' then
    raise exception 'the agreement is set by its schedule' using errcode = '42501';
  end if;
  return new;
end;
$$;
grant execute on function private.guard_scheduled_agreement_insert() to authenticated, service_role;
create trigger subcontractor_agreements_scheduled_insert before insert on public.subcontractor_agreements
  for each row execute function private.guard_scheduled_agreement_insert();

-- 11. A cancelled order: the dues not yet due go, the agreement closes, finance hears of an advance
create or replace function private.sub_dues_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g record;
  v_paid numeric;
  v_earned numeric;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    for g in select a.id, a.organization_id, s.name, s.number from public.subcontractor_agreements a
             join public.subcontractors s on s.id = a.subcontractor_id
             where a.contract_id = new.id and a.schedule = 'stages' loop
      -- what wasn't due goes; the advance (due on acceptance, no work behind it) stops being his:
      -- what he was paid of it stays our credit with him (owner, Dec 2026). Stages the client
      -- received stay earned.
      delete from public.subcontractor_work w using public.subcontractor_dues d
        where d.agreement_id = g.id and d.event = 'signing' and w.id = d.work_id;
      delete from public.subcontractor_dues where agreement_id = g.id and (due_at is null or event = 'signing');
      update public.subcontractor_agreements set status = 'closed' where id = g.id;
      select coalesce(sum(amount), 0) into v_paid from public.subcontractor_payments where agreement_id = g.id;
      select coalesce(sum(amount), 0) into v_earned from public.subcontractor_work where agreement_id = g.id;
      if v_paid > v_earned + 0.005 then
        perform private.notify(g.organization_id, 'finance.manage', 'agreement_review',
          jsonb_build_object('number', new.number, 'name', g.name, 'overpaid', round(v_paid - v_earned, 2), 'cancelled', true),
          '/purchases/subcontractors?s=' || g.number, 'sub_overpaid_cancel:' || g.id, new.id, 'costs.view');
      end if;
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function private.sub_dues_on_cancel() from public;
create trigger contracts_sub_dues_cancel after update of status on public.contracts
  for each row execute function private.sub_dues_on_cancel();

-- 12. A due not paid: finance is reminded at 7 / 14 / 30 days (daily job) ------------------------
create or replace function public.run_sub_due_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_n int := 0;
  v_days int;
begin
  for r in
    select d.*, c.number as contract_number, s.name as sub_name, s.number as sub_number,
           (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p where p.agreement_id = d.agreement_id) as paid,
           (select coalesce(sum(x.amount), 0) from public.subcontractor_dues x
            where x.agreement_id = d.agreement_id and x.due_at is not null and (x.due_at, x.seq) <= (d.due_at, d.seq)) as due_to_here
    from public.subcontractor_dues d
    join public.subcontractor_agreements a on a.id = d.agreement_id and a.status = 'active'
    join public.subcontractors s on s.id = a.subcontractor_id
    join public.contracts c on c.id = d.contract_id and c.status <> 'cancelled'
    where d.due_at is not null and d.due_at < now() - interval '6 days'
  loop
    -- paid oldest first: still open when what fell due up to it is more than what was paid
    if r.due_to_here <= r.paid + 0.005 then
      continue;
    end if;
    v_days := ((now() at time zone 'Asia/Riyadh')::date - (r.due_at at time zone 'Asia/Riyadh')::date);
    if v_days not in (7, 14, 30) then
      continue;
    end if;
    perform private.notify(r.organization_id, 'finance.manage', 'subcontractor_due',
      jsonb_build_object('number', r.contract_number, 'name', r.sub_name, 'amount', least(r.amount, r.due_to_here - r.paid), 'seq', r.seq, 'stage', r.stage, 'days', v_days),
      '/purchases/subcontractors?s=' || r.sub_number, 'sub_due:' || r.id || ':' || v_days, r.contract_id, 'costs.view');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.run_sub_due_reminders() from public, anon, authenticated;
grant execute on function public.run_sub_due_reminders() to service_role;

-- 13. The new notification kind -------------------------------------------------------------------
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due'));

-- 14. His page shows his schedule (percent, amount, when; never the client's prices) --------------
create or replace function public.subcontractor_portal_view(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  s public.subcontractors;
  o public.organizations;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  select * into s from public.subcontractors where id = l.subcontractor_id;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'phone', o.phone, 'logo_path', o.logo_path, 'brand', o.brand),
    'subcontractor', jsonb_build_object('number', s.number, 'name', s.name),
    'expires_at', l.expires_at,
    'agreements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'contract', c.number, 'client', cl.name, 'title', c.title, 'city', coalesce(c.site_city, cl.city), 'district', coalesce(c.site_district, cl.district),
        'scope', g.scope, 'basis', g.basis, 'rate', g.rate, 'quantity_m2', g.quantity_m2, 'schedule', g.schedule, 'status', g.status, 'created_at', g.created_at,
        'work', coalesce((select jsonb_agg(jsonb_build_object('work_date', w.work_date, 'quantity_m2', w.quantity_m2, 'percent', w.percent, 'amount', w.amount) order by w.work_date, w.created_at)
                          from public.subcontractor_work w where w.agreement_id = g.id), '[]'::jsonb),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'proof', p.proof_path is not null) order by p.paid_on, p.created_at)
                              from public.subcontractor_payments p where p.agreement_id = g.id), '[]'::jsonb),
        'dues', coalesce((select jsonb_agg(jsonb_build_object('seq', d.seq, 'percent', d.percent, 'amount', d.amount, 'event', d.event, 'stage', d.stage, 'due_at', d.due_at) order by d.seq)
                          from public.subcontractor_dues d where d.agreement_id = g.id), '[]'::jsonb))
        order by g.created_at desc)
      from public.subcontractor_agreements g
      join public.contracts c on c.id = g.contract_id
      join public.clients cl on cl.id = c.client_id
      where g.subcontractor_id = s.id), '[]'::jsonb));
end;
$$;
revoke all on function public.subcontractor_portal_view(text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_view(text, text) to service_role;

-- 15. The audit log: the new tables follow their own read permissions ----------------------------
create or replace function private.audit_rules()
returns table (tbl text, ways text[])
language sql
immutable
set search_path = ''
as $$
  values
    ('booking_settings', array['']),
    ('memberships', array['']),
    ('organizations', array['']),
    ('project_members', array['']),
    ('permission_delegations', array['members.manage']),
    ('member_invitations', array['members.manage']),
    ('employees', array['hr.view']),
    ('employee_advances', array['hr.view']),
    ('employee_cost_items', array['hr.view']),
    ('payroll_lines', array['hr.view']),
    ('payroll_runs', array['hr.view']),
    ('client_receipts', array['finance.view']),
    ('credit_notes', array['finance.view']),
    ('finance_settings', array['finance.view']),
    ('invoices', array['finance.view']),
    ('transfer_proofs', array['finance.view']),
    ('contracts', array['finance.view', 'quotes.view']),
    ('contract_payments', array['finance.view', 'quotes.view']),
    ('addenda', array['quotes.view', 'finance.view']),
    ('contract_measurements', array['quotes.view', 'finance.view']),
    ('input_vat_periods', array['finance.view', 'costs.view']),
    ('qoyod_settings', array['settings.manage', 'finance.view']),
    ('commission_payments', array['finance.view', 'costs.view', 'marketers.manage']),
    ('marketer_commissions', array['finance.view', 'costs.view', 'marketers.manage']),
    ('marketers', array['marketers.manage', 'finance.view']),
    ('marketer_portal_links', array['marketers.manage']),
    ('petty_cash_accounts', array['finance.view', 'purchases.view+costs.view']),
    ('petty_cash_entries', array['finance.view', 'purchases.view+costs.view']),
    ('subcontractor_payments', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_agreements', array['purchases.view+costs.view']),
    ('subcontractor_work', array['purchases.view+costs.view']),
    ('subcontractor_dues', array['purchases.view+costs.view']),
    ('subcontractor_portal_links', array['purchases.manage']),
    ('subcontractors', array['purchases.view']),
    ('service_subcontractors', array['catalogue.view']),
    ('addendum_costs', array['costs.view']),
    ('consumption_rates', array['costs.view']),
    ('extra_cost_items', array['costs.view']),
    ('labour_rates', array['costs.view']),
    ('material_prices', array['costs.view']),
    ('pack_preferred_suppliers', array['costs.view']),
    ('pricing_settings', array['costs.view']),
    ('product_prices', array['costs.view']),
    ('service_items', array['costs.view']),
    ('supplier_aliases', array['costs.view']),
    ('quote_version_costs', array['quotes.view+costs.view']),
    ('quote_sub_terms', array['quotes.view+costs.view']),
    ('quotes', array['quotes.view']),
    ('quote_versions', array['quotes.view']),
    ('client_portal_links', array['quotes.view']),
    ('contract_templates', array['quotes.view']),
    ('approvals', array['quotes.view', 'approvals.decide', 'purchases.view']),
    ('clients', array['clients.view']),
    ('surveys', array['clients.view']),
    ('survey_rooms', array['clients.view']),
    ('service_requests', array['clients.view']),
    ('client_notes', array['projects.view']),
    ('maintenance_requests', array['projects.view']),
    ('progress_updates', array['projects.view']),
    ('project_sites', array['projects.view', 'projects.manage']),
    ('project_stages', array['projects.view']),
    ('site_visits', array['projects.view']),
    ('schedule_entries', array['schedule.view']),
    ('teams', array['schedule.view']),
    ('team_members', array['schedule.view']),
    ('purchases', array['purchases.view']),
    ('purchase_lines', array['purchases.view']),
    ('inventory_items', array['purchases.view']),
    ('inventory_movements', array['purchases.view']),
    ('suppliers', array['catalogue.view', 'purchases.view']),
    ('brands', array['catalogue.view']),
    ('equivalence_groups', array['catalogue.view']),
    ('materials', array['catalogue.view']),
    ('pricing_templates', array['catalogue.view']),
    ('product_packs', array['catalogue.view']),
    ('products', array['catalogue.view']),
    ('service_material_recipes', array['catalogue.view']),
    ('service_stages', array['catalogue.view']),
    ('services', array['catalogue.view']),
    ('spec_templates', array['catalogue.view']),
    ('system_components', array['catalogue.view']),
    ('system_variants', array['catalogue.view']),
    ('systems', array['catalogue.view']),
    ('wa_messages', array['inbox.manage']),
    ('wa_threads', array['inbox.manage'])
$$;

create or replace function private.audit_cost_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['quote_versions', 'quote_version_costs', 'quote_sub_terms', 'pricing_templates', 'pricing_settings', 'service_items',
               'labour_rates', 'consumption_rates', 'extra_cost_items', 'material_prices', 'product_prices',
               'pack_preferred_suppliers', 'supplier_aliases', 'addendum_costs', 'subcontractor_agreements',
               'subcontractor_work', 'subcontractor_dues', 'maintenance_requests', 'inventory_movements']
$$;

-- 16. A saved item's cost says whose quote it came from and when (owner, Dec 2026: «آخر سعر مقروء
-- مع اسم المقاول»): set only by reading a subcontractor's quote into the service's items
-- (apply_service_items with `cost_from` on its op); a cost typed by hand clears them.
alter table public.service_items
  add column if not exists cost_from uuid references public.subcontractors (id) on delete set null,
  add column if not exists cost_on date;

create or replace function private.service_item_cost_from()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_read boolean := coalesce(current_setting('app.cost_from', true), '') = 'on';
begin
  if v_read and new.cost_from is not null
     and not exists (select 1 from public.subcontractors s where s.id = new.cost_from and s.organization_id = new.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not v_read then
    if tg_op = 'INSERT' or new.cost is distinct from old.cost then
      new.cost_from := null;
      new.cost_on := null;
    else
      new.cost_from := old.cost_from;
      new.cost_on := old.cost_on;
    end if;
  end if;
  return new;
end;
$$;
grant execute on function private.service_item_cost_from() to authenticated, service_role;
create trigger service_items_cost_from before insert or update on public.service_items
  for each row execute function private.service_item_cost_from();

create or replace function public.apply_service_items(p_service uuid, p_seen int, p_ops jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org uuid;
  v_count int;
  v_order int;
  v_op jsonb;
  v_added int := 0;
  v_updated int := 0;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  select s.organization_id into v_org from public.services s where s.id = p_service and s.pricing = 'items';
  if v_org is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 200 then
    raise exception 'invalid' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('service_items:' || p_service::text, 0));
  select count(*), coalesce(max(i.sort_order), 0) into v_count, v_order from public.service_items i where i.service_id = p_service;
  if v_count <> p_seen then
    raise exception 'items changed' using errcode = '40001';
  end if;
  for v_op in select * from jsonb_array_elements(p_ops) loop
    -- a cost from his quote keeps whose it is and the day it was read
    perform set_config('app.cost_from', case when v_op ? 'cost_from' then 'on' else '' end, true);
    if v_op ? 'id' then
      update public.service_items i
         set cost = (v_op->>'cost')::numeric,
             model = coalesce(i.model, nullif(v_op->>'model', '')),
             brand = coalesce(i.brand, nullif(v_op->>'brand', '')),
             -- the subcontractor adds VAT on this price (his quote said so) — kept when the op doesn't say
             sub_vat = coalesce((v_op->>'sub_vat')::boolean, i.sub_vat),
             cost_from = case when v_op ? 'cost_from' then nullif(v_op->>'cost_from', '')::uuid else i.cost_from end,
             cost_on = case when v_op ? 'cost_from' then v_today else i.cost_on end
       where i.id = (v_op->>'id')::uuid and i.service_id = p_service;
      if not found then
        raise exception 'items changed' using errcode = '40001';
      end if;
      v_updated := v_updated + 1;
    else
      v_order := v_order + 1;
      insert into public.service_items (organization_id, service_id, name, model, brand, unit, cost, sub_vat, is_active, sort_order, cost_from, cost_on)
      values (v_org, p_service, v_op->>'name', nullif(v_op->>'model', ''), nullif(v_op->>'brand', ''), v_op->>'unit', (v_op->>'cost')::numeric,
              coalesce((v_op->>'sub_vat')::boolean, false), true, v_order,
              nullif(v_op->>'cost_from', '')::uuid, case when v_op ? 'cost_from' then v_today end);
      v_added := v_added + 1;
    end if;
  end loop;
  perform set_config('app.cost_from', '', true);
  return jsonb_build_object('added', v_added, 'updated', v_updated);
end;
$$;

-- 18. Review fixes (Dec 2026) ----------------------------------------------------------------------
-- a due's earned work and a scheduled agreement are never deleted by users (the dues would stay
-- «due» with nothing earned behind them)
create or replace function private.guard_scheduled_delete()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and exists (select 1 from public.subcontractor_agreements a
                 where a.id = case when tg_table_name = 'subcontractor_work' then (to_jsonb(old) ->> 'agreement_id')::uuid else old.id end
                   and a.schedule = 'stages') then
    raise exception 'the agreement is set by its schedule' using errcode = '42501';
  end if;
  return old;
end;
$$;
grant execute on function private.guard_scheduled_delete() to authenticated, service_role;
create trigger subcontractor_work_scheduled_delete before delete on public.subcontractor_work
  for each row execute function private.guard_scheduled_delete();
create trigger subcontractor_agreements_scheduled_delete before delete on public.subcontractor_agreements
  for each row execute function private.guard_scheduled_delete();

-- booking a subcontractor's team never opens a rate agreement on an items order: its agreement
-- comes from the quote's subcontractor (else linking him later would be refused)
create or replace function private.ensure_subcontractor_agreement(p_entry uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.schedule_entries;
  v_sub uuid;
  c public.contracts;
  v_sel jsonb;
  v_view jsonb;
  v_rate public.labour_rates;
  v_area numeric;
  v_scope text;
begin
  select * into e from public.schedule_entries where id = p_entry;
  if e.id is null or e.kind <> 'work' or e.contract_id is null then
    return;
  end if;
  select subcontractor_id into v_sub from public.teams where id = e.team_id;
  if v_sub is null then
    return;
  end if;
  if exists (select 1 from public.subcontractor_agreements a where a.subcontractor_id = v_sub and a.contract_id = e.contract_id) then
    return;
  end if;
  select * into c from public.contracts where id = e.contract_id;
  if c.status <> 'accepted' or c.service = 'items' then
    return;
  end if;
  select qv.selection, qv.client_view into v_sel, v_view from public.quote_versions qv where qv.quote_id = c.quote_id and qv.version = c.quote_version;
  if v_sel -> 'labour' ->> 'source' = 'external' and (v_sel -> 'labour' ->> 'externalId') ~ '^[0-9a-f-]{36}$' then
    select * into v_rate from public.labour_rates
    where id = (v_sel -> 'labour' ->> 'externalId')::uuid and subcontractor_id = v_sub;
  end if;
  if v_rate.id is null then
    select * into v_rate from public.labour_rates l
    where l.subcontractor_id = v_sub and l.is_active
    order by (private.service_kind(l.service_id) = c.service) desc nulls last, l.created_at
    limit 1;
  end if;
  if v_rate.id is null then
    return;
  end if;
  select coalesce(sum((w ->> 'area')::numeric), 0) into v_area
  from jsonb_array_elements(coalesce(v_view -> 'workTypes', '[]'::jsonb)) w;
  if v_rate.basis = 'external_per_unit' and v_area <= 0 then
    return;
  end if;
  v_scope := case c.service when 'gypsum' then 'أعمال الجبس' when 'interior' then 'دهانات داخلية' when 'exterior' then 'دهانات خارجية' else 'أعمال' end
             || ' حسب العقد ' || c.number;
  insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, created_by)
  values (c.organization_id, v_sub, c.id, v_scope,
          case when v_rate.basis = 'external_per_unit' then 'per_m2' else 'lump' end,
          v_rate.rate,
          case when v_rate.basis = 'external_per_unit' then round(v_area, 2) end,
          'progress', e.created_by);
end;
$$;
revoke all on function private.ensure_subcontractor_agreement(uuid) from public;

-- the service's default subcontractor is always one of its subcontractors (the service dialog sets it)
create or replace function private.service_default_subcontractor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.subcontractor_id is not null and new.subcontractor_id is distinct from old.subcontractor_id then
    insert into public.service_subcontractors (organization_id, service_id, subcontractor_id, created_by)
    values (new.organization_id, new.id, new.subcontractor_id, auth.uid()) on conflict do nothing;
  end if;
  return null;
end;
$$;
revoke all on function private.service_default_subcontractor() from public;
create trigger services_default_subcontractor after insert or update of subcontractor_id on public.services
  for each row execute function private.service_default_subcontractor();

-- the field supervisor's «how far»: a scheduled agreement's earned share is money (the advance is
-- earned on acceptance), so its progress is the project's own stages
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
         case when g.schedule = 'stages'
              then coalesce((select round(avg(case when st.status = 'confirmed' then 100 else st.progress end), 2)
                             from public.project_stages st where st.contract_id = g.contract_id), 0)
              else coalesce((select sum(w.percent) from public.subcontractor_work w where w.agreement_id = g.id), 0) end,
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

-- saving an items quote and its subcontractor in ONE transaction (a refused subcontractor or terms
-- keeps no version, no approvals missing, no new quote number used): the version as the user
-- (save_quote_version / save_new_quote), then his subcontractor — matched or added — and terms
create or replace function public.save_items_quote(p_user uuid, p_quote uuid, p_new jsonb, p_payload jsonb, p_sub jsonb, p_terms jsonb)
returns table (quote_id uuid, quote_number text, version int, subcontractor_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  q public.quotes;
  v_sub uuid;
begin
  if p_quote is not null then
    select * into r from public.save_quote_version(p_user, p_quote, p_payload);
    select * into q from public.quotes x where x.id = p_quote;
  else
    select * into r from public.save_new_quote(p_user, p_new, p_payload);
    select * into q from public.quotes x where x.id = r.quote_id;
  end if;
  if q.service <> 'items' then
    raise exception 'not an items quote' using errcode = '22023';
  end if;
  if p_sub is not null and jsonb_typeof(p_sub) = 'object' then
    if p_sub ? 'new' then
      select e.id into v_sub from public.ensure_subcontractor(q.organization_id, p_sub -> 'new' ->> 'name', p_sub -> 'new' ->> 'vat',
                                                               p_sub -> 'new' ->> 'cr', null, q.service_id) e;
    else
      v_sub := nullif(p_sub ->> 'id', '')::uuid;
    end if;
    perform public.set_quote_subcontractor(q.id, v_sub, case when p_terms is null or jsonb_typeof(p_terms) = 'null' then null else p_terms end);
  end if;
  return query select q.id, q.number, r.version, v_sub;
end;
$$;
revoke all on function public.save_items_quote(uuid, uuid, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_items_quote(uuid, uuid, jsonb, jsonb, jsonb, jsonb) to service_role;

-- his payments on stages the order no longer has (the service's stages changed between the offer
-- and the acceptance, or «تحديث المراحل» on the project): moved to the final handover — never left
-- waiting for a stage that won't come — and purchasing is told
create or replace function private.realign_sub_dues(p_contract uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_final text;
  d record;
begin
  select st.name into v_final from public.project_stages st where st.contract_id = p_contract order by st.is_final desc, st.seq desc limit 1;
  if v_final is null then
    return;
  end if;
  for d in
    select x.id, x.seq, x.stage, x.organization_id, x.contract_id, s.name as sub_name, s.number as sub_number, c.number
    from public.subcontractor_dues x
    join public.subcontractor_agreements a on a.id = x.agreement_id
    join public.subcontractors s on s.id = a.subcontractor_id
    join public.contracts c on c.id = x.contract_id
    where x.contract_id = p_contract and x.event = 'stage' and x.due_at is null
      and not exists (select 1 from public.project_stages st where st.contract_id = p_contract and st.name = x.stage)
  loop
    update public.subcontractor_dues set stage = v_final where id = d.id;
    perform private.notify(d.organization_id, 'purchases.manage', 'agreement_review',
      jsonb_build_object('number', d.number, 'name', d.sub_name, 'stage_moved', d.stage, 'stage', v_final, 'seq', d.seq),
      '/purchases/subcontractors?s=' || d.sub_number, 'sub_stage_moved:' || d.id || ':' || d.stage, d.contract_id, 'costs.view');
  end loop;
end;
$$;
revoke all on function private.realign_sub_dues(uuid) from public;

-- after a project's stages are replaced (deferred: the whole replacement is in place)
create or replace function private.sub_dues_realign_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.subcontractor_dues d where d.contract_id = coalesce(new.contract_id, old.contract_id) and d.due_at is null) then
    perform private.realign_sub_dues(coalesce(new.contract_id, old.contract_id));
  end if;
  return null;
end;
$$;
revoke all on function private.sub_dues_realign_trigger() from public;
create constraint trigger project_stages_sub_dues_realign after insert or delete or update of name on public.project_stages
  deferrable initially deferred for each row execute function private.sub_dues_realign_trigger();

-- an agreement reopened catches up: the advance and the stages the client received while it was closed
create or replace function private.sub_dues_on_reopen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_due uuid;
begin
  if new.schedule = 'stages' and new.status = 'active' and old.status = 'closed' then
    for v_due in
      select d.id from public.subcontractor_dues d
      where d.agreement_id = new.id and d.due_at is null
        and (d.event = 'signing'
             or exists (select 1 from public.project_stages st where st.contract_id = d.contract_id and st.status = 'confirmed'
                        and (st.name = d.stage or st.is_final)))
      order by d.seq
    loop
      perform private.mark_sub_due(v_due);
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function private.sub_dues_on_reopen() from public;
create trigger subcontractor_agreements_reopen after update of status on public.subcontractor_agreements
  for each row execute function private.sub_dues_on_reopen();

-- a cancelled order's agreement stays closed: reopening it would lift the cap from what he earned
-- back to the whole agreement (Munira, Dec 2026). Definer: the contract's status, whatever the
-- caller may read.
create or replace function private.agreement_reopen_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'active' and old.status = 'closed'
     and exists (select 1 from public.contracts c where c.id = new.contract_id and c.status = 'cancelled') then
    raise exception 'order cancelled: its subcontractor agreement stays closed' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.agreement_reopen_guard() from public;
create trigger subcontractor_agreements_reopen_guard before update of status on public.subcontractor_agreements
  for each row execute function private.agreement_reopen_guard();

-- linking an order's subcontractor after acceptance in one step: matched or added, then linked (a
-- refused link adds no subcontractor); the user's own permissions (each function checks them)
create or replace function public.link_order_subcontractor(p_quote uuid, p_sub jsonb, p_terms jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  q record;
  v_sub uuid;
begin
  select x.organization_id, x.service_id into q from public.quotes x where x.id = p_quote;
  if q.organization_id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_sub ? 'new' then
    select e.id into v_sub from public.ensure_subcontractor(q.organization_id, p_sub -> 'new' ->> 'name', p_sub -> 'new' ->> 'vat', p_sub -> 'new' ->> 'cr', null, q.service_id) e;
  else
    v_sub := nullif(p_sub ->> 'id', '')::uuid;
  end if;
  perform public.set_quote_subcontractor(p_quote, v_sub, case when p_terms is null or jsonb_typeof(p_terms) = 'null' then null else p_terms end);
end;
$$;
revoke all on function public.link_order_subcontractor(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.link_order_subcontractor(uuid, jsonb, jsonb) to authenticated, service_role;
