-- Registering for VAT (owner, Dec 2026: «العبرة بتاريخ توقيع العقد»): a contract signed (accepted by
-- the client) before the company had its VAT number stays without VAT to its last payment; one
-- signed after carries VAT. A quote version priced without VAT BEFORE the registration can't
-- become a contract after it: not issued, not turned into a contract, not accepted by the client
-- (an items quote's acceptance opens its contract), and a contract made from it but not yet
-- signed can't be signed — price a new version (it carries VAT) and go on with the same link.

-- when the company got its VAT number (set by the database only)
alter table public.organizations add column if not exists vat_since timestamptz;
-- companies already registered: everything they priced counts as after the registration
update public.organizations set vat_since = created_at where vat_number is not null and vat_since is null;

create or replace function private.org_vat_since()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.vat_since := case when nullif(btrim(coalesce(new.vat_number, '')), '') is not null then now() end;
  elsif nullif(btrim(coalesce(new.vat_number, '')), '') is null then
    new.vat_since := null;
  elsif nullif(btrim(coalesce(old.vat_number, '')), '') is null then
    new.vat_since := now();
  else
    new.vat_since := old.vat_since;
  end if;
  return new;
end;
$$;
drop trigger if exists organizations_vat_since on public.organizations;
create trigger organizations_vat_since before insert or update of vat_number, vat_since on public.organizations
  for each row execute function private.org_vat_since();

-- a quote version priced without VAT before the company's registration
create or replace function private.version_before_vat(p_quote uuid, p_version int)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select o.vat_since is not null and qv.created_at < o.vat_since and coalesce(qv.vat_percent, 0) = 0
      from public.quote_versions qv
      join public.organizations o on o.id = qv.organization_id
     where qv.quote_id = p_quote and qv.version = p_version
  ), false);
$$;
revoke all on function private.version_before_vat(uuid, int) from public, anon, authenticated;

-- the quote's offered versions (its options, else its current version)
create or replace function private.quote_before_vat(p_quote uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.quotes q
     where q.id = p_quote
       and (
         (q.options is null or jsonb_array_length(q.options) = 0) and private.version_before_vat(q.id, q.current_version)
         or (q.options is not null and exists (select 1 from jsonb_array_elements(q.options) e where private.version_before_vat(q.id, (e ->> 'version')::int)))
       )
  );
$$;
revoke all on function private.quote_before_vat(uuid) from public, anon, authenticated;

-- issuing it, and the client's acceptance on his page
create or replace function private.guard_quote_before_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'issued' and old.status is distinct from 'issued' and private.quote_before_vat(new.id) then
    raise exception 'quote priced before VAT' using errcode = '22023';
  end if;
  if new.client_decision = 'accepted' and old.client_decision is distinct from 'accepted'
     and private.version_before_vat(new.id, coalesce(new.client_version, new.current_version)) then
    raise exception 'quote priced before VAT' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_quote_before_vat() from public, anon, authenticated;
drop trigger if exists quotes_before_vat on public.quotes;
create trigger quotes_before_vat before update of status, client_decision on public.quotes
  for each row execute function private.guard_quote_before_vat();

-- a contract made from it, and signing one made before
create or replace function private.guard_contract_before_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or (new.status in ('sent', 'accepted') and old.status is distinct from new.status))
     and private.version_before_vat(new.quote_id, new.quote_version) then
    raise exception 'quote priced before VAT' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_contract_before_vat() from public, anon, authenticated;
drop trigger if exists contracts_before_vat on public.contracts;
create trigger contracts_before_vat before insert or update of status on public.contracts
  for each row execute function private.guard_contract_before_vat();

-- registering: the owner is told which open offers / unsigned contracts need a new version
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat'));

