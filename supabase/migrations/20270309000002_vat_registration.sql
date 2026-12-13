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
  if new.status = 'issued' and (old.status is distinct from 'issued' or new.valid_until is distinct from old.valid_until)
     and private.quote_before_vat(new.id) then
    raise exception 'quote priced before VAT' using errcode = '22023';
  end if;
  if new.client_decision = 'accepted' and old.client_decision is distinct from 'accepted'
     and private.version_before_vat(new.id, coalesce(new.client_version, new.current_version)) then
    raise exception 'quote priced before VAT' using errcode = '22023';
  end if;
  -- options can't be made of versions priced before
  if new.options is not null and new.options is distinct from old.options
     and exists (select 1 from jsonb_array_elements(new.options) e where private.version_before_vat(new.id, (e ->> 'version')::int)) then
    raise exception 'quote priced before VAT' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_quote_before_vat() from public, anon, authenticated;
drop trigger if exists quotes_before_vat on public.quotes;
create trigger quotes_before_vat before update of status, client_decision, valid_until, options on public.quotes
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
      '/projects/' || r.number || '?tab=contract', 'quote_needs_vat:' || r.id, r.id);
  end loop;
  -- open offers without such a contract
  for r in
    select q.id, q.number, cl.name as client from public.quotes q join public.clients cl on cl.id = q.client_id
     where q.organization_id = new.id
       and q.status in ('draft', 'pending_approval', 'issued')
       and (q.valid_until is null or q.valid_until >= (now() at time zone 'Asia/Riyadh')::date)
       and private.quote_before_vat(q.id)
       and not exists (select 1 from public.contracts c where c.quote_id = q.id and c.status <> 'cancelled')
  loop
    perform private.notify(new.id, 'quotes.manage', 'quote_needs_vat', jsonb_build_object('number', r.number, 'name', r.client),
      '/quotations/' || r.number, 'quote_needs_vat:' || r.id);
  end loop;
  -- additional works priced without VAT and not accepted yet: cancel and make a new one
  for r in
    select a.id, a.number, c.number as contract, c.id as contract_id, cl.name as client
      from public.addenda a join public.contracts c on c.id = a.contract_id join public.clients cl on cl.id = c.client_id
     where a.organization_id = new.id and a.status in ('approved', 'sent', 'pending_approval') and coalesce(a.vat_percent, 0) = 0 and coalesce(a.amount, 0) > 0
  loop
    perform private.notify(new.id, 'quotes.manage', 'quote_needs_vat', jsonb_build_object('number', r.number, 'name', r.client),
      '/projects/' || r.contract || '?tab=payments#addenda', 'quote_needs_vat:' || r.id, r.contract_id);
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
  -- (VAT registration) a new version on a quote whose options were priced without VAT before the
  -- registration: those options can never be offered again, so the quote becomes a single quote
  if tg_op = 'UPDATE' and new.current_version is distinct from old.current_version and new.options is not null
     and new.options is not distinct from old.options
     and exists (select 1 from jsonb_array_elements(new.options) e
                  join public.quote_versions qv on qv.quote_id = new.id and qv.version = (e ->> 'version')::int
                  join public.organizations o on o.id = qv.organization_id
                 where o.vat_since is not null and qv.created_at < o.vat_since and coalesce(qv.vat_percent, 0) = 0) then
    new.options := null;
  end if;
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
  if q.id is null or q.status not in ('issued', 'pending_approval', 'draft') or q.client_decision = 'rejected' then
    return false;
  end if;
  if q.client_decision = 'accepted' then
    -- he accepted a version priced before; no contract came of it (l.contract_id is null)
    return private.version_before_vat(q.id, coalesce(q.client_version, q.current_version));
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
  -- a view-only link answers nothing
  if new.single then return new; end if;
  if new.contract_id is null then
    if new.quote_id is not null and private.quote_before_vat(new.quote_id) then
      raise exception 'quote priced before VAT' using errcode = '22023';
    end if;
    return new;
  end if;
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

-- WhatsApp reminders never ask the client to answer an offer / contract he can't answer (Dec 2026)
create or replace function public.run_client_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_days int;
  v_step int;
  n int := 0;
