-- =============================================================================
-- Transfer receipts from the client page (owner, Nov 2026). After transferring to the company's
-- account, the client uploads the bank's receipt for a payment asked for (or an accepted additional
-- work). A receipt NEVER records the money by itself — receipts are easy to fake. Finance is told,
-- checks the bank statement, then:
--   * confirms → the same recording as «تسجيل استلام» (record_client_payment / record_addendum_payment:
--     receipt voucher, invoice state, Qoyod), or closes it when the money was already recorded;
--   * rejects with a reason the client reads on his page (he may upload another).
-- The server reads each receipt with AI (amount, date, reference, beneficiary IBAN) and passes the
-- differences as flags; the database adds what only it knows (a reference already used, more than
-- what is left). Files: private bucket transfer-proofs (<org>/<contract>/<uuid>.<ext>), written only
-- by the server, read by finance.view within the member's projects.
-- Non-destructive: new tables, bucket, functions; portal_bank gains each line's target + the receipts.
-- =============================================================================

create table public.transfer_proofs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contract_id uuid not null references public.contracts (id) on delete cascade,
  payment_id uuid references public.contract_payments (id) on delete cascade,
  addendum_id uuid references public.addenda (id) on delete cascade,
  amount numeric(14, 2) not null check (amount > 0 and amount < 1000000000),
  transfer_date date not null,
  reference text check (char_length(reference) between 1 and 80),
  file_path text not null check (char_length(file_path) <= 200),
  file_type text not null check (file_type in ('image/jpeg', 'image/png', 'application/pdf')),
  -- SHA-256 of the file: the same photo sent twice is flagged
  file_hash text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  ai jsonb check (ai is null or octet_length(ai::text) <= 8000),
  flags text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  reject_reason text check (char_length(reject_reason) <= 500),
  recorded boolean,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  client_ip text check (char_length(client_ip) <= 64),
  client_user_agent text check (char_length(client_user_agent) <= 400),
  created_at timestamptz not null default now(),
  -- null: uploaded by the client from his page
  created_by uuid references auth.users (id) on delete set null,
  check ((payment_id is null) <> (addendum_id is null))
);
create index transfer_proofs_contract on public.transfer_proofs (contract_id, status);
create index transfer_proofs_org on public.transfer_proofs (organization_id, status);

-- a bank reference compared the way people write it (case, dashes and spaces don't matter)
create or replace function private.ref_key(p text)
returns text
language sql
immutable
set search_path = ''
as $$ select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;

alter table public.transfer_proofs enable row level security;
revoke all on public.transfer_proofs from anon, authenticated;
grant select on public.transfer_proofs to authenticated;
create policy transfer_proofs_select on public.transfer_proofs for select to authenticated
  using (private.is_member(organization_id) and private.has_permission(organization_id, 'finance.view'));
create policy transfer_proofs_project_scope on public.transfer_proofs as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, contract_id));
select private.enable_audit('public.transfer_proofs');

-- AI readings kept between «read» and «send» (the same file is not read twice); server only, a day at most
create table public.transfer_reads (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts (id) on delete cascade,
  file_hash text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  read jsonb not null check (octet_length(read::text) <= 8000),
  created_at timestamptz not null default now()
);
create index transfer_reads_lookup on public.transfer_reads (contract_id, file_hash, created_at desc);
alter table public.transfer_reads enable row level security;
revoke all on public.transfer_reads from anon, authenticated;

-- files ------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('transfer-proofs', 'transfer-proofs', false, 5242880, array['image/jpeg', 'image/png', 'application/pdf'])
on conflict (id) do nothing;
create policy transfer_proofs_files_select on storage.objects
  for select to authenticated
  using (bucket_id = 'transfer-proofs' and (select private.has_permission(private.storage_object_org(name), 'finance.view')));
create policy transfer_proofs_files_scope on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'transfer-proofs' or private.can_access_contract(private.storage_object_org(name), private.storage_object_contract(name)))
  with check (bucket_id <> 'transfer-proofs' or private.can_access_contract(private.storage_object_org(name), private.storage_object_contract(name)));