create or replace function private.notify_before_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if new.vat_since is null or old.vat_since is not distinct from new.vat_since then
    return null;
  end if;
  -- unsigned contracts made from such a version: cancel and make a new one from a new version
  for r in
    select c.id, c.number, cl.name as client from public.contracts c join public.clients cl on cl.id = c.client_id
     where c.organization_id = new.id and c.status in ('draft', 'sent') and private.version_before_vat(c.quote_id, c.quote_version)
  loop
    perform private.notify(new.id, 'quotes.manage', 'quote_needs_vat', jsonb_build_object('number', r.number, 'name', r.client),
      '/projects/' || r.number, 'quote_needs_vat:' || r.id, r.id);
  end loop;
  -- open offers without such a contract
  for r in
    select q.id, q.number, cl.name as client from public.quotes q join public.clients cl on cl.id = q.client_id
     where q.organization_id = new.id
       and q.status in ('draft', 'pending_approval', 'issued')
       and private.quote_before_vat(q.id)
       and not exists (select 1 from public.contracts c where c.quote_id = q.id and c.status <> 'cancelled')
  loop
    perform private.notify(new.id, 'quotes.manage', 'quote_needs_vat', jsonb_build_object('number', r.number, 'name', r.client),
      '/quotations/' || r.number, 'quote_needs_vat:' || r.id);
  end loop;
  return null;
end;
$$;
revoke all on function private.notify_before_vat() from public, anon, authenticated;
drop trigger if exists organizations_notify_vat on public.organizations;
create trigger organizations_notify_vat after update of vat_number on public.organizations
  for each row execute function private.notify_before_vat();

-- an offer the client accepted before the registration can be priced again (guard_quote, as
-- defined in 20270109000001_quote_portal.sql, with that one exception)
create or replace function private.guard_quote()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cleared boolean := false;
begin
  -- what the client accepted stays: no new version (saving one moves current_version), whoever saves it
  if tg_op = 'UPDATE' and old.status = 'accepted' and new.current_version is distinct from old.current_version then
    raise exception 'an accepted quote can''t change' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and old.client_decision = 'accepted' and new.status is distinct from 'accepted'
     and (new.current_version is distinct from old.current_version or new.options is distinct from old.options) then
    -- (VAT registration, Dec 2026) what he accepted was priced without VAT before the company's
    -- registration and no contract came of it: the owner prices a new version (with VAT) and the
    -- client answers again on the same link
    if exists (select 1 from public.quote_versions qv join public.organizations o on o.id = qv.organization_id
                where qv.quote_id = old.id and qv.version = coalesce(old.client_version, old.current_version)
                  and o.vat_since is not null and qv.created_at < o.vat_since and coalesce(qv.vat_percent, 0) = 0)
       and not exists (select 1 from public.contracts c where c.quote_id = old.id and c.status <> 'cancelled') then
      new.client_decision := null;
      new.client_decided_at := null;
      new.client_version := null;
      new.client_name := null;
      new.client_note := null;
      new.client_ip := null;
      new.client_user_agent := null;
      v_cleared := true;
    else
      raise exception 'the client accepted this quote: it can''t change' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'UPDATE' and old.client_decision in ('changes_requested', 'rejected')
     and new.client_decision is not distinct from old.client_decision
     and new.client_decided_at is not distinct from old.client_decided_at
     and (new.current_version is distinct from old.current_version or new.options is distinct from old.options
          or (new.status = 'issued' and old.status is distinct from 'issued')
          -- a renewed validity is a renewed offer: the change request has been answered
          or (old.client_decision = 'changes_requested' and new.valid_until is distinct from old.valid_until)) then
    new.client_decision := null;
    new.client_decided_at := null;
    new.client_version := null;
    new.client_name := null;
    new.client_note := null;
    new.client_ip := null;
    new.client_user_agent := null;
    -- a declined quote revised with a new version is a draft again (to be issued)
    if new.status = 'rejected' and old.client_decision = 'rejected' then
      new.status := 'draft';
    end if;
    v_cleared := true;
  end if;
  -- the offer changed (new version or other options): it must be issued again
  if tg_op = 'UPDATE' and old.status = 'issued' and new.status = 'issued'
     and (new.current_version is distinct from old.current_version or new.options is distinct from old.options) then
    new.status := 'draft';
  end if;
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'pending_approval') then
      raise exception 'quotes are issued through issue_quote' using errcode = '42501';
    end if;
    if new.client_decision is not null or new.client_decided_at is not null or new.client_version is not null or new.client_name is not null
       or new.client_note is not null or new.client_ip is not null or new.client_user_agent is not null then
      raise exception 'only the client answers a quote' using errcode = '42501';
    end if;
    return new;
  end if;
  if not v_cleared and (
       new.client_decision is distinct from old.client_decision or new.client_decided_at is distinct from old.client_decided_at
    or new.client_version is distinct from old.client_version or new.client_name is distinct from old.client_name
    or new.client_note is distinct from old.client_note or new.client_ip is distinct from old.client_ip
    or new.client_user_agent is distinct from old.client_user_agent) then
    raise exception 'only the client answers a quote' using errcode = '42501';
  end if;
  if old.status = 'accepted' and (new.status is distinct from old.status or new.options is distinct from old.options) then
    raise exception 'an accepted quote can''t change' using errcode = '42501';
  end if;
  if new.status is distinct from old.status and new.status in ('issued', 'accepted') then
    raise exception 'quotes are issued through issue_quote' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- additional works priced without VAT before the registration aren't sent nor accepted after it