begin
  update public.client_messages set status = 'failed', last_error = 'expired'
  where status = 'queued' and created_at < now() - interval '3 days';

  for r in
    select p.id, p.contract_id, p.label, p.due_event, p.kind, p.seq, p.amount - coalesce(p.paid_amount, 0) as left_amount,
           (private.payment_late_from(p) at time zone 'Asia/Riyadh')::date as asked_on, null::text as addendum, null::text as title
    from public.contract_payments p
    join public.contracts c on c.id = p.contract_id
    join public.organizations o on o.id = c.organization_id
    where p.status = 'requested' and p.requested_at is not null and o.whatsapp_auto and c.status = 'accepted'
      and p.requested_at >= o.whatsapp_auto_since
      and p.amount - coalesce(p.paid_amount, 0) > 0.005
      and not exists (select 1 from public.transfer_proofs tp where tp.payment_id = p.id and tp.status = 'pending')
      and private.payment_waits_for(p) is null
    union all
    select a.id, a.contract_id, null, null, null, null, a.total - coalesce(a.paid_amount, 0),
           (a.accepted_at at time zone 'Asia/Riyadh')::date, a.number, a.title
    from public.addenda a
    join public.contracts c on c.id = a.contract_id
    join public.organizations o on o.id = c.organization_id
    where a.status = 'accepted' and a.payment_status = 'requested' and a.accepted_at is not null and o.whatsapp_auto
      and a.accepted_at >= o.whatsapp_auto_since
      and a.total - coalesce(a.paid_amount, 0) > 0.005
      and not exists (select 1 from public.transfer_proofs tp where tp.addendum_id = a.id and tp.status = 'pending')
  loop
    v_days := v_today - r.asked_on;
    v_step := case when v_days >= 30 then 30 when v_days >= 14 then 14 when v_days >= 7 then 7 end;
    continue when v_step is null;
    perform private.message_client(r.contract_id, 'payment_late',
      jsonb_strip_nulls(jsonb_build_object('label', r.label, 'due_event', r.due_event, 'pay_kind', r.kind, 'seq', r.seq, 'addendum', r.addendum,
        'title', r.title, 'amount', r.left_amount, 'days', v_days)),
      'late:' || r.id || ':' || v_step);
    n := n + 1;
  end loop;

  -- a quote waiting 3 days for his answer (its link went out from the company's number, still valid)
  for r in
    select q.id, q.organization_id, q.number, l.id as link, cl.phone, cl.name
    from public.quotes q
    join public.client_portal_links l on l.quote_id = q.id and l.contract_id is null and l.revoked_at is null and l.expires_at > now()
    join public.clients cl on cl.id = q.client_id
    join public.organizations o on o.id = q.organization_id
    where q.status = 'issued' and q.client_decision is null and o.whatsapp_auto
      and l.wa_sent_at is not null and l.wa_sent_at <= now() - interval '3 days'
      and (q.valid_until is null or q.valid_until >= v_today)
      and not exists (select 1 from public.contracts c where c.quote_id = q.id and c.status <> 'cancelled')
      -- priced before the VAT registration: nothing for him to answer until the new version (Dec 2026)
      and not private.quote_before_vat(q.id)
  loop
    perform private.message_to(r.organization_id, null, r.phone, r.name, 'quote_pending', jsonb_build_object('number', r.number), 'qpend:' || r.link);
    n := n + 1;
  end loop;

  -- a contract sent for signature 3 days ago, not signed (its link went out from the company's number)
  for r in
    select c.id, l.id as link
    from public.contracts c
    join public.client_portal_links l on l.contract_id = c.id and l.revoked_at is null and l.expires_at > now()
    join public.organizations o on o.id = c.organization_id
    where c.status = 'sent' and o.whatsapp_auto and l.wa_sent_at is not null and l.wa_sent_at <= now() - interval '3 days'
      and not private.version_before_vat(c.quote_id, c.quote_version)
  loop
    perform private.message_client(r.id, 'contract_pending', '{}'::jsonb, 'cpend:' || r.link);
    n := n + 1;
  end loop;

  -- the warranty ending within 30 days (once per project)
  for r in
    select c.id, private.warranty_end(c.id) as ends
    from public.contracts c
    join public.organizations o on o.id = c.organization_id
    where c.status = 'accepted' and o.whatsapp_auto
  loop
    continue when r.ends is null or r.ends < v_today or r.ends > v_today + 30;
    perform private.message_client(r.id, 'warranty_ending', jsonb_build_object('warranty_end', r.ends), 'warranty:' || r.id);
    n := n + 1;
  end loop;

  -- employees: iqama / passport expiring in 30 and in 7 days (their own phone)
  for r in
    select e.id, e.organization_id, e.phone, e.full_name, x.doc, x.expires
    from public.employees e
    join public.organizations o on o.id = e.organization_id
    cross join lateral (values ('id', e.id_expiry), ('passport', e.passport_expiry)) as x(doc, expires)
    where e.status <> 'final_exit' and o.whatsapp_auto and x.expires is not null
      and x.expires between v_today and v_today + 30
  loop
    v_step := case when r.expires - v_today <= 7 then 7 else 30 end;
    perform private.message_to(r.organization_id, null, r.phone, r.full_name, 'document_expiry',
      jsonb_build_object('doc', r.doc, 'expires', r.expires), 'doc:' || r.id || ':' || r.doc || ':' || r.expires || ':' || v_step);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- the client opening it tells whoever prices it (owner, Dec 2026: «وأنت يجيك إشعار»)
create or replace function public.portal_seen(p_number text, p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  c public.contracts;
  q public.quotes;
  v_client text;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null then
    return false;
  end if;
  update public.client_portal_links set first_seen_at = now() where id = v_link.id and first_seen_at is null;
  -- (VAT registration, Dec 2026) he opened an offer priced without VAT before the registration: the
  -- page says it is being updated, and whoever prices it is told — once per version, never from a
  -- view-only link
  if not coalesce(v_link.single, false) and private.portal_before_vat(p_number, p_token) then
    if v_link.contract_id is not null then
      select * into c from public.contracts where id = v_link.contract_id;
    end if;
    select * into q from public.quotes where id = coalesce(v_link.quote_id, c.quote_id);
    select cl.name into v_client from public.clients cl where cl.id = q.client_id;
    if c.id is not null and c.status = 'sent' then
      perform private.notify(c.organization_id, 'quotes.manage', 'quote_needs_vat',
        jsonb_build_object('number', c.number, 'name', v_client, 'opened', true),
        '/projects/' || c.number || '?tab=contract', 'quote_needs_vat_open:' || c.id, c.id);
    else
      perform private.notify(q.organization_id, 'quotes.manage', 'quote_needs_vat',
        jsonb_build_object('number', q.number, 'name', v_client, 'opened', true),
        '/quotations/' || q.number, 'quote_needs_vat_open:' || q.id || ':' || q.current_version);
    end if;
    return true;
  end if;
  if v_link.contract_id is not null then
    select * into c from public.contracts where id = v_link.contract_id;
  end if;
  -- the quote stage: a quote link, or a contract still being prepared (draft) from the quote
  if c.id is null or c.status = 'draft' then
    select * into q from public.quotes where id = coalesce(v_link.quote_id, c.quote_id);
    if q.id is not null and q.status = 'issued' then
      select cl.name into v_client from public.clients cl where cl.id = q.client_id;
      perform private.notify(q.organization_id, 'quotes.view', 'quote_opened',
        jsonb_build_object('number', q.number, 'name', v_client),
        '/quotations/' || q.number,
        'quote_opened:' || q.id || ':' || q.current_version);
    end if;
  elsif c.status = 'sent' then
    select cl.name into v_client from public.clients cl where cl.id = c.client_id;
    perform private.notify(c.organization_id, 'quotes.view', 'contract_opened',
      jsonb_build_object('number', c.number, 'name', v_client),
      '/contracts/' || c.number,
      'contract_opened:' || c.id, c.id);
  end if;
  return true;
end;
$$;
revoke all on function public.portal_seen(text, text) from public, anon, authenticated;
grant execute on function public.portal_seen(text, text) to service_role;
