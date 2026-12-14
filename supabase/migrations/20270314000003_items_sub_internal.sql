-- The subcontractor of an items quote is internal work (owner, Dec 2026: «مابي اسوي تعديل لان العميل
-- بيجيه تعديل عرض السعر»): set_quote_subcontractor (and link_order_subcontractor through it) now links
-- or changes him on an offer already issued / sent / expired — the quote's status, versions, link and
-- the client's page stay as they are; his agreement opens on acceptance with the one linked last.
-- Refused on a declined / cancelled offer, and removing him from an offer that is out.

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