create or replace function private.guard_addendum_before_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('sent', 'accepted') and old.status is distinct from new.status
     and coalesce(new.vat_percent, 0) = 0 and coalesce(new.amount, 0) > 0
     -- once registered every addendum saved carries VAT: a 0 % one was priced before
     and exists (select 1 from public.organizations o where o.id = new.organization_id and o.vat_since is not null) then
    raise exception 'quote priced before VAT' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_addendum_before_vat() from public, anon, authenticated;
drop trigger if exists addenda_before_vat on public.addenda;
create trigger addenda_before_vat before update of status on public.addenda
  for each row execute function private.guard_addendum_before_vat();

-- the client page: «the offer is being updated» instead of an answer that would be refused
create or replace function private.portal_before_vat(p_number text, p_token text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.client_portal_links := private.portal_link(p_number, p_token);
  c public.contracts;
  q public.quotes;
begin
  if l.id is null then return false; end if;
  if l.contract_id is not null then
    select * into c from public.contracts where id = l.contract_id;
    if c.status in ('draft', 'sent') then
      return private.version_before_vat(c.quote_id, c.quote_version);
    end if;
    return false;
  end if;
  select * into q from public.quotes where id = l.quote_id;
  if q.id is null or q.status not in ('issued', 'pending_approval', 'draft') or q.client_decision in ('accepted', 'rejected') then
    return false;
  end if;
  return private.quote_before_vat(q.id);
end;
$$;
revoke all on function private.portal_before_vat(text, text) from public, anon, authenticated;

create or replace function public.portal_view(p_number text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_out jsonb := private.portal_view_core(p_number, p_token);
begin
  if v_out is null then return null; end if;
  return v_out || jsonb_build_object(
    'project', private.portal_project_title(p_number, p_token),
    'shared', coalesce(public.portal_link_single(p_number, p_token), false),
    'projects', private.portal_projects(p_number, p_token),
    'before_vat', private.portal_before_vat(p_number, p_token));
end;
$$;
revoke all on function public.portal_view(text, text) from public, anon, authenticated;
grant execute on function public.portal_view(text, text) to service_role;

-- no client-page link for an unsigned contract made from such a version (issue_portal_link inserts
-- before the contract is marked sent)
create or replace function private.guard_link_before_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
begin
  if new.contract_id is null then return new; end if;
  select * into c from public.contracts where id = new.contract_id;
  if c.status in ('draft', 'sent') and private.version_before_vat(c.quote_id, c.quote_version) then
    raise exception 'quote priced before VAT' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_link_before_vat() from public, anon, authenticated;
drop trigger if exists client_portal_links_before_vat on public.client_portal_links;
create trigger client_portal_links_before_vat before insert on public.client_portal_links
  for each row execute function private.guard_link_before_vat();
