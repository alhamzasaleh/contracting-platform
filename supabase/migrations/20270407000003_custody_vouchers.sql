-- Cash sheet, piece 3 (Abdulaziz's sheet, Dec 2026): numbered custody vouchers — «سند صرف عهدة» (a top-up) and
-- «سند استرداد عهدة» (a return), one sequence CU for both; expenses carry no number.
-- * numbers and the holder's balance before the voucher are written only by the database (a user's values are
--   replaced); entries before this piece were numbered in the order of their day (then when recorded), in the year
--   of their day, their balance before worked out the same way
-- * the balance before is frozen: an entry dated back later never changes a printed voucher
-- * the dialog's key: sending it again finds the voucher made; a cancelled one says so
-- * cancelled by the owner only, with a reason (public.cancel_custody_voucher): the voucher moves to
--   petty_cash_entries_void, so every reader (cash_movements, cash_custody, the petty-cash page, Qoyod's
--   reconciliation and backfill) stops counting it unchanged; the later vouchers of that holder have their balance
--   before moved by its amount; numbers are never reused
-- * Qoyod: the CU number leads the journal's description (the worker); a voucher whose job may have reached Qoyod
--   can't be cancelled here

-- the custody vouchers' prefix (copied from 20270407000001_cash_transfers.sql, plus custody)
create or replace function private.document_prefix(p_doc_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_doc_type
    when 'client' then 'CL'
    when 'request' then 'R'
    when 'survey' then 'SV'
    when 'quote' then 'Q'
    when 'contract' then 'C'
    when 'project' then 'P'
    when 'purchase' then 'PO'
    when 'invoice' then 'INV'
    when 'addendum' then 'AD'
    when 'maintenance' then 'MR'
    when 'receipt' then 'RV'
    when 'marketer' then 'MK'
    when 'payment_voucher' then 'PV'
    when 'measurement' then 'MS'
    when 'credit_note' then 'CN'
    when 'subcontractor' then 'SC'
    when 'sub_payment' then 'SP'
    when 'material' then 'MT'
    when 'supplier' then 'SU'
    when 'sub_agreement' then 'SA'
    when 'sub_receipt' then 'SR'
    when 'owner_movement' then 'OD'
    when 'cash_transfer' then 'TR'
    when 'custody' then 'CU'
  end
$$;

alter table public.petty_cash_entries
  add column number text,
  add column balance_before numeric(14, 2),
  add column client_key uuid;

-- one year's number, for entries recorded before this piece (their day's year)
create or replace function private.document_number_in_year(p_org uuid, p_doc_type text, p_year int)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefix text := private.document_prefix(p_doc_type);
  v_value int;
begin
  insert into public.document_sequences as s (organization_id, doc_type, year, last_value)
  values (p_org, p_doc_type, p_year, 1)
  on conflict (organization_id, doc_type, year)
  do update set last_value = s.last_value + 1, updated_at = now()
  returning s.last_value into v_value;
  return v_prefix || '-' || p_year || '-' || lpad(v_value::text, greatest(3, length(v_value::text)), '0');
end;
$$;
revoke all on function private.document_number_in_year(uuid, text, int) from public;


