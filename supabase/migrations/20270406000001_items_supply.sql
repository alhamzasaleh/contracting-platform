-- «توريد فقط» (Saleh, 17 Dec 2026: «يكون هو نفسها في خيارين. إذا كان توريد وتركيب تكون فيها
-- مراحل… توريد ما تكون فيه مراحل، يتم إثبات التسليم والاستلام والدفع»; Abdulaziz's sheet).
-- An items quote is supply + install (its stages, as before) or supply only: the version's
-- client_view.order.mode = 'supply' (absent = install, so every order before stays as it was).
-- A supply-only order has ONE stage «التسليم والاستلام» (the final one, event handover), its
-- payments fall due on acceptance or on delivery only, and its subcontractor's payments on the
-- same two moments.

-- 1. The mode of a version ------------------------------------------------------------------------
create or replace function private.view_supply(p_view jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_view -> 'order' ->> 'mode', 'install') = 'supply'
$$;
revoke all on function private.view_supply(jsonb) from public, anon;

-- the one stage of a supply-only order (= SUPPLY_STAGE in src/lib/items)
create or replace function private.supply_stages()
returns table (seq int, name text, payment_event text)
language sql
immutable
set search_path = ''
as $$
  select 1, 'التسليم والاستلام'::text, 'handover'::text
$$;
revoke all on function private.supply_stages() from public, anon;

-- the quote's current version is supply only
create or replace function private.quote_supply(p_quote uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select private.view_supply(v.client_view)
    from public.quotes q join public.quote_versions v on v.quote_id = q.id and v.version = q.current_version
    where q.id = p_quote and q.service = 'items'
  ), false)
$$;
revoke all on function private.quote_supply(uuid) from public, anon;

-- 2. Order terms: the mode, and supply only on acceptance / delivery -----------------------------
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
  v_supply boolean;
begin
  if o is null or jsonb_typeof(o) <> 'object' or jsonb_typeof(o -> 'payments') <> 'array' then
    return false;
  end if;
  if o ? 'mode' and coalesce(o ->> 'mode', '') not in ('install', 'supply') then
    return false;
  end if;
  v_supply := o ->> 'mode' = 'supply';
  if coalesce((o ->> 'days')::int, 0) not between 1 and 365 or coalesce((o ->> 'warrantyMonths')::int, -1) not between 0 and 120 then
    return false;
  end if;
  for p in select * from jsonb_array_elements(o -> 'payments') loop
    v_n := v_n + 1;
    if coalesce((p ->> 'percent')::numeric, 0) <= 0 or (p ->> 'percent')::numeric > 100
       or coalesce(p ->> 'event', '') not in ('signing', 'material_supply', 'handover', 'custom')
       or (coalesce(v_supply, false) and p ->> 'event' not in ('signing', 'handover'))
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

-- 3. The contract remembers it (database only) ----------------------------------------------------
alter table public.contracts add column if not exists supply_only boolean not null default false;

-- derived from the agreed version, whatever a user writes (an accepted order's version never changes)
create or replace function private.contract_supply_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.supply_only := new.service = 'items' and coalesce((
    select private.view_supply(v.client_view) from public.quote_versions v
    where v.quote_id = new.quote_id and v.version = new.quote_version
  ), false);
  return new;
end;
$$;
revoke all on function private.contract_supply_only() from public, anon, authenticated;
drop trigger if exists contracts_supply_only on public.contracts;
create trigger contracts_supply_only before insert or update on public.contracts
  for each row execute function private.contract_supply_only();

-- 4. Its one stage ---------------------------------------------------------------------------------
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
    if c.supply_only then
      return query select * from private.supply_stages();
      return;
    end if;
    select q.service_id into v_service from public.quotes q where q.id = c.quote_id;
    return query select * from private.items_stages(c.organization_id, v_service);
    return;
  end if;
  return query select * from private.service_template(c.organization_id, c.service);
end;
$$;
revoke all on function private.stage_template(uuid) from public;

-- the stages the editor offers his payments on (supply only: the one delivery)
drop function if exists public.items_service_stages(uuid);
create or replace function public.items_service_stages(p_service uuid, p_supply boolean default false)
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
  if coalesce(p_supply, false) then
    return query select * from private.supply_stages();
    return;
  end if;
  return query select * from private.items_stages(v_org, p_service);
end;
$$;
revoke all on function public.items_service_stages(uuid, boolean) from public, anon;
grant execute on function public.items_service_stages(uuid, boolean) to authenticated, service_role;

-- 5. His payment terms on a supply-only quote: on acceptance and on the one delivery ------------
drop function if exists private.sub_terms_ok(uuid, uuid, jsonb, uuid);
create or replace function private.sub_terms_ok(p_org uuid, p_service uuid, p_terms jsonb, p_contract uuid default null, p_supply boolean default false)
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
      v_seq := null;
      -- an accepted order's own stages (copied when the client accepted), else the quote's: the
      -- service's, or the one delivery of a supply-only quote
      if p_contract is not null then
        select st.seq into v_seq from public.project_stages st where st.contract_id = p_contract and st.name = e ->> 'stage' order by st.seq limit 1;
      elsif coalesce(p_supply, false) then
        select t.seq into v_seq from private.supply_stages() t where t.name = e ->> 'stage';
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
revoke all on function private.sub_terms_ok(uuid, uuid, jsonb, uuid, boolean) from public;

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
  -- his subcontractor is internal (owner, Dec 2026): linked or changed on an offer already out
  -- without a new version, back to draft or anything sent to the client — never on a declined /
  -- cancelled one, and never removed from one that is out (the client could accept it with nobody)
  if q.status in ('rejected', 'cancelled') then
    raise exception 'the quote is declined or cancelled' using errcode = '22023';
  end if;
  if p_subcontractor is null and q.status not in ('draft', 'pending_approval') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not private.sub_terms_ok(q.organization_id, q.service_id, p_terms, case when c.status = 'accepted' then c.id end, private.quote_supply(q.id)) then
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
  if q.service = 'items' and not private.sub_terms_ok(q.organization_id, q.service_id, (select x.terms from public.quote_sub_terms x where x.quote_id = q.id), null, private.quote_supply(q.id)) then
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
  if q.service = 'items' and not private.sub_terms_ok(q.organization_id, q.service_id, (select x.terms from public.quote_sub_terms x where x.quote_id = q.id), null, private.quote_supply(q.id)) then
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