-- notification kind 'transfer_proof' (finance.manage) ---------------------------------------------
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof'));

-- each recipient's link: the contract's payments card (quotes.view), else the collections page —
-- both let finance.manage confirm it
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
    when 'quotes.view' = any (v_perms) then '/contracts/' || v_number
    when 'projects.view' = any (v_perms) and 'finance.view' = any (v_perms) then '/projects/' || v_number
  end;
  if p_kind = 'transfer_proof' then
    return case
      when 'quotes.view' = any (v_perms) then '/contracts/' || v_number || '#payments'
      when 'finance.view' = any (v_perms) then '/reports'
      else null
    end;
  elsif p_kind in ('payment_received', 'payment_late') then
    return case
      when 'quotes.view' = any (v_perms) then '/contracts/' || v_number || '#payments'
      when 'projects.view' = any (v_perms) then '/projects/' || v_number
      else p_link
    end;
  elsif p_kind in ('project_over_budget', 'project_losing') then
    return case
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

-- What a link may pay: each payment asked for and each accepted additional work asked for, with what
-- is left. Target = the payment's id, or 'ad:<addendum id>' (the app's own key for addenda).
create or replace function private.transfer_due(p_contract uuid)
returns table (target text, payment_id uuid, addendum_id uuid, label text, left_amount numeric, kind text, ord int, seq int)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id::text, p.id, null::uuid, p.label, round(p.amount - coalesce(p.paid_amount, 0), 2), coalesce(p.kind, 'schedule'), 0, p.seq
    from public.contract_payments p
   where p.contract_id = p_contract and p.status = 'requested' and p.amount - coalesce(p.paid_amount, 0) > 0.005
  union all
  select 'ad:' || a.id::text, null::uuid, a.id, a.title, round(a.total - coalesce(a.paid_amount, 0), 2), 'addendum', 1,
         (row_number() over (order by a.number))::int
    from public.addenda a
   where a.contract_id = p_contract and a.status = 'accepted' and a.payment_status = 'requested'
     and a.total - coalesce(a.paid_amount, 0) > 0.005
$$;
revoke all on function private.transfer_due(uuid) from public, anon, authenticated;

-- The client page's account card: the account, what is left to pay (with its target) and the receipts sent.
create or replace function public.portal_bank(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  o public.organizations;
  c public.contracts;
  v_due jsonb;
  v_proofs jsonb;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null or v_link.contract_id is null then
    return null;
  end if;
  select * into c from public.contracts where id = v_link.contract_id and status in ('sent', 'accepted');
  if c.id is null then
    return null;
  end if;
  select * into o from public.organizations where id = c.organization_id;
  if o.bank_iban is null then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('label', d.label, 'amount', d.left_amount, 'kind', d.kind, 'target', d.target) order by d.ord, d.seq), '[]'::jsonb)
    into v_due
    from private.transfer_due(c.id) d;
  -- each receipt names its payment (also once paid and no longer due)
  select coalesce(jsonb_agg(jsonb_build_object(
           'target', coalesce(t.payment_id::text, 'ad:' || t.addendum_id::text), 'amount', t.amount, 'date', t.transfer_date,
           'reference', t.reference, 'status', t.status, 'reason', t.reject_reason, 'recorded', t.recorded, 'created_at', t.created_at,
           'label', coalesce(p.label, a.title), 'kind', case when t.addendum_id is not null then 'addendum' else coalesce(p.kind, 'schedule') end)
           order by t.created_at desc), '[]'::jsonb)
    into v_proofs
    from (select * from public.transfer_proofs where contract_id = c.id order by created_at desc limit 20) t
    left join public.contract_payments p on p.id = t.payment_id
    left join public.addenda a on a.id = t.addendum_id;
  return jsonb_build_object('bank_name', o.bank_name, 'account_name', o.bank_account_name, 'iban', o.bank_iban, 'due', v_due, 'proofs', v_proofs);