-- entries before this piece: numbered by their day (then when recorded, then id), in their day's year; the
-- holder's balance before each from his entries dated before it and those of its day recorded before it
-- (a function of its own so the order and the balances are tested)
create or replace function private.custody_backfill_plan(p_org uuid)
returns table (id uuid, year int, before numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, extract(year from e.entry_date)::int,
         coalesce((select sum(case when x.kind = 'topup' then x.amount else -x.amount end)
                     from public.petty_cash_entries x
                    where x.account_id = e.account_id
                      and (x.entry_date < e.entry_date
                           or (x.entry_date = e.entry_date and (x.created_at, x.id) < (e.created_at, e.id)))), 0)::numeric
    from public.petty_cash_entries e
   where e.organization_id = p_org and e.kind in ('topup', 'return')
   order by e.entry_date, e.created_at, e.id
$$;
revoke all on function private.custody_backfill_plan(uuid) from public;

do $$
declare o uuid; r record;
begin
  for o in select distinct organization_id from public.petty_cash_entries loop
    for r in select p.id, p.year, p.before from private.custody_backfill_plan(o) with ordinality as p(id, year, before, n) order by p.n loop
      update public.petty_cash_entries
         set number = private.document_number_in_year(o, 'custody', r.year), balance_before = r.before
       where id = r.id;
    end loop;
  end loop;
end $$;

alter table public.petty_cash_entries
  add constraint petty_cash_entries_number check ((kind = 'expense') = (number is null)),
  add constraint petty_cash_entries_before check ((kind = 'expense') = (balance_before is null));
create unique index petty_cash_entries_org_number on public.petty_cash_entries (organization_id, number) where number is not null;
create unique index petty_cash_entries_client_key on public.petty_cash_entries (organization_id, client_key) where client_key is not null;

-- cancelled vouchers (read like the ledger; written only by cancel_custody_voucher) --------------------
create table public.petty_cash_entries_void (
  id uuid primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  account_id uuid not null references public.petty_cash_accounts (id) on delete cascade,
  kind text not null check (kind in ('topup', 'return')),
  entry_date date not null,
  amount numeric(14, 2) not null,
  description text not null,
  cash_side text,
  number text not null,
  balance_before numeric(14, 2),
  client_key uuid,
  created_at timestamptz not null,
  created_by uuid references auth.users (id) on delete set null,
  cancelled_at timestamptz not null default now(),
  cancelled_by uuid references auth.users (id) on delete set null,
  reason text not null check (char_length(btrim(reason)) between 3 and 300),
  unique (organization_id, number)
);
create index petty_cash_entries_void_account_idx on public.petty_cash_entries_void (account_id);
create unique index petty_cash_entries_void_client_key on public.petty_cash_entries_void (organization_id, client_key) where client_key is not null;
alter table public.petty_cash_entries_void enable row level security;
revoke all on public.petty_cash_entries_void from public, anon, authenticated;
grant select on public.petty_cash_entries_void to authenticated;
grant all on public.petty_cash_entries_void to service_role;
create policy petty_cash_entries_void_select on public.petty_cash_entries_void for select to authenticated
  using ((select private.has_permission(organization_id, 'finance.view'))
         or ((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')))
         or exists (select 1 from public.petty_cash_accounts a where a.id = account_id and a.holder_id = (select auth.uid())));
select private.enable_audit('public.petty_cash_entries_void');

-- a new top-up / return: its number and the holder's balance before it (database only) --------------------
create or replace function private.petty_cash_voucher()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'expense' then
    new.number := null;
    new.balance_before := null;
    return new;
  end if;
  -- the dialog's key of a voucher the owner cancelled: never recorded anew (Munira, TR)
  if new.client_key is not null and exists (select 1 from public.petty_cash_entries_void v
                                            where v.organization_id = new.organization_id and v.client_key = new.client_key) then
    raise exception 'voucher cancelled' using errcode = '22023';
  end if;
  -- one holder at a time: his balance before can't miss an entry recorded at the same moment
  perform pg_advisory_xact_lock(hashtext('petty_account:' || new.account_id::text));
  new.number := private.next_document_number(new.organization_id, 'custody');
  -- every entry dated before it and those of its own day (all recorded before it)
  select coalesce(sum(case when x.kind = 'topup' then x.amount else -x.amount end), 0) into new.balance_before
    from public.petty_cash_entries x
   where x.account_id = new.account_id and x.entry_date <= new.entry_date;
  return new;
end;
$$;
revoke all on function private.petty_cash_voucher() from public;
create trigger petty_cash_entries_b_voucher before insert on public.petty_cash_entries
  for each row execute function private.petty_cash_voucher();

-- users never change them (the ledger takes no edits anyway; the cancellation's own updates are the definer's)
create trigger petty_cash_entries_lock_number before update of number on public.petty_cash_entries
  for each row execute function private.lock_number();

-- the ledger's guard (copied from 20261211000001_addenda_subcontractors_petty_cash.sql): a delete by the database
-- itself (the cancellation) went through `return new` = null and was silently skipped — it returns the old row now
create or replace function private.guard_petty_cash_entry()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_holder uuid;
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op <> 'INSERT' then
      raise exception 'petty cash entries can''t be changed — add a correcting entry' using errcode = '42501';
    end if;
    select holder_id into v_holder from public.petty_cash_accounts where id = new.account_id;
    if new.kind in ('topup', 'return') and not private.has_permission(new.organization_id, 'finance.manage') then
      raise exception 'only finance tops up petty cash' using errcode = '42501';
    end if;
    if new.kind = 'expense' and v_holder <> auth.uid() and not private.has_permission(new.organization_id, 'purchases.manage') then
      raise exception 'not your petty cash' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

-- cancelling a voucher (the owner, with a reason) ----------------------------------------------------------
create or replace function public.cancel_custody_voucher(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.petty_cash_entries;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_sign numeric;
begin
  select * into e from public.petty_cash_entries where id = p_id;
  if e.id is null then
    if exists (select 1 from public.petty_cash_entries_void v where v.id = p_id and private.is_owner(v.organization_id)) then
      raise exception 'already cancelled' using errcode = '22023';
    end if;
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not private.is_owner(e.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if e.kind = 'expense' then
    raise exception 'not a voucher' using errcode = '22023';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'reason required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('petty_account:' || e.account_id::text));
  select * into e from public.petty_cash_entries where id = p_id for update;
  if e.id is null then
    raise exception 'already cancelled' using errcode = '22023';
  end if;
  -- Qoyod: only a job surely never there goes with it — queued and never claimed, stopped before reaching Qoyod
  -- (missing:…) or a move that posts nothing (skipped:…; a bank one only while no petty-cash reconciliation was
  -- claimed after it — the reconciliation may have carried its amount there)
  perform 1 from public.qoyod_settings s where s.organization_id = e.organization_id for update;
  if exists (select 1 from public.qoyod_sync_jobs j
             where j.organization_id = e.organization_id and j.entity_type = 'petty_cash' and j.entity_id = e.id
               and not ((j.status = 'queued' and j.first_claimed_at is null)
                        or (j.status = 'failed' and coalesce(j.last_error, '') like 'missing:%')
                        or (j.status = 'done' and coalesce(j.last_error, '') like 'skipped:%'
                            and not (j.route = 'bank' and exists (select 1 from public.qoyod_sync_jobs o
                                                                  where o.organization_id = j.organization_id
                                                                    and o.entity_type = 'petty_cash_opening'
                                                                    and o.first_claimed_at is not null
                                                                    and o.created_at > j.created_at))))) then
    raise exception 'sent to qoyod' using errcode = '22023';
  end if;
  delete from public.qoyod_sync_jobs j where j.organization_id = e.organization_id and j.entity_type = 'petty_cash' and j.entity_id = e.id;
  insert into public.petty_cash_entries_void (id, organization_id, account_id, kind, entry_date, amount, description, cash_side, number,
                                              balance_before, client_key, created_at, created_by, cancelled_by, reason)
  values (e.id, e.organization_id, e.account_id, e.kind, e.entry_date, e.amount, e.description, e.cash_side, e.number,
          e.balance_before, e.client_key, e.created_at, e.created_by, auth.uid(), v_reason);
  -- the holder's later vouchers no longer stand on it
  v_sign := case when e.kind = 'topup' then -e.amount else e.amount end;
  update public.petty_cash_entries x set balance_before = x.balance_before + v_sign
   where x.account_id = e.account_id and x.kind in ('topup', 'return') and x.id <> e.id
     and (x.entry_date > e.entry_date or (x.entry_date = e.entry_date and (x.created_at, x.id) > (e.created_at, e.id)));
  delete from public.petty_cash_entries where id = e.id;
end;
$$;
revoke all on function public.cancel_custody_voucher(uuid, text) from public, anon;
grant execute on function public.cancel_custody_voucher(uuid, text) to authenticated;


-- the bank / box movements name a custody voucher by its CU number (copied from 20270407000002_custody_split.sql)
create or replace function public.cash_movements(p_org uuid, p_since date)
returns table (day date, account text, amount numeric, kind text, number text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hr boolean := private.has_permission(p_org, 'hr.view');
  v_owner boolean := private.is_owner(p_org);
begin
  if not private.has_permission(p_org, 'finance.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  select r.paid_on, case when r.method = 'cash' then 'cash' else 'bank' end, r.amount, 'receipt'::text,
         case when private.can_access_contract(p_org, r.contract_id) then r.number end
  from public.client_receipts r
  where r.organization_id = p_org and r.paid_on > p_since
  union all
  select coalesce(p.paid_on, p.pay_now_on), coalesce(p.paid_from, p.pay_now_from), -p.total, 'purchase',
         case when p.contract_id is null or private.can_access_contract(p_org, p.contract_id) then p.number end
  from public.purchases p
  where p.organization_id = p_org
    and (p.paid_on is not null or (p.status = 'pending_approval' and p.pay_now_on is not null))
    and coalesce(p.paid_on, p.pay_now_on) > p_since
  union all
  select s.paid_on, case when s.method = 'cash' then 'cash' else 'bank' end, -s.amount, 'subcontractor',
         case when private.can_access_contract(p_org, a.contract_id) then s.number end
  from public.subcontractor_payments s
  join public.subcontractor_agreements a on a.id = s.agreement_id
  where s.organization_id = p_org and s.paid_on > p_since and s.method <> 'offset'
  union all
  -- money a subcontractor gave back (piece 5ج-1)
  select x.received_on, case when x.method = 'cash' then 'cash' else 'bank' end, x.amount, 'sub_refund',
         case when private.can_access_contract(p_org, x.contract_id) then x.number end
  from public.subcontractor_receipts x
  where x.organization_id = p_org and x.status = 'live' and x.received_on > p_since
  union all
  select v.paid_on, case when v.method = 'cash' then 'cash' else 'bank' end, -v.amount, 'reward',
         case when private.can_access_contract(p_org, v.contract_id) then v.number end
  from public.commission_payments v
  where v.organization_id = p_org and v.paid_on > p_since
  union all
  select m.refunded_at, case when m.refunded_method = 'cash' then 'cash' else 'bank' end, -m.credit_amount, 'refund',
         case when private.can_access_contract(p_org, m.contract_id) then m.number end
  from public.contract_measurements m
  where m.organization_id = p_org and m.refunded_at is not null and m.credit_amount > 0
    and m.refunded_at > p_since
  union all
  select pr.paid_on, 'bank', -coalesce((select sum(l.net) from public.payroll_lines l where l.run_id = pr.id), 0),
         case when v_hr then 'payroll' else 'other' end, case when v_hr then to_char(pr.month, 'YYYY-MM') end
  from public.payroll_runs pr
  where pr.organization_id = p_org and pr.status = 'paid' and pr.paid_on is not null and pr.paid_on > p_since
  union all
  select a.given_on, 'bank', -a.amount, case when v_hr then 'advance' else 'other' end, null::text
  from public.employee_advances a
  where a.organization_id = p_org and a.given_on > p_since
  union all
  -- staff custody is apart from the box (cash sheet piece 2): a top-up leaves the account it came from, a return
  -- enters the one it went to (`cash_side`); an expense leaves the holder's custody only (no bank / box move)
  select e.entry_date, e.cash_side,
         case when e.kind = 'topup' then -e.amount else e.amount end,
         'petty_' || e.kind, e.number
  from public.petty_cash_entries e
  where e.organization_id = p_org and e.entry_date > p_since and e.kind in ('topup', 'return')
  union all
  -- the owner's own money in and out (piece 5د-1): its amount and day for finance, its number for the owner only
  select o.moved_on, o.account, case when o.kind in ('drawing', 'advance') then -o.amount else o.amount end, 'owner', case when v_owner then o.number end
  from public.owner_movements o
  where o.organization_id = p_org and o.status = 'live' and o.moved_on > p_since
  union all
  -- money moved between the bank and the box (TR-, piece 1 of the cash sheet): out of one, into the other
  select t.moved_on, x.account,
         case when (t.direction = 'to_cash') = (x.account = 'cash') then t.amount else -t.amount end,
         'transfer', t.number
  from public.cash_transfers t
  cross join lateral (select unnest(array['bank', 'cash']) as account) x
  where t.organization_id = p_org and t.status = 'live' and t.moved_on > p_since
  union all
  select v.recovered_on, 'bank', v.recovered, 'vat_refund', null::text
  from public.input_vat_periods v
  where v.organization_id = p_org and v.recovered > 0 and v.recovered_on > p_since;
end;
$$;

-- the audit log (copied from 20270407000001_cash_transfers.sql, plus the cancelled custody vouchers)
create or replace function private.audit_rules()
returns table (tbl text, ways text[])
language sql
immutable
set search_path = ''
as $$
  values
    ('booking_settings', array['']),
    -- the owner's own money (piece 5د-1): the owner alone, a way of its own (audit_visible)
    ('owner_movements', array['owner']),
    -- money moved between the bank and the box (TR-): read with finance.view
    ('cash_transfers', array['finance.view']),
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
    -- cancelled custody vouchers (CU-): read like the ledger
    ('petty_cash_entries_void', array['finance.view', 'purchases.view+costs.view']),
    ('subcontractor_payments', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_payments_void', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_payment_acks', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_agreement_versions', array['purchases.view+costs.view']),
    ('subcontractor_agreements', array['purchases.view+costs.view']),
    ('subcontractor_work', array['purchases.view+costs.view']),
    ('subcontractor_dues', array['purchases.view+costs.view']),
    ('subcontractor_orders', array['purchases.view+costs.view']),
    ('subcontractor_backcharges', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_receipts', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_credit_notes', array['purchases.view+costs.view', 'finance.view']),
    -- the file of his tax invoice on a voucher (Saleh, Dec 2026): read like his vouchers
    ('subcontractor_invoice_files', array['purchases.view+costs.view', 'finance.view']),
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
