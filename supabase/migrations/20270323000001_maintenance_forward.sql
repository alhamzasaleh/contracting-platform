-- Piece 4هـ-1 (Abdulaziz's sheet, Dec 2026; Saleh: «نعم أضفه وأرسل»): staff forward a client's warranty
-- request to the subcontractor who did the work, once they checked it is his work's defect (not misuse).
--   * One subcontractor at a time per request; another only after he declined or staff withdrew it; every
--     forward stays (who, when, answer, reason).
--   * He sees only what staff wrote (5–1000 characters) and the client's photos they picked, with the
--     client's name · project and its place — never the request's number, the client's phone, staff notes
--     or any cost. The client's request never changes by his answer (staff resolve it as today).
--   * He answers from his page (service role, his link's checks): accept (a visit day, not before today),
--     decline (a reason), then «أنهيت الإصلاح» (≤ 4 photos of his own). Staff are told
--     (`maintenance_sub_reply`); one reminder two working days after it was sent with no answer.
--   * WhatsApp `sub_warranty` (no numbers). No money here (the back-charge is 4هـ-2).

create table public.maintenance_forwards (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  maintenance_id uuid not null references public.maintenance_requests (id) on delete cascade,
  contract_id uuid not null references public.contracts (id) on delete restrict,
  subcontractor_id uuid not null references public.subcontractors (id) on delete restrict,
  body text not null check (char_length(body) between 5 and 1000),
  photos text[] not null default '{}' check (cardinality(photos) <= 6),
  status text not null default 'sent' check (status in ('sent', 'accepted', 'declined', 'done', 'withdrawn')),
  visit_on date,
  decline_reason text check (char_length(decline_reason) between 3 and 500),
  answered_at timestamptz,
  done_photos text[] not null default '{}' check (cardinality(done_photos) <= 4),
  done_at timestamptz,
  withdraw_reason text check (char_length(withdraw_reason) between 3 and 500),
  withdrawn_at timestamptz,
  withdrawn_by uuid references auth.users (id) on delete set null,
  reminded_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);
create index maintenance_forwards_request_idx on public.maintenance_forwards (maintenance_id, created_at);
create index maintenance_forwards_sub_idx on public.maintenance_forwards (subcontractor_id, created_at desc);
-- one live forward per request (sent / accepted / done)
create unique index maintenance_forwards_one_live on public.maintenance_forwards (maintenance_id) where status in ('sent', 'accepted', 'done');

alter table public.maintenance_forwards enable row level security;
revoke all on public.maintenance_forwards from anon, authenticated;
grant select on public.maintenance_forwards to authenticated;
create policy maintenance_forwards_select on public.maintenance_forwards for select to authenticated
  using ((select private.has_permission(organization_id, 'projects.view')));
create policy maintenance_forwards_project_scope on public.maintenance_forwards as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, contract_id))
  with check (private.can_access_contract(organization_id, contract_id));
select private.enable_audit('public.maintenance_forwards');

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
    ('subcontractor_payments_void', array['purchases.view+costs.view', 'finance.view']),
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
    ('maintenance_forwards', array['projects.view']),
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

-- the notification and the WhatsApp message kinds
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply'));
alter table public.client_messages drop constraint if exists client_messages_kind_check;
alter table public.client_messages add constraint client_messages_kind_check check (kind in (
  'receipt', 'maintenance_done', 'maintenance_received', 'maintenance_closed', 'maintenance_rejected',
  'payment_request', 'payment_late', 'transfer_rejected', 'stage_done', 'stage_final', 'measurement', 'addendum',
  'survey_booked', 'request_declined', 'partner_paid', 'sub_paid',
  'maintenance_update', 'stage_received', 'handover_done', 'warranty_ending', 'credit_due', 'refund_paid',
  'quote_pending', 'contract_pending', 'partner_reward_due', 'sub_agreement', 'salary_paid', 'document_expiry',
  'stage_update', 'sub_due', 'sub_warranty'));

