-- =============================================================================
-- Linked pages, batch 3 (owner, Nov 2026, §3.18 «client actions: opened quote»):
-- the client page calls public.portal_seen once it runs in a real browser (a link preview —
-- WhatsApp fetching the page to draw its card — never runs it), and the staff who follow
-- quotes are told once per document stage:
--   quote_opened    — the issued quote (once per issued version), link /quotations/<Q>
--   contract_opened — the contract once sent (same link taken over from the quote, or its own)
-- Non-destructive: one column, two notification kinds, one function.
-- =============================================================================

alter table public.client_portal_links add column if not exists first_seen_at timestamptz;

-- only portal_seen (definer, as the table owner) stamps it: a signed-in user can't write it
create or replace function private.guard_first_seen()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.first_seen_at is distinct from old.first_seen_at and current_user = 'authenticated' then
    raise exception 'first_seen_at is set by the client page only' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger client_portal_links_first_seen before update of first_seen_at on public.client_portal_links
  for each row execute function private.guard_first_seen();

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened'));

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

-- The additional-works document on the client page (owner, Nov 2026): one addendum of the link's
-- contract, sent or accepted (never a draft), with the client's own acceptance and signature.
create or replace function public.portal_addendum_doc(p_number text, p_token text, p_addendum text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null or v_link.contract_id is null then
    return null;
  end if;
  return (
    select jsonb_build_object('id', a.id, 'number', a.number, 'title', a.title, 'description', a.description,
      'amount', a.amount, 'vat_percent', a.vat_percent, 'vat', a.vat, 'total', a.total, 'extra_days', a.extra_days,
      'status', a.status, 'created_at', a.created_at, 'accepted_at', a.accepted_at, 'accepted_name', a.accepted_name,
      'accepted_signature', a.accepted_signature)
    from public.addenda a
    where a.contract_id = v_link.contract_id and a.number = p_addendum and a.status in ('sent', 'accepted'));
end;
$$;
revoke all on function public.portal_addendum_doc(text, text, text) from public, anon, authenticated;
grant execute on function public.portal_addendum_doc(text, text, text) to service_role;