end $$;
revoke all on function public.portal_bank(text, text) from public, anon, authenticated;
grant execute on function public.portal_bank(text, text) to service_role;

-- The server's view before storing a receipt: where its file goes, the account to compare with, what
-- is due, and the AI reading already made of the same file (by its SHA-256). Accepted contracts only.
create or replace function public.portal_transfer_context(p_number text, p_token text, p_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  c public.contracts;
  v_read jsonb;
  v_pending int;
  v_reads int;
  v_due jsonb;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null or v_link.contract_id is null then
    return null;
  end if;
  select * into c from public.contracts where id = v_link.contract_id and status = 'accepted';
  if c.id is null then
    return null;
  end if;
  if p_hash is not null then
    select r.read into v_read from public.transfer_reads r
     where r.contract_id = c.id and r.file_hash = p_hash and r.created_at > now() - interval '1 day'
     order by r.created_at desc limit 1;
  end if;
  v_pending := (select count(*) from public.transfer_proofs t where t.contract_id = c.id and t.status = 'pending');
  v_reads := (select count(*) from public.transfer_reads r where r.contract_id = c.id and r.created_at > now() - interval '1 day');
  v_due := (select coalesce(jsonb_agg(jsonb_build_object('target', d.target, 'amount', d.left_amount)), '[]'::jsonb) from private.transfer_due(c.id) d);
  return jsonb_build_object(
    'org_id', c.organization_id, 'contract_id', c.id,
    'iban', (select o.bank_iban from public.organizations o where o.id = c.organization_id),
    'due', v_due, 'pending', v_pending,
    -- an AI reading costs money and the page is public: only with something to pay, room for another
    -- receipt, and at most 15 readings a day per contract (checked before reading, never after)
    'allow_read', jsonb_array_length(v_due) > 0 and v_pending < 5 and v_reads < 15,
    'read', v_read);
end $$;
revoke all on function public.portal_transfer_context(text, text, text) from public, anon, authenticated;
grant execute on function public.portal_transfer_context(text, text, text) to service_role;

-- Keep an AI reading for the «send» step (one per file and contract; old ones dropped as we go).
create or replace function public.portal_keep_transfer_read(p_number text, p_token text, p_hash text, p_read jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  c public.contracts;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null or v_link.contract_id is null then
    return false;
  end if;
  select * into c from public.contracts where id = v_link.contract_id and status = 'accepted';
  if c.id is null or p_hash !~ '^[0-9a-f]{64}$' or p_read is null or octet_length(p_read::text) > 8000 then
    return false;
  end if;
  delete from public.transfer_reads where created_at < now() - interval '1 day';
  insert into public.transfer_reads (contract_id, file_hash, read) values (c.id, p_hash, p_read);
  return true;
end $$;
revoke all on function public.portal_keep_transfer_read(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.portal_keep_transfer_read(text, text, text, jsonb) to service_role;

-- The client sends a receipt (the server stored its file first). Returns the receipt's id; null when
-- the link isn't valid. Kept pending, finance.manage told.
create or replace function public.portal_add_transfer_proof(
  p_number text, p_token text, p_target text, p_amount numeric, p_date date, p_reference text,
  p_path text, p_type text, p_ai jsonb, p_flags text[], p_ip text, p_user_agent text, p_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  c public.contracts;
  d record;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_ref text := nullif(btrim(p_reference), '');
  v_keys text[];
  v_flags text[];
  v_id uuid;
  v_client text;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null or v_link.contract_id is null then
    return null;
  end if;
  -- the contract row is locked: two sends at once can't pass the «5 waiting» limit together
  select * into c from public.contracts where id = v_link.contract_id and status = 'accepted' for update;
  if c.id is null then
    return null;
  end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1000000000 or p_date is null
     or p_date > v_today + 1 or p_date < v_today - 180
     or p_type is null or p_type not in ('image/jpeg', 'image/png', 'application/pdf')
     or char_length(v_ref) > 80
     or p_path is null
     or p_path !~ ('^' || c.organization_id::text || '/' || c.id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|pdf)$')
     or (p_ai is not null and octet_length(p_ai::text) > 8000)
     or char_length(p_ip) > 64
     or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid receipt' using errcode = '22023';
  end if;
  select * into d from private.transfer_due(c.id) x where x.target = p_target;
  if d.target is null then
    raise exception 'nothing due on this payment' using errcode = '22023';
  end if;
  if (select count(*) from public.transfer_proofs t where t.contract_id = c.id and t.status = 'pending') >= 5 then
    raise exception 'too many receipts waiting' using errcode = '22023';
  end if;
  v_flags := array(
    select distinct f from unnest(coalesce(p_flags, '{}'::text[])) f
     where f in ('not_receipt', 'unreadable', 'amount_differs', 'date_differs', 'reference_differs', 'iban_differs', 'not_successful', 'other_currency')
     order by f);
  -- the same transfer used twice: the same file, or its reference (typed or read by the AI, written any
  -- way) on another receipt that wasn't rejected, or on money already recorded (receipt vouchers)
  if exists (select 1 from public.transfer_proofs t where t.organization_id = c.organization_id and t.file_hash = p_hash and t.status <> 'rejected') then
    v_flags := array_append(v_flags, 'duplicate_file');
  end if;
  v_keys := array_remove(array[private.ref_key(v_ref), private.ref_key(p_ai ->> 'reference')], null);
  if cardinality(v_keys) > 0 and (
       exists (select 1 from public.transfer_proofs t
                where t.organization_id = c.organization_id and t.status <> 'rejected'
                  and (private.ref_key(t.reference) = any (v_keys) or private.ref_key(t.ai ->> 'reference') = any (v_keys)))
    or exists (select 1 from public.client_receipts r where r.organization_id = c.organization_id and private.ref_key(r.reference) = any (v_keys))) then
    v_flags := array_append(v_flags, 'duplicate_reference');
  end if;
  if p_amount > d.left_amount + 0.005 then
    v_flags := array_append(v_flags, 'over_due');
  end if;
  insert into public.transfer_proofs (organization_id, contract_id, payment_id, addendum_id, amount, transfer_date, reference,
                                      file_path, file_type, file_hash, ai, flags, client_ip, client_user_agent)
  values (c.organization_id, c.id, d.payment_id, d.addendum_id, round(p_amount, 2), p_date, v_ref,
          p_path, p_type, p_hash, p_ai, v_flags, p_ip, left(p_user_agent, 400))
  returning id into v_id;
  -- the client's own action (the audit log shows «صفحة العميل», not a staff member)
  insert into public.audit_log (organization_id, actor_id, action, table_name, record_id, after)
  values (c.organization_id, null, 'client_transfer_proof', 'transfer_proofs', v_id::text,
          jsonb_build_object('target', p_target, 'amount', round(p_amount, 2), 'transfer_date', p_date, 'reference', v_ref, 'flags', to_jsonb(v_flags)));
  select cl.name into v_client from public.clients cl where cl.id = c.client_id;
  perform private.notify(c.organization_id, 'finance.manage', 'transfer_proof',
    jsonb_build_object('number', c.number, 'client', v_client, 'label', d.label, 'amount', round(p_amount, 2), 'flagged', cardinality(v_flags) > 0),
    '/contracts/' || c.number || '#payments', 'transfer_proof:' || v_id, c.id, 'finance.view');
  return v_id;
end $$;
revoke all on function public.portal_add_transfer_proof(text, text, text, numeric, date, text, text, text, jsonb, text[], text, text, text) from public, anon, authenticated;
grant execute on function public.portal_add_transfer_proof(text, text, text, numeric, date, text, text, text, jsonb, text[], text, text, text) to service_role;

-- Finance confirms: records the money (the usual recording function, so every rule of it applies),
-- or — p_record false — closes a receipt whose money was already recorded another way.
create or replace function public.confirm_transfer_proof(p_id uuid, p_record boolean, p_paid_on date, p_amount numeric, p_reference text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.transfer_proofs;
  v text;
begin
  select * into t from public.transfer_proofs where id = p_id for update;
  if t.id is null or auth.uid() is null or not private.is_member(t.organization_id)
     or not private.has_permission(t.organization_id, 'finance.manage')
     or not private.can_access_contract(t.organization_id, t.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if t.status <> 'pending' then
    raise exception 'receipt not pending' using errcode = '22023';
  end if;
  if coalesce(p_record, false) then
    -- money recorded on this payment after the receipt came may be this very transfer: never twice —
    -- finance closes the receipt instead (or records another transfer from the usual dialog)
    if exists (select 1 from public.client_receipts r
                where r.created_at > t.created_at
                  and ((t.payment_id is not null and r.payment_id = t.payment_id) or (t.addendum_id is not null and r.addendum_id = t.addendum_id))) then
      raise exception 'money recorded since the receipt' using errcode = '22023';
    end if;
    if t.payment_id is not null then
      v := public.record_client_payment(t.payment_id, p_paid_on, p_amount, 'transfer', coalesce(nullif(btrim(p_reference), ''), t.reference));
    else
      v := public.record_addendum_payment(t.addendum_id, p_paid_on, p_amount, 'transfer', coalesce(nullif(btrim(p_reference), ''), t.reference));
    end if;
  else
    v := 'closed';
  end if;
  update public.transfer_proofs
     set status = 'confirmed', recorded = coalesce(p_record, false), decided_by = auth.uid(), decided_at = now()
   where id = t.id;
  return v;
end $$;
revoke all on function public.confirm_transfer_proof(uuid, boolean, date, numeric, text) from public, anon;
grant execute on function public.confirm_transfer_proof(uuid, boolean, date, numeric, text) to authenticated, service_role;

-- Finance rejects, with a reason the client reads on his page.
create or replace function public.reject_transfer_proof(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.transfer_proofs;
  v_reason text := nullif(btrim(p_reason), '');
begin
  select * into t from public.transfer_proofs where id = p_id for update;
  if t.id is null or auth.uid() is null or not private.is_member(t.organization_id)
     or not private.has_permission(t.organization_id, 'finance.manage')
     or not private.can_access_contract(t.organization_id, t.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if t.status <> 'pending' then
    raise exception 'receipt not pending' using errcode = '22023';
  end if;
  if v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 500 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  update public.transfer_proofs
     set status = 'rejected', reject_reason = v_reason, decided_by = auth.uid(), decided_at = now()
   where id = t.id;
end $$;
revoke all on function public.reject_transfer_proof(uuid, text) from public, anon;
grant execute on function public.reject_transfer_proof(uuid, text) to authenticated, service_role;

-- A receipt left waiting is reminded to finance at 1, 3 and 7 days (daily job, service role).
create or replace function public.run_transfer_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  v_days int;
  v_n int := 0;
begin
  for t in
    select tp.*, c.number, cl.name as client_name, coalesce(p.label, a.title) as label
      from public.transfer_proofs tp
      join public.contracts c on c.id = tp.contract_id
      left join public.clients cl on cl.id = c.client_id
      left join public.contract_payments p on p.id = tp.payment_id
      left join public.addenda a on a.id = tp.addendum_id
     where tp.status = 'pending' and tp.created_at < now() - interval '1 day'
  loop
    v_days := floor(extract(epoch from now() - t.created_at) / 86400)::int;
    v_days := case when v_days >= 7 then 7 when v_days >= 3 then 3 else 1 end;
    perform private.notify(t.organization_id, 'finance.manage', 'transfer_proof',
      jsonb_build_object('number', t.number, 'client', t.client_name, 'label', t.label, 'amount', t.amount, 'waiting', v_days),
      '/contracts/' || t.number || '#payments', 'transfer_proof:' || t.id || ':' || v_days, t.contract_id, 'finance.view');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.run_transfer_reminders() from public, anon, authenticated;
grant execute on function public.run_transfer_reminders() to service_role;
