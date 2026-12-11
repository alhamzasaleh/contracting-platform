-- A contract without a warranty (warranty_months = 0, owner Dec 2026: «if there is no warranty,
-- don't mention the warranty at all»). Non-destructive: functions only.
--
-- * there is no warranty end → no maintenance requests from the client page, no «warranty
--   ending» reminder, the handover message carries no warranty end (template lcp_handover_final
--   names none), and `contract_warranties` gives it a null warranty end (the maintenance page leaves it out);
-- * the client page still needs an end: 90 days after the final handover (his invoices,
--   receipts and certificate), and before handover the planned end + 30 days + 90 days.

create or replace function private.warranty_end(p_contract uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select case when c.warranty_months > 0
    then ((private.handover_at(p_contract) at time zone 'Asia/Riyadh')::date + make_interval(months => c.warranty_months))::date
  end
  from public.contracts c where c.id = p_contract;
$$;

-- the last day the client page stays open once the project is handed over: the warranty's end,
-- or 90 days after the handover when there is no warranty; null before the handover
create or replace function private.page_end(p_contract uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select case when c.warranty_months > 0 then private.warranty_end(c.id)
    else ((private.handover_at(c.id) at time zone 'Asia/Riyadh')::date + 90)
  end
  from public.contracts c where c.id = p_contract;
$$;
revoke all on function private.page_end(uuid) from public, anon, authenticated;

-- a contract that isn't handed over: start + duration + accepted addenda days + 30 days + warranty
-- (no warranty → 90 days)
create or replace function private.portal_planned_expiry(p_contract uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select ((c.start_date + c.duration_days
           + coalesce((select sum(a.extra_days) from public.addenda a where a.contract_id = c.id and a.status = 'accepted'), 0)::int
           + 30 + case when c.warranty_months > 0 then make_interval(months => c.warranty_months) else interval '90 days' end)::date)::timestamp at time zone 'Asia/Riyadh'
  from public.contracts c where c.id = p_contract
$$;

create or replace function private.portal_link_floor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v_end date;
  v_valid date;
begin
  if new.contract_id is null then
    if new.quote_id is not null then
      select q.valid_until into v_valid from public.quotes q where q.id = new.quote_id;
      new.expires_at := greatest(new.expires_at, private.quote_link_expiry(v_valid));
    end if;
    return new;
  end if;
  select * into c from public.contracts where id = new.contract_id;
  if c.id is null then
    return new;
  end if;
  v_end := private.page_end(c.id);
  if v_end is not null then
    if v_end < (now() at time zone 'Asia/Riyadh')::date then
      raise exception 'warranty_ended' using errcode = 'P0001', hint = 'the client page is closed (warranty ended / 90 days after handover)';
    end if;
    new.expires_at := (v_end + 1)::timestamp at time zone 'Asia/Riyadh';
    return new;
  end if;
  new.expires_at := greatest(new.expires_at, private.portal_planned_expiry(c.id));
  return new;
end;
$$;

create or replace function private.extend_link_on_handover()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_end date;
begin
  if new.is_final and new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    v_end := private.page_end(new.contract_id);
    if v_end is not null then
      update public.client_portal_links
      set expires_at = ((v_end + 1)::timestamp at time zone 'Asia/Riyadh')
      where contract_id = new.contract_id and revoked_at is null;
    end if;
  end if;
  return null;
end;
$$;

-- the final handover's message names the warranty's end: none without a warranty
create or replace function private.wa_stage_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_end date;
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    if new.is_final then
      -- without a warranty the message (template lcp_handover_final) names none
      v_end := private.warranty_end(new.contract_id);
      perform private.message_client(new.contract_id, 'handover_done',
        jsonb_build_object('warranty_end', v_end), 'handover:' || new.contract_id);
    elsif new.confirmed_name is null then
      perform private.message_client(new.contract_id, 'stage_received', jsonb_build_object('stage', new.name), 'stage:ok:' || new.id);
    end if;
  end if;
  return null;
end;
$$;

-- The quote stage of the client page: the warranty of the contract being prepared (a draft keeps
-- the link on the quote stage), not the company default — a contract without one shows none.
create or replace function private.portal_quote_payload(p_link public.client_portal_links)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'stage', 'quote',
    'org', jsonb_build_object('name', o.name, 'legal_name', o.legal_name, 'cr_number', o.cr_number, 'vat_number', o.vat_number,
                              'phone', o.phone, 'city', o.city, 'address', o.address, 'logo_path', o.logo_path, 'brand', o.brand,
                              'signatory_name', o.signatory_name, 'signatory_title', o.signatory_title),
    'client', jsonb_build_object('name', cl.name, 'phone', cl.phone, 'city', cl.city, 'district', cl.district, 'id_number', cl.id_number,
                                 'site_own', exists (select 1 from private.quote_site_place(q.id)),
                                 'site_city', (select x.city from private.quote_site_place(q.id) x), 'site_district', (select x.district from private.quote_site_place(q.id) x)),
    'quote', jsonb_build_object(
      'number', q.number, 'status', q.status, 'service', q.service,
      -- nothing of an unissued version (draft / waiting for approval) reaches the client
      'version', case when q.status in ('issued', 'accepted', 'rejected') then q.current_version end,
      'date', case when q.status in ('issued', 'accepted', 'rejected') then v.created_at end,
      'valid_until', q.valid_until,
      'total', case when q.status in ('issued', 'accepted', 'rejected') then v.total end,
      -- the contract being prepared from it states the warranty (0 = none — never mentioned); else the company's default
      'warranty_months', coalesce((select c.warranty_months from public.contracts c where c.id = p_link.contract_id and c.status <> 'cancelled'),
                                  (select s.default_warranty_months from public.pricing_settings s where s.organization_id = q.organization_id), 6),
      'client_view', case when q.status in ('issued', 'accepted', 'rejected') then v.client_view end,
      'notes', case when q.status in ('issued', 'accepted', 'rejected') then v.notes end,
      'decision', q.client_decision, 'decided_at', q.client_decided_at, 'decided_name', q.client_name,
      'decision_note', q.client_note, 'chosen_version', q.client_version),
    'options', case when q.options is not null and q.status in ('issued', 'accepted', 'rejected') then coalesce((
      select jsonb_agg(jsonb_build_object('version', x.version, 'label', e.e ->> 'label', 'subtotal', x.subtotal, 'vat', x.vat,
                                          'total', x.total, 'date', x.created_at, 'notes', x.notes, 'client_view', x.client_view) order by e.ord)
      from jsonb_array_elements(q.options) with ordinality as e(e, ord)
      join public.quote_versions x on x.quote_id = q.id and x.version = (e.e ->> 'version')::int), '[]'::jsonb) else '[]'::jsonb end,
    'contract', (select jsonb_build_object('number', c.number, 'status', c.status) from public.contracts c where c.id = p_link.contract_id),
    'expires_at', p_link.expires_at)
  from public.quotes q
  join public.organizations o on o.id = q.organization_id
  join public.clients cl on cl.id = q.client_id
  left join public.quote_versions v on v.quote_id = q.id and v.version = q.current_version
  where q.id = p_link.quote_id
$$;
revoke all on function private.portal_quote_payload(public.client_portal_links) from public, anon, authenticated;

-- «not handed over yet» = no page end yet (warranty_end is null for ever without a warranty)
create or replace function private.contract_portal_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.client_portal_links l set contract_id = new.id
    where l.quote_id = new.quote_id and l.contract_id is null and l.revoked_at is null and l.expires_at > now()
      and l.organization_id = new.organization_id;
  end if;
  if new.status <> 'cancelled' and private.page_end(new.id) is null then
    update public.client_portal_links l
    set expires_at = greatest(l.expires_at, private.portal_planned_expiry(new.id))
    where l.contract_id = new.id and l.revoked_at is null and l.expires_at > now();
  end if;
  return null;
end;
$$;

-- Contracts without a warranty handed over before this change: their links closed the day after
-- the handover — open them again until 90 days after it (only links still not revoked).
update public.client_portal_links l
set expires_at = ((private.page_end(l.contract_id) + 1)::timestamp at time zone 'Asia/Riyadh')
from public.contracts c
where c.id = l.contract_id and c.warranty_months <= 0 and c.status = 'accepted' and l.revoked_at is null
  and private.page_end(c.id) is not null
  and private.page_end(c.id) >= (now() at time zone 'Asia/Riyadh')::date
  and l.expires_at < ((private.page_end(c.id) + 1)::timestamp at time zone 'Asia/Riyadh');

-- Maintenance requests belong to the warranty: a contract without one takes none — the client's page
-- has no maintenance section to follow or confirm it, and its messages would send him there.
create or replace function private.maintenance_needs_warranty()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.contracts c where c.id = new.contract_id and c.warranty_months <= 0) then
    raise exception 'no warranty' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.maintenance_needs_warranty() from public;
create trigger maintenance_requests_needs_warranty before insert on public.maintenance_requests
  for each row execute function private.maintenance_needs_warranty();