-- the subcontractors one may forward a request of this contract to: those with an agreement on it
-- (the same list as «نفّذ الأعمال»: running, or with recorded work), active
create or replace function private.forward_candidates(p_contract uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct g.subcontractor_id
  from public.subcontractor_agreements g
  join public.subcontractors s on s.id = g.subcontractor_id
  where g.contract_id = p_contract and s.is_active
    and (g.status = 'active' or exists (select 1 from public.subcontractor_work w where w.agreement_id = g.id))
$$;
revoke all on function private.forward_candidates(uuid) from public;

-- a mobile / phone number in any form (Arabic or Persian digits, spaces, dashes, dots, brackets between
-- them, +966 / 00966): the client's phone never goes to the subcontractor (Munira's review)
create or replace function private.text_has_phone(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
                        '([0-9])[[:space:].()-]+(?=[0-9])', '\1', 'g') ~ '[0-9]{9,}'
$$;
revoke all on function private.text_has_phone(text) from public;

create or replace function public.forward_maintenance(p_request uuid, p_sub uuid, p_body text, p_photos text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.maintenance_requests;
  s public.subcontractors;
  c record;
  v_id uuid;
  v_body text := btrim(coalesce(p_body, ''));
begin
  select * into r from public.maintenance_requests where id = p_request for update;
  if r.id is null or not private.has_permission(r.organization_id, 'projects.manage')
     or not private.can_access_contract(r.organization_id, r.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(v_body) not between 5 and 1000 or cardinality(coalesce(p_photos, '{}')) > 6 then
    raise exception 'invalid forward' using errcode = '22023';
  end if;
  if private.text_has_phone(v_body) then
    raise exception 'phone in the text' using errcode = '22023';
  end if;
  if r.status not in ('open', 'in_progress') then
    raise exception 'request not open' using errcode = '22023';
  end if;
  if not r.covered then
    raise exception 'request not covered' using errcode = '22023';
  end if;
  if private.warranty_end(r.contract_id) is null or private.warranty_end(r.contract_id) < (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'warranty ended' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_photos, '{}')) ph where not ph = any (r.photos)) then
    raise exception 'photo not of the request' using errcode = '22023';
  end if;
  select * into s from public.subcontractors where id = p_sub and organization_id = r.organization_id;
  if s.id is null or p_sub not in (select private.forward_candidates(r.contract_id)) then
    raise exception 'subcontractor not on this project' using errcode = '22023';
  end if;
  if exists (select 1 from public.maintenance_forwards f where f.maintenance_id = r.id and f.status in ('sent', 'accepted', 'done')) then
    raise exception 'already forwarded' using errcode = '22023';
  end if;
  -- a request he can't open is never «sent» (Sara, 4هـ-1): it is the proof he was asked, which a deduction rests on
  if not exists (select 1 from public.subcontractor_portal_links l where l.subcontractor_id = s.id and l.revoked_at is null and l.expires_at > now()) then
    raise exception 'no live link' using errcode = '22023';
  end if;
  insert into public.maintenance_forwards (organization_id, maintenance_id, contract_id, subcontractor_id, body, photos, created_by)
  values (r.organization_id, r.id, r.contract_id, s.id, v_body, coalesce(p_photos, '{}'), auth.uid())
  returning id into v_id;
  select ct.number into c from public.contracts ct where ct.id = r.contract_id;
  perform private.message_to(r.organization_id, null, s.phone, s.name, 'sub_warranty',
    jsonb_build_object('project', c.number, 'body', left(v_body, 120)), 'sub_warranty:' || v_id);
  return v_id;
end;
$$;
revoke all on function public.forward_maintenance(uuid, uuid, text, text[]) from public, anon;
grant execute on function public.forward_maintenance(uuid, uuid, text, text[]) to authenticated;

create or replace function public.withdraw_maintenance_forward(p_forward uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.maintenance_forwards;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into f from public.maintenance_forwards where id = p_forward for update;
  if f.id is null or not private.has_permission(f.organization_id, 'projects.manage')
     or not private.can_access_contract(f.organization_id, f.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  -- «done» too: staff checked and found it incomplete (Munira's review) — it is no longer with him
  if f.status not in ('sent', 'accepted', 'done') then
    raise exception 'forward not live' using errcode = '22023';
  end if;
  update public.maintenance_forwards set status = 'withdrawn', withdraw_reason = v_reason, withdrawn_at = now(), withdrawn_by = auth.uid()
  where id = f.id;
end;
$$;
revoke all on function public.withdraw_maintenance_forward(uuid, text) from public, anon;
grant execute on function public.withdraw_maintenance_forward(uuid, text) to authenticated;

-- the request resolved / closed / rejected by staff, or charged to the client, while still with him (sent or
-- accepted): taken back from his page (Munira's review) — the reason a code the screens translate
create or replace function private.maintenance_forward_follow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.status in ('resolved', 'closed', 'rejected') and old.status not in ('resolved', 'closed', 'rejected'))
     or (old.covered and not new.covered) then
    update public.maintenance_forwards
    set status = 'withdrawn', withdraw_reason = case when not new.covered then 'auto:charged' else 'auto:closed' end,
        withdrawn_at = now(), withdrawn_by = auth.uid()
    where maintenance_id = new.id and status in ('sent', 'accepted');
  end if;
  return null;
end;
$$;
create trigger maintenance_requests_forward_follow after update of status, covered on public.maintenance_requests
  for each row execute function private.maintenance_forward_follow();

-- staff: the forwards with the subcontractor's name (a field supervisor / projects.view member may
-- not read subcontractors), within the projects they see
create or replace function public.maintenance_forward_list(p_org uuid)
returns table (id uuid, maintenance_id uuid, subcontractor_id uuid, subcontractor_number text, subcontractor_name text, body text,
               photos text[], status text, visit_on date, decline_reason text, answered_at timestamptz, done_photos text[],
               done_at timestamptz, withdraw_reason text, withdrawn_at timestamptz, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, f.maintenance_id, s.id, s.number, s.name, f.body, f.photos, f.status, f.visit_on, f.decline_reason, f.answered_at,
         f.done_photos, f.done_at, f.withdraw_reason, f.withdrawn_at, f.created_at
  from public.maintenance_forwards f
  join public.subcontractors s on s.id = f.subcontractor_id
  where f.organization_id = p_org and private.has_permission(p_org, 'projects.view')
    and private.can_access_contract(p_org, f.contract_id)
  order by f.created_at;
$$;
revoke all on function public.maintenance_forward_list(uuid) from public, anon;
grant execute on function public.maintenance_forward_list(uuid) to authenticated;

-- staff: whom a request of each contract can go to (names only), whether WhatsApp reaches him and
-- whether his page link is live (else «أرسل له رابطاً جديداً»)
create or replace function public.maintenance_forward_choices(p_org uuid)
returns table (contract_id uuid, subcontractor_id uuid, number text, name text, reachable boolean, link_live boolean, scope text, link_extendable boolean, can_extend boolean)
language sql
stable
security definer
set search_path = ''
as $$
  -- his scope of work on the project under his name: the request goes to whoever did that work (Sara, 4هـ-1)
  select g.contract_id, s.id, s.number, s.name,
         (s.phone ~ '^[1-9][0-9]{7,14}$' and s.phone not like '9660%'),
         exists (select 1 from public.subcontractor_portal_links l where l.subcontractor_id = s.id and l.revoked_at is null and l.expires_at > now()),
         string_agg(distinct g.scope, ' · '),
         -- a link never revoked (live or expired): «مدّد الرابط» opens the same one again (4ح)
         exists (select 1 from public.subcontractor_portal_links l where l.subcontractor_id = s.id and l.revoked_at is null),
         -- the same rule as extend_subcontractor_link: purchases.manage + costs.view, seeing every project he works on
         -- (Munira, 4ح: the button never shows to someone the function refuses)
         s.is_active and private.has_permission(p_org, 'purchases.manage') and private.has_permission(p_org, 'costs.view')
           and not exists (select 1 from public.subcontractor_agreements a where a.subcontractor_id = s.id
                           and not private.can_access_contract(a.organization_id, a.contract_id))
  from public.subcontractor_agreements g
  join public.subcontractors s on s.id = g.subcontractor_id
  where g.organization_id = p_org and private.has_permission(p_org, 'projects.manage')
    and private.can_access_contract(p_org, g.contract_id)
    and s.id in (select private.forward_candidates(g.contract_id))
    and exists (select 1 from public.maintenance_requests m where m.contract_id = g.contract_id)
  group by g.contract_id, s.id, s.number, s.name, s.phone, s.is_active;
$$;
revoke all on function public.maintenance_forward_choices(uuid) from public, anon;
grant execute on function public.maintenance_forward_choices(uuid) to authenticated;

-- his page: his forwards still open and the last 10 finished (never withdrawn ones)
create or replace function public.subcontractor_portal_maintenance(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(x.j order by x.open desc, x.at desc)
    from (
      select (f.status in ('sent', 'accepted')) as open, f.created_at as at,
             row_number() over (partition by f.status in ('sent', 'accepted') order by f.created_at desc) as rn,
             jsonb_build_object('id', f.id, 'body', f.body, 'photos', case when f.status in ('sent', 'accepted') then to_jsonb(f.photos) else '[]'::jsonb end, 'status', f.status, 'visit_on', f.visit_on,
                                'reason', f.decline_reason, 'done_on', (f.done_at at time zone 'Asia/Riyadh')::date,
                                'sent_on', (f.created_at at time zone 'Asia/Riyadh')::date,
                                'client', cl.name, 'title', c.title, 'city', coalesce(c.site_city, cl.city), 'district', coalesce(c.site_district, cl.district)) as j
      from public.maintenance_forwards f
      join public.contracts c on c.id = f.contract_id
      join public.clients cl on cl.id = c.client_id
      where f.subcontractor_id = l.subcontractor_id and f.status <> 'withdrawn'
    ) x
    where x.open or x.rn <= 10
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.subcontractor_portal_maintenance(text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_maintenance(text, text) to service_role;

-- where his «done» photos go: only his own accepted forward (the server uploads them there)
create or replace function public.subcontractor_portal_forward_target(p_number text, p_token text, p_forward uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  f public.maintenance_forwards;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  select * into f from public.maintenance_forwards where id = p_forward and subcontractor_id = l.subcontractor_id and status = 'accepted';
  if f.id is null then
    return null;
  end if;
  return jsonb_build_object('org', f.organization_id, 'contract', f.contract_id);
end;
$$;
revoke all on function public.subcontractor_portal_forward_target(text, text, uuid) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_forward_target(text, text, uuid) to service_role;

-- his answer: accept (visit day ≥ today), decline (a reason), done (after accepting; his own photos)
create or replace function public.subcontractor_portal_answer_maintenance(p_number text, p_token text, p_forward uuid, p_action text,
                                                                          p_visit date, p_reason text, p_photos text[])
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  f public.maintenance_forwards;
  s public.subcontractors;
  m public.maintenance_requests;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_action text;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return false;
  end if;
  select * into f from public.maintenance_forwards where id = p_forward and subcontractor_id = l.subcontractor_id for update;
  if f.id is null or f.status = 'withdrawn' then
    raise exception 'forward not found' using errcode = '22023';
  end if;
  if p_action = 'accept' then
    if f.status <> 'sent' then
      raise exception 'already answered' using errcode = '22023';
    end if;
    if p_visit is not null and p_visit < (now() at time zone 'Asia/Riyadh')::date then
      raise exception 'visit day before today' using errcode = '22023';
    end if;
    update public.maintenance_forwards set status = 'accepted', visit_on = p_visit, answered_at = now() where id = f.id;
    v_action := 'accepted';
  elsif p_action = 'decline' then
    if f.status not in ('sent', 'accepted') then
      raise exception 'already answered' using errcode = '22023';
    end if;
    if char_length(v_reason) not between 3 and 500 then
      raise exception 'a reason is required' using errcode = '22023';
    end if;
    update public.maintenance_forwards set status = 'declined', decline_reason = v_reason, answered_at = now() where id = f.id;
    v_action := 'declined';
  elsif p_action = 'done' then
    if f.status <> 'accepted' then
      raise exception 'forward not accepted' using errcode = '22023';
    end if;
    if cardinality(coalesce(p_photos, '{}')) > 4 or exists (
      select 1 from unnest(coalesce(p_photos, '{}')) ph
      where ph !~ ('^' || f.organization_id || '/' || f.contract_id || '/sub/[0-9a-f-]{36}\.jpg$')) then
      raise exception 'photo not his' using errcode = '22023';
    end if;
    update public.maintenance_forwards set status = 'done', done_at = now(), done_photos = coalesce(p_photos, '{}') where id = f.id;
    v_action := 'done';
  else
    raise exception 'invalid action' using errcode = '22023';
  end if;
  select * into s from public.subcontractors where id = f.subcontractor_id;
  select * into m from public.maintenance_requests where id = f.maintenance_id;
  -- his own action in the audit log (not a staff member)
  insert into public.audit_log (organization_id, actor_id, action, table_name, record_id, after)
  values (f.organization_id, null, 'subcontractor_maintenance_' || v_action, 'maintenance_forwards', f.id::text,
          jsonb_build_object('subcontractor', s.name, 'visit_on', p_visit, 'reason', nullif(v_reason, ''), 'photos', cardinality(coalesce(p_photos, '{}'))));
  perform private.notify(f.organization_id, 'projects.manage', 'maintenance_sub_reply',
    jsonb_build_object('number', m.number, 'name', s.name, 'action', v_action, 'visit_on', p_visit, 'reason', nullif(v_reason, ''), 'contract', (select c.number from public.contracts c where c.id = f.contract_id)),
    '/maintenance?r=' || m.number, 'sub_reply:' || f.id || ':' || v_action, f.contract_id);
  -- an answer is a movement on his account: his link lives 90 days from now (piece 4b)
  perform private.extend_sub_link(s.id);
  return true;
end;
$$;
revoke all on function public.subcontractor_portal_answer_maintenance(text, text, uuid, text, date, text, text[]) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_answer_maintenance(text, text, uuid, text, date, text, text[]) to service_role;

-- one reminder to staff when he hasn't answered two working days after it was sent (daily job)
create or replace function public.run_maintenance_forward_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  v_n int := 0;
begin
  for f in
    select x.id, x.organization_id, x.contract_id, m.number, s.name
    from public.maintenance_forwards x
    join public.maintenance_requests m on m.id = x.maintenance_id
    join public.subcontractors s on s.id = x.subcontractor_id
    where x.status = 'sent' and x.reminded_at is null
      and private.stage_deadline(x.organization_id, x.created_at, null) <= now()
    for update of x skip locked
  loop
    perform private.notify(f.organization_id, 'projects.manage', 'maintenance_sub_reply',
      jsonb_build_object('number', f.number, 'name', f.name, 'action', 'waiting', 'contract', (select c.number from public.contracts c where c.id = f.contract_id)),
      '/maintenance?r=' || f.number, 'sub_reply:' || f.id || ':waiting', f.contract_id);
    update public.maintenance_forwards set reminded_at = now() where id = f.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.run_maintenance_forward_reminders() from public, anon, authenticated;
grant execute on function public.run_maintenance_forward_reminders() to service_role;
