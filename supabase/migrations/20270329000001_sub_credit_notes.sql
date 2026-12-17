-- Piece 5ج-2 (Abdulaziz's sheet, Dec 2026): a subcontractor's credit note — the tax document HE issues to
-- lower his tax invoice when part of what it charged is no longer his work (an advance left on a closed
-- agreement, or money he gave back with a receipt SR-).
-- * we record his note, never issue one: its number is his, as he wrote it (one per invoice)
-- * it never changes the voucher nor his invoice (invoice_vat stays): it lowers our input VAT, negative, in
--   the quarter of ITS date (the original quarter is never reopened) — a quarter closed before it is
--   recorded says it «late», like purchases
-- * one rule for what is expected (`private.sub_credit_expected`): his invoices' VAT on the agreement − his
--   notes − the VAT our net payments (vouchers − receipts) cover now; an advance carries VAT while the
--   agreement runs (it becomes work), not once closed. A running agreement with less work → 0 (the next
--   voucher takes it, rule 2b)
-- * his balance, the bank and the project's cost never move
-- * the 2b chain: a receipt lowers what later vouchers count as paid, a note lowers the VAT they count as
--   carried; «راجع فاتورته» compares his invoice less its notes
-- * no user writes: record_sub_credit_note / remove_sub_credit_note only

create table public.subcontractor_credit_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  subcontractor_id uuid not null references public.subcontractors (id) on delete restrict,
  agreement_id uuid not null references public.subcontractor_agreements (id) on delete restrict,
  contract_id uuid not null references public.contracts (id) on delete restrict,
  -- the voucher carrying the tax invoice it lowers (a removed note lets go of it when that voucher is cancelled)
  payment_id uuid references public.subcontractor_payments (id) on delete restrict,
  -- his invoice's number as it was when the note was written (kept after the voucher is cancelled)
  invoice_number text not null check (char_length(invoice_number) between 1 and 40),
  note_number text not null check (char_length(note_number) between 1 and 40),
  note_date date not null,
  net numeric(14, 2) not null check (net > 0),
  vat numeric(14, 2) not null check (vat > 0),
  file_path text,
  file_type text check (file_type is null or file_type in ('image/jpeg', 'image/png', 'application/pdf')),
  client_key uuid,
  -- when it was written: a quarter closed after it covers it (like invoice_set_at)
  recorded_at timestamptz not null default clock_timestamp(),
  removed_at timestamptz,
  removed_by uuid references auth.users (id) on delete set null,
  removed_reason text check (removed_reason is null or char_length(removed_reason) between 3 and 300),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  constraint subcontractor_credit_notes_file check ((file_path is null) = (file_type is null)),
  constraint subcontractor_credit_notes_removed check ((removed_at is null) = (removed_reason is null)),
  constraint subcontractor_credit_notes_live_payment check (removed_at is not null or payment_id is not null)
);
-- his number once per subcontractor among live notes (another subcontractor may use the same)
create unique index subcontractor_credit_notes_number on public.subcontractor_credit_notes (subcontractor_id, lower(note_number)) where removed_at is null;
create unique index subcontractor_credit_notes_client_key on public.subcontractor_credit_notes (organization_id, client_key) where client_key is not null;
create unique index subcontractor_credit_notes_file on public.subcontractor_credit_notes (file_path) where file_path is not null;
create index subcontractor_credit_notes_agreement on public.subcontractor_credit_notes (agreement_id) where removed_at is null;
create index subcontractor_credit_notes_payment on public.subcontractor_credit_notes (payment_id) where removed_at is null;
create index subcontractor_credit_notes_contract on public.subcontractor_credit_notes (contract_id);

alter table public.subcontractor_credit_notes enable row level security;
create policy subcontractor_credit_notes_select on public.subcontractor_credit_notes for select to authenticated
  using (((select private.has_permission(organization_id, 'purchases.view')) and (select private.has_permission(organization_id, 'costs.view')))
         or (select private.has_permission(organization_id, 'finance.view')));
create policy subcontractor_credit_notes_project_scope on public.subcontractor_credit_notes as restrictive for all to authenticated
  using (private.can_access_contract(organization_id, contract_id))
  with check (private.can_access_contract(organization_id, contract_id));
revoke all on public.subcontractor_credit_notes from public, anon, authenticated;
grant select on public.subcontractor_credit_notes to authenticated;
grant all on public.subcontractor_credit_notes to service_role;
select private.enable_audit('public.subcontractor_credit_notes');

-- 1) what is expected -----------------------------------------------------------------------------
-- his notes' VAT on one voucher's invoice
create or replace function private.sub_payment_noted(p_payment uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(n.vat), 0) from public.subcontractor_credit_notes n where n.payment_id = p_payment and n.removed_at is null
$$;
revoke all on function private.sub_payment_noted(uuid) from public;

-- the VAT his note is expected to take off (≥ 0, 2 decimals): his invoices − his notes − what our net payments cover
create or replace function private.sub_credit_expected(p_agreement uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_invoiced numeric;
  v_noted numeric;
  v_paid numeric;
  v_work numeric;
  v_covered numeric;
  v_number text;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  if g.id is null then
    return 0;
  end if;
  select s.vat_number into v_number from public.subcontractors s where s.id = g.subcontractor_id;
  -- not registered, or no voucher with his invoice: nothing was counted as recoverable
  select coalesce(sum(p.vat), 0) into v_invoiced from public.subcontractor_payments p
  where p.agreement_id = g.id and p.invoice_number is not null and p.vat > 0;
  if v_number is null or v_invoiced <= 0 then
    return 0;
  end if;
  select coalesce(sum(n.vat), 0) into v_noted from public.subcontractor_credit_notes n where n.agreement_id = g.id and n.removed_at is null;
  v_paid := coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id), 0) - private.agreement_refunded(g.id);
  v_work := coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = g.id), 0);
  -- a closed agreement: nothing more will become work, so money paid ahead carries no VAT
  if g.status = 'closed' then
    v_paid := least(v_paid, v_work);
  end if;
  select c.vat into v_covered from private.sub_vat_covered(g.id, greatest(v_paid, 0), (now() at time zone 'Asia/Riyadh')::date) c;
  return greatest(0, round(v_invoiced - v_noted - coalesce(v_covered, 0), 2));
end;
$$;
revoke all on function private.sub_credit_expected(uuid) from public;

-- the amount before VAT his note should carry (criterion 21, Munira): the money behind the VAT expected, i.e. his
-- invoices' taxable parts (which include their VAT) − his notes − what our net payments cover, less that VAT —
-- 900.00 paid ahead with 117.39 → 782.61, never 117.39 × 100 / 15 = 782.60 (a total of 899.99). When those
-- don't give a pair at the rate (an invoice above its work's VAT), the VAT worked back at the rate.
create or replace function private.sub_credit_expected_net(p_agreement uuid, p_vat numeric)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_rate numeric;
  v_taxable numeric;
  v_noted numeric;
  v_paid numeric;
  v_work numeric;
  v_cov numeric;
  v_net numeric;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  v_rate := private.sub_vat_rate(g.organization_id);
  if g.id is null or p_vat is null or p_vat <= 0 or v_rate <= 0 then
    return 0;
  end if;
  select coalesce(sum(p.taxable), 0) into v_taxable from public.subcontractor_payments p
  where p.agreement_id = g.id and p.invoice_number is not null and p.vat > 0;
  select coalesce(sum(n.net + n.vat), 0) into v_noted from public.subcontractor_credit_notes n where n.agreement_id = g.id and n.removed_at is null;
  v_paid := coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id), 0) - private.agreement_refunded(g.id);
  v_work := coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = g.id), 0);
  if g.status = 'closed' then
    v_paid := least(v_paid, v_work);
  end if;
  select c.taxable into v_cov from private.sub_vat_covered(g.id, greatest(v_paid, 0), (now() at time zone 'Asia/Riyadh')::date) c;
  v_net := round(v_taxable - v_noted - coalesce(v_cov, 0) - p_vat, 2);
  if v_net > 0 and abs(p_vat - round(v_net * v_rate / 100, 2)) <= 0.01 then
    return v_net;
  end if;
  return round(p_vat * 100 / v_rate, 2);
end;
$$;
revoke all on function private.sub_credit_expected_net(uuid, numeric) from public;

-- what lies behind it, for his page (Sara): money he gave back (its latest receipt), else the agreement closed, else his work
create or replace function private.sub_credit_reason(p_agreement uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when r.id is not null then jsonb_build_object('reason', 'refund', 'refund', jsonb_build_object('number', r.number, 'amount', r.refund_part))
    when g.status = 'closed' then jsonb_build_object('reason', 'closed', 'refund', null)
    else jsonb_build_object('reason', 'work', 'refund', null)
  end
  from public.subcontractor_agreements g
  left join lateral (
    select x.id, x.number, x.refund_part from public.subcontractor_receipts x
    where x.agreement_id = g.id and x.status = 'live' and x.refund_part > 0 order by x.received_on desc, x.created_at desc limit 1
  ) r on true
  where g.id = p_agreement
$$;
revoke all on function private.sub_credit_reason(uuid) from public;

-- notes above what his invoices less our net payments may carry (0 when sound): what a change that
-- moves our net payments (a receipt cancelled, an agreement reopened) must never leave
create or replace function private.sub_credit_excess(p_agreement uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_invoiced numeric;
  v_noted numeric;
  v_paid numeric;
  v_work numeric;
  v_covered numeric;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  select coalesce(sum(n.vat), 0) into v_noted from public.subcontractor_credit_notes n where n.agreement_id = p_agreement and n.removed_at is null;
  if g.id is null or v_noted <= 0 then
    return 0;
  end if;
  select coalesce(sum(p.vat), 0) into v_invoiced from public.subcontractor_payments p
  where p.agreement_id = g.id and p.invoice_number is not null and p.vat > 0;
  v_paid := coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = g.id), 0) - private.agreement_refunded(g.id);
  v_work := coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = g.id), 0);
  if g.status = 'closed' then
    v_paid := least(v_paid, v_work);
  end if;
  select c.vat into v_covered from private.sub_vat_covered(g.id, greatest(v_paid, 0), (now() at time zone 'Asia/Riyadh')::date) c;
  return greatest(0, round(v_noted - (v_invoiced - coalesce(v_covered, 0)), 2));
end;
$$;
revoke all on function private.sub_credit_excess(uuid) from public;

-- for the screens: every agreement the viewer sees with a note expected, and the invoice to name
create or replace function public.sub_credits_expected(p_org uuid)
returns table (agreement_id uuid, subcontractor_id uuid, vat numeric, net numeric, payment_id uuid, invoice_number text, invoice_date date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rate numeric := private.sub_vat_rate(p_org);
begin
  if not (private.has_permission(p_org, 'finance.view') or (private.has_permission(p_org, 'purchases.view') and private.has_permission(p_org, 'costs.view'))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  select e.id, e.subcontractor_id, e.v, private.sub_credit_expected_net(e.id, e.v), i.id, i.invoice_number, coalesce(i.invoice_date, i.paid_on)
  from (
    select g.id, g.subcontractor_id, private.sub_credit_expected(g.id) as v
    from public.subcontractor_agreements g
    join public.subcontractors s on s.id = g.subcontractor_id
    where g.organization_id = p_org and s.vat_number is not null and private.can_access_contract(p_org, g.contract_id)
      and exists (select 1 from public.subcontractor_payments p where p.agreement_id = g.id and p.invoice_number is not null and p.vat > 0)
  ) e
  -- the invoice with most VAT not yet noted, the newest first
  cross join lateral (
    select p.id, p.invoice_number, p.invoice_date, p.paid_on from public.subcontractor_payments p
    where p.agreement_id = e.id and p.invoice_number is not null and p.vat > 0
    order by p.vat - private.sub_payment_noted(p.id) desc, coalesce(p.invoice_date, p.paid_on) desc, p.created_at desc
    limit 1
  ) i
  where e.v > 0.005;
end;
$$;
revoke all on function public.sub_credits_expected(uuid) from public, anon;
grant execute on function public.sub_credits_expected(uuid) to authenticated;

-- 2) recording his note ---------------------------------------------------------------------------
create or replace function public.record_sub_credit_note(p_agreement uuid, p_payment uuid, p_number text, p_date date,
                                                          p_net numeric, p_vat numeric, p_key uuid default null,
                                                          p_file_path text default null, p_file_type text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  s public.subcontractors;
  p public.subcontractor_payments;
  n public.subcontractor_credit_notes;
  v_number text := private.sub_invoice_text(p_number);
  v_expected numeric;
  v_rate numeric;
  v_ext text;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  if g.id is null or not private.has_permission(g.organization_id, 'finance.manage')
     or not private.can_access_contract(g.organization_id, g.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- the same dialog sent again after a lost answer: the note it made, never a second one
  if p_key is not null then
    select * into n from public.subcontractor_credit_notes where organization_id = g.organization_id and client_key = p_key;
    if n.id is not null then
      if n.agreement_id = g.id and n.payment_id = p_payment and n.note_number = v_number and n.note_date = p_date and n.net = p_net and n.vat = p_vat then
        return n.id;
      end if;
      raise exception 'key changed' using errcode = '22023';
    end if;
  end if;
  -- serialised with his vouchers / receipts on it
  perform 1 from public.subcontractor_agreements where id = g.id for update;
  select * into s from public.subcontractors where id = g.subcontractor_id;
  if s.vat_number is null then
    raise exception 'not registered' using errcode = '22023';
  end if;
  if v_number is null or char_length(v_number) > 40 then
    raise exception 'invalid number' using errcode = '22023';
  end if;
  if p_net is null or p_vat is null or p_net <= 0 or p_vat <= 0 or p_net <> round(p_net, 2) or p_vat <> round(p_vat, 2) or p_net > 100000000 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;
  select * into p from public.subcontractor_payments where id = p_payment and agreement_id = g.id;
  if p.id is null or p.invoice_number is null or p.vat <= 0 then
    raise exception 'invalid invoice' using errcode = '22023';
  end if;
  v_expected := private.sub_credit_expected(g.id);
  if v_expected <= 0.005 then
    raise exception 'nothing expected' using errcode = '22023';
  end if;
  if p_vat > v_expected + 0.005 then
    raise exception 'more than expected:%', to_char(v_expected, 'FM999999999990.00') using errcode = '22023';
  end if;
  if p_vat > p.vat - private.sub_payment_noted(p.id) + 0.005 then
    raise exception 'more than the invoice:%', to_char(greatest(0, p.vat - private.sub_payment_noted(p.id)), 'FM999999999990.00') using errcode = '22023';
  end if;
  v_rate := private.sub_vat_rate(g.organization_id);
  if abs(p_vat - round(p_net * v_rate / 100, 2)) > 0.01 then
    raise exception 'vat rate' using errcode = '22023';
  end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Riyadh')::date or p_date < coalesce(p.invoice_date, p.paid_on)
     or s.vat_since is null or p_date < s.vat_since then
    raise exception 'invalid date' using errcode = '22023';
  end if;
  if exists (select 1 from public.subcontractor_credit_notes x where x.subcontractor_id = s.id and x.removed_at is null and lower(x.note_number) = lower(v_number)) then
    raise exception 'number taken' using errcode = '22023';
  end if;
  if p_file_path is not null then
    v_ext := case p_file_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'application/pdf' then 'pdf' end;
    if v_ext is null
       or p_file_path !~ ('^' || g.organization_id::text || '/' || g.contract_id::text || '/scn-[0-9a-f-]{36}\.' || v_ext || '$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'transfer-proofs' and o.name = p_file_path)
       or exists (select 1 from public.subcontractor_credit_notes x where x.file_path = p_file_path) then
      raise exception 'invalid file' using errcode = '22023';
    end if;
  elsif p_file_type is not null then
    raise exception 'invalid file' using errcode = '22023';
  end if;
  insert into public.subcontractor_credit_notes (organization_id, subcontractor_id, agreement_id, contract_id, payment_id, invoice_number, note_number, note_date,
                                                 net, vat, file_path, file_type, client_key, created_by)
  values (g.organization_id, g.subcontractor_id, g.id, g.contract_id, p.id, p.invoice_number, v_number, p_date, p_net, p_vat, p_file_path, p_file_type, p_key, auth.uid())
  returning * into n;
  return n.id;
end;
$$;
revoke all on function public.record_sub_credit_note(uuid, uuid, text, date, numeric, numeric, uuid, text, text) from public, anon;
grant execute on function public.record_sub_credit_note(uuid, uuid, text, date, numeric, numeric, uuid, text, text) to authenticated;

-- a VAT quarter closed after it was written covers it (exactly what the closing counted)
create or replace function private.sub_credit_closed(n public.subcontractor_credit_notes)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select n.removed_at is null and exists (
    select 1 from public.input_vat_periods r
    where r.organization_id = n.organization_id and r.period = date_trunc('quarter', n.note_date)::date
      and r.vat_since is not null and n.note_date >= r.vat_since and n.recorded_at <= r.closed_at)
$$;
revoke all on function private.sub_credit_closed(public.subcontractor_credit_notes) from public;

-- the quarter it lowers: from the company's VAT registration on (like his vouchers)
create or replace function private.sub_credit_vat_quarter(n public.subcontractor_credit_notes)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select date_trunc('quarter', n.note_date)::date
  from public.organizations o
  where o.id = n.organization_id and n.removed_at is null and o.vat_since is not null
    and n.note_date >= (o.vat_since at time zone 'Asia/Riyadh')::date
$$;
revoke all on function private.sub_credit_vat_quarter(public.subcontractor_credit_notes) from public;

-- 3) removing one entered by mistake ---------------------------------------------------------------
create or replace function public.remove_sub_credit_note(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  n public.subcontractor_credit_notes;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into n from public.subcontractor_credit_notes where id = p_id;
  if n.id is null or not private.has_permission(n.organization_id, 'finance.manage')
     or not private.can_access_contract(n.organization_id, n.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'reason required' using errcode = '22023';
  end if;
  perform 1 from public.subcontractor_agreements where id = n.agreement_id for update;
  select * into n from public.subcontractor_credit_notes where id = p_id for update;
  if n.removed_at is not null then
    raise exception 'already removed' using errcode = '22023';
  end if;
  if private.sub_credit_closed(n) then
    raise exception 'note in a closed quarter' using errcode = '55000';
  end if;
  update public.subcontractor_credit_notes set removed_at = now(), removed_by = auth.uid(), removed_reason = v_reason where id = p_id;
end;
$$;
revoke all on function public.remove_sub_credit_note(uuid, text) from public, anon;
grant execute on function public.remove_sub_credit_note(uuid, text) to authenticated;

-- 4) reopening a closed agreement: an advance whose VAT his note took off must come back first ---------
create or replace function private.sub_agreement_reopen_credit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'closed' and new.status = 'active'
     and exists (select 1 from public.subcontractor_credit_notes n where n.agreement_id = new.id and n.removed_at is null)
     and coalesce((select sum(p.amount) from public.subcontractor_payments p where p.agreement_id = new.id), 0) - private.agreement_refunded(new.id)
         > coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = new.id), 0) + 0.005 then
    raise exception 'refund the advance first' using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function private.sub_agreement_reopen_credit() from public;
create trigger subcontractor_agreements_reopen_credit before update of status on public.subcontractor_agreements
  for each row execute function private.sub_agreement_reopen_credit();

-- 4b) a receipt his note relies on can't be cancelled (Munira, 5ج-2 round 1): cancelling it would leave his
-- note taking off VAT our net payments still carry (an advance on a running agreement) — remove the note first
create or replace function private.sub_receipt_cancel_credit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text;
begin
  if old.status = 'live' and new.status = 'cancelled' and private.sub_credit_excess(new.agreement_id) > 0.005 then
    select n.note_number into v_note from public.subcontractor_credit_notes n
    where n.agreement_id = new.agreement_id and n.removed_at is null order by n.note_date desc, n.recorded_at desc limit 1;
    raise exception 'credit note relies on it:%', v_note using errcode = '55000';
  end if;
  return null;
end;
$$;
revoke all on function private.sub_receipt_cancel_credit() from public;
create trigger subcontractor_receipts_zz_credit after update of status on public.subcontractor_receipts
  for each row execute function private.sub_receipt_cancel_credit();

-- 4c) a voucher whose invoice his live note lowers can't be cancelled until the note is removed; a removed
-- note lets go of it (it keeps his invoice's number) — Munira: the voucher stayed locked for good
create or replace function private.sub_payment_delete_credit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text;
begin
  select n.note_number into v_note from public.subcontractor_credit_notes n
  where n.payment_id = old.id and n.removed_at is null order by n.note_date desc, n.recorded_at desc limit 1;
  if v_note is not null then
    raise exception 'credit note on it:%', v_note using errcode = '55000';
  end if;
  update public.subcontractor_credit_notes set payment_id = null where payment_id = old.id and removed_at is not null;
  return old;
end;
$$;
revoke all on function private.sub_payment_delete_credit() from public;
create trigger subcontractor_payments_credit_guard before delete on public.subcontractor_payments
  for each row execute function private.sub_payment_delete_credit();

-- 5) the 2b chain reads receipts and notes; it runs again when one is written ---------------------
create or replace function private.sub_vat_on_receipt_or_note()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.sub_vat_recompute(coalesce(new.agreement_id, old.agreement_id));
  return null;
end;
$$;
revoke all on function private.sub_vat_on_receipt_or_note() from public;
create trigger subcontractor_receipts_zz_voucher_vat after insert or update of status on public.subcontractor_receipts
  for each row execute function private.sub_vat_on_receipt_or_note();
create trigger subcontractor_credit_notes_zz_voucher_vat after insert or update of removed_at on public.subcontractor_credit_notes
  for each row execute function private.sub_vat_on_receipt_or_note();

-- 6) input VAT: his notes, negative, in their own quarter -------------------------------------------
create or replace function public.input_vat_sub_credits(p_org uuid)
returns table (id uuid, note_number text, note_date date, recorded_at timestamptz, net numeric, vat numeric, contract_id uuid,
               sub_number text, sub_name text, sub_vat text, invoice_number text, payment_number text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.has_permission(p_org, 'finance.view') and private.has_permission(p_org, 'purchases.view')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  select n.id, n.note_number, n.note_date, n.recorded_at, n.net, n.vat, n.contract_id, s.number, s.name, s.vat_number, n.invoice_number, p.number
  from public.subcontractor_credit_notes n
  join public.subcontractors s on s.id = n.subcontractor_id
  join public.subcontractor_payments p on p.id = n.payment_id
  where n.organization_id = p_org and n.removed_at is null and private.can_access_contract(p_org, n.contract_id)
  order by n.note_date, n.recorded_at;
end;
$$;
revoke all on function public.input_vat_sub_credits(uuid) from public, anon;
grant execute on function public.input_vat_sub_credits(uuid) to authenticated;

-- a closed quarter's notes, for his card (a covered note can't be removed until the quarter is reopened)
create or replace function public.sub_credits_closed(p_org uuid)
returns table (id uuid, period date)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.has_permission(p_org, 'finance.view') or (private.has_permission(p_org, 'purchases.view') and private.has_permission(p_org, 'costs.view'))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  select n.id, date_trunc('quarter', n.note_date)::date
  from public.subcontractor_credit_notes n
  where n.organization_id = p_org and n.removed_at is null and private.can_access_contract(p_org, n.contract_id) and private.sub_credit_closed(n);
end;
$$;
revoke all on function public.sub_credits_closed(uuid) from public, anon;
grant execute on function public.sub_credits_closed(uuid) to authenticated;

-- the chain itself (copied from 20270319000002_sub_taxable_base.sql): receipts / notes before each voucher
create or replace function private.sub_vat_recompute(p_agreement uuid, p_all boolean default false, p_strict boolean default false, p_free uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p record;
  v_paid numeric := 0;
  v_taxable numeric := 0;
  v_vat numeric := 0;
  v_qoyod boolean;
  r record;
  v_rate numeric;
  v_cap numeric;
  v_eff numeric;
  v_eff_taxable numeric;
  v_closed boolean;
  v_recv numeric;
  v_ntax numeric;
  v_nvat numeric;
  v_pnoted numeric;
  v_est numeric;
begin
  -- serialised with payments on the agreement, and with the Qoyod worker claiming their jobs
  perform 1 from public.subcontractor_agreements where id = p_agreement for update;
  perform 1 from public.qoyod_sync_jobs j
  where j.entity_id in (select x.id from public.subcontractor_payments x where x.agreement_id = p_agreement) for update;
  v_rate := private.sub_vat_rate((select g.organization_id from public.subcontractor_agreements g where g.id = p_agreement));
  perform set_config('app.sub_vat', 'on', true);
  for p in select x.id, x.amount, x.paid_on, x.created_at, x.taxable, x.vat, x.invoice_number, x.invoice_vat, x.invoice_vat_estimate,
                  x.invoice_review, x.invoice_vat_now from public.subcontractor_payments x
           where x.agreement_id = p_agreement order by x.paid_on, x.created_at, x.id
  loop
    v_paid := v_paid + p.amount;
    v_qoyod := not p_all and private.sub_payment_in_qoyod(p.id);
    -- a closed VAT quarter covers it (piece 2c-1): kept as it stands, like one in Qoyod
    v_closed := not p_all and not v_qoyod and private.sub_voucher_closed((select x from public.subcontractor_payments x where x.id = p.id));
    -- piece 5ج-2: money he gave back before it lowers what it counts as paid; his credit notes before it lower
    -- the VAT counted as carried (the next voucher never carries the VAT his note took off again)
    select coalesce(sum(x.amount), 0) into v_recv from public.subcontractor_receipts x
    where x.agreement_id = p_agreement and x.status = 'live' and (x.received_on, x.created_at) < (p.paid_on, p.created_at);
    select coalesce(sum(x.net), 0), coalesce(sum(x.vat), 0) into v_ntax, v_nvat from public.subcontractor_credit_notes x
    where x.agreement_id = p_agreement and x.removed_at is null and (x.note_date, x.recorded_at) < (p.paid_on, p.created_at);
    select * into r from private.sub_payment_share(p_agreement, v_paid - v_recv, p.paid_on, p.amount, v_taxable - v_ntax, v_vat - v_nvat);
    -- «راجع فاتورته» compares his invoice less its notes — a note counts here only for the part of the work's VAT
    -- the chain sees gone; the rest of it answers money given back / an agreement closed after this voucher,
    -- which the chain never reads (Munira, 5ج-2 round 1: a sound invoice was flagged once his note came)
    v_pnoted := private.sub_payment_noted(p.id);
    v_est := p.invoice_vat_estimate;
    if v_est is not null and v_pnoted > 0 and v_est > r.vat then
      v_est := greatest(r.vat, v_est - v_pnoted);
    end if;
    -- a voucher with his invoice: its VAT = his invoice's, never above what it may carry that day
    if p.invoice_vat is not null then
      v_cap := private.sub_invoice_vat_max(p_agreement, p.paid_on, p.amount, r.taxable, r.vat);
      v_eff := least(p.invoice_vat, v_cap);
      v_eff_taxable := private.sub_taxable_for(v_eff, v_rate, p.amount, r.taxable, r.vat);
    end if;
    if v_closed then
      if p.invoice_vat is not null then
        v_cap := private.sub_invoice_vat_max(p_agreement, p.paid_on, p.amount, r.taxable, r.vat);
        v_eff := least(p.invoice_vat, v_cap);
        v_eff_taxable := private.sub_taxable_for(v_eff, v_rate, p.amount, r.taxable, r.vat);
        -- a registration / basis change that would move it: reopen the quarter first
        if p_strict and (v_eff is distinct from p.vat or (v_eff_taxable is distinct from p.taxable and not private.sub_taxable_fits(p.taxable, v_eff, v_rate, p.amount))) then
          raise exception 'voucher in a closed quarter' using errcode = '55000';
        end if;
        if p.invoice_vat_estimate is not null
           and (r.vat is distinct from p.invoice_vat_now or (r.vat is distinct from v_est) <> p.invoice_review) then
          update public.subcontractor_payments set invoice_vat_now = r.vat, invoice_review = (r.vat is distinct from v_est)
          where id = p.id;
        end if;
      end if;
      if private.sub_vat_rounding(p.vat, v_rate, r.taxable, r.vat) then
        v_taxable := v_taxable + r.taxable;
        v_vat := v_vat + r.vat;
      else
        v_taxable := v_taxable + p.taxable;
        v_vat := v_vat + p.vat;
      end if;
      continue;
    end if;
    if v_qoyod then
      -- in Qoyod a voucher with his invoice is judged by its invoice, not by our recount (Munira, round 11)
      if p_strict and p.invoice_vat is not null and (v_eff is distinct from p.vat or (v_eff_taxable is distinct from p.taxable and not private.sub_taxable_fits(p.taxable, v_eff, v_rate, p.amount))) then
        raise exception 'vat change in qoyod' using errcode = '55000';
      end if;
      -- in Qoyod its VAT stays as on his invoice, but a change of its work still asks for his note
      -- («راجع فاتورته» — Abdulaziz's match: the case that most needs a credit / debit note)
      if p.invoice_vat is not null and p.invoice_vat_estimate is not null
         and (r.vat is distinct from p.invoice_vat_now or (r.vat is distinct from v_est) <> p.invoice_review) then
        update public.subcontractor_payments set invoice_vat_now = r.vat, invoice_review = (r.vat is distinct from v_est)
        where id = p.id;
      end if;
      if p.invoice_vat is null then
        -- sent without his invoice: Qoyod has it with no VAT (billSource), so ours says 0 too and nothing
        -- in our recount can change Qoyod (Munira, round 12); the chain still counts what it covers
        if p.vat <> 0 or p.taxable <> 0 then
          update public.subcontractor_payments set vat = 0, taxable = 0 where id = p.id;
        end if;
        v_taxable := v_taxable + r.taxable;
        v_vat := v_vat + r.vat;
        continue;
      end if;
      if private.sub_vat_rounding(p.vat, v_rate, r.taxable, r.vat) then
        v_taxable := v_taxable + r.taxable;
        v_vat := v_vat + r.vat;
      else
        v_taxable := v_taxable + p.taxable;
        v_vat := v_vat + p.vat;
      end if;
      continue;
    end if;
    if p.invoice_vat is not null then
      -- his invoice's VAT: kept; the estimate it was taken against is noted once. Flagged «راجع فاتورته»
      -- while the work's VAT differs from that estimate, or his invoice carries more than the voucher may
      -- (his registration date moved after it) — then only what it may carries counts.
      if p.invoice_vat_estimate is null then
        update public.subcontractor_payments set invoice_vat_estimate = r.vat, invoice_vat_now = r.vat,
          vat = v_eff, taxable = v_eff_taxable, invoice_review = p.invoice_vat > v_cap
        where id = p.id;
      elsif r.vat is distinct from p.invoice_vat_now or v_eff is distinct from p.vat or v_eff_taxable is distinct from p.taxable
            or (r.vat is distinct from v_est or p.invoice_vat > v_cap) <> p.invoice_review then
        update public.subcontractor_payments set invoice_vat_now = r.vat, vat = v_eff, taxable = v_eff_taxable,
          invoice_review = (r.vat is distinct from v_est or p.invoice_vat > v_cap)
        where id = p.id;
      end if;
      -- a rounding difference stays with his invoice; the next voucher goes on from the work's own VAT
      if private.sub_vat_rounding(v_eff, v_rate, r.taxable, r.vat) then
        v_taxable := v_taxable + r.taxable;
        v_vat := v_vat + r.vat;
      else
        v_taxable := v_taxable + v_eff_taxable;
        v_vat := v_vat + v_eff;
      end if;
      continue;
    end if;
    -- earned_vat is frozen at insert with earned_then (the line it stands next to — Munira, round 5)
    if r.taxable is distinct from p.taxable or r.vat is distinct from p.vat then
      update public.subcontractor_payments set taxable = r.taxable, vat = r.vat where id = p.id;
    end if;
    v_taxable := v_taxable + r.taxable;
    v_vat := v_vat + r.vat;
  end loop;
  perform set_config('app.sub_vat', 'off', true);
end;
$$;

-- a quarter's expected tax takes his notes off (copied from 20270318000001_input_vat_subs.sql)
create or replace function private.input_vat_parts(p_org uuid, p_period date, out purchases numeric, out subs numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select coalesce(sum(p.vat), 0) from public.purchases p
     where p.organization_id = p_org and p.status = 'recorded' and p.vat > 0 and p.supplier_vat is not null
       and date_trunc('quarter', private.purchase_tax_day(p))::date = p_period),
    (select coalesce(sum(v.vat), 0) from public.subcontractor_payments v
     where v.organization_id = p_org and private.sub_voucher_vat_quarter(v) = p_period)
    -- his credit notes dated in the quarter (piece 5ج-2)
    - (select coalesce(sum(n.vat), 0) from public.subcontractor_credit_notes n
       where n.organization_id = p_org and private.sub_credit_vat_quarter(n) = p_period)
$$;

-- closing waits for notes being written (copied from 20270318000001_input_vat_subs.sql)
create or replace function public.close_input_vat_period(p_org uuid, p_period date, p_recovered numeric, p_on date, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_parts record;
  v_id uuid;
begin
  if not private.has_permission(p_org, 'finance.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_period is null or p_period <> date_trunc('quarter', p_period)::date or (p_period + interval '3 months')::date > v_today then
    raise exception 'only a quarter that has ended can be closed' using errcode = '22023';
  end if;
  -- the expected tax covers every project, and closing changes every project's cost
  if not private.sees_every_project(p_org) then
    raise exception 'closing needs every project' using errcode = '42501';
  end if;
  if p_on is null or p_on > v_today or p_on < (p_period + interval '3 months')::date or p_recovered is null or p_recovered < 0 then
    raise exception 'invalid input' using errcode = '22023';
  end if;
  -- purchases being recorded and vouchers being written now finish first, so the expected tax includes
  -- everything the closing covers
  lock table public.purchases in share mode;
  lock table public.subcontractor_payments in share mode;
  lock table public.subcontractor_credit_notes in share mode;
  -- the registration day it counts by and saves stays the same meanwhile (Munira)
  perform 1 from public.organizations where id = p_org for share;
  if exists (select 1 from public.input_vat_periods where organization_id = p_org and period = p_period) then
    raise exception 'this quarter is closed already' using errcode = '22023';
  end if;
  select * into v_parts from private.input_vat_parts(p_org, p_period);
  if p_recovered > v_parts.purchases + v_parts.subs + 0.005 then
    raise exception 'recovered more than the quarter''s tax' using errcode = '22023';
  end if;
  begin
    -- closed at the moment after the locks (a voucher written while it waited stamps after it)
    insert into public.input_vat_periods (organization_id, period, expected, expected_purchases, expected_subs, recovered, recovered_on, note, closed_at, vat_since)
    values (p_org, p_period, v_parts.purchases + v_parts.subs, v_parts.purchases, v_parts.subs, p_recovered, p_on, nullif(btrim(coalesce(p_note, '')), ''), clock_timestamp(),
            (select (o.vat_since at time zone 'Asia/Riyadh')::date from public.organizations o where o.id = p_org))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'this quarter is closed already' using errcode = '22023';
  end;
  return v_id;
end;
$$;

-- audit (copied from 20270328000001_sub_receipts.sql)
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
    ('subcontractor_payment_acks', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_agreement_versions', array['purchases.view+costs.view']),
    ('subcontractor_agreements', array['purchases.view+costs.view']),
    ('subcontractor_work', array['purchases.view+costs.view']),
    ('subcontractor_dues', array['purchases.view+costs.view']),
    ('subcontractor_backcharges', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_receipts', array['purchases.view+costs.view', 'finance.view']),
    ('subcontractor_credit_notes', array['purchases.view+costs.view', 'finance.view']),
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

-- his page (copied from 20270328000001_sub_receipts.sql)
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
    -- the company's account, for money he owes us (Sara, 5ج-1): shown only when his balance is ours
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'phone', o.phone, 'logo_path', o.logo_path, 'brand', o.brand,
                              'bank_name', o.bank_name, 'bank_account_name', o.bank_account_name, 'bank_iban', o.bank_iban),
    'subcontractor', jsonb_build_object('number', s.number, 'name', s.name, 'vat_number', s.vat_number, 'vat_since', s.vat_since, 'vat_since_estimated', s.vat_since_estimated),
    'vat_rate', coalesce((select ps.vat_percent from public.pricing_settings ps where ps.organization_id = o.id), 15),
    'buyer', jsonb_build_object('name', o.name, 'legal_name', o.legal_name, 'vat_number', o.vat_number, 'cr_number', o.cr_number, 'address', o.address, 'city', o.city),
    'expires_at', l.expires_at,
    'payday', private.org_sub_payday(o.id),
    'agreements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'number', g.number, 'contract', c.number, 'client', cl.name, 'title', c.title, 'city', coalesce(c.site_city, cl.city), 'district', coalesce(c.site_district, cl.district),
        'scope', g.scope, 'basis', g.basis, 'rate', g.rate, 'quantity_m2', g.quantity_m2, 'schedule', g.schedule, 'status', g.status, 'created_at', g.created_at,
        'price_includes_vat', g.price_includes_vat, 'vat_review', g.vat_review,
        'sign', (select jsonb_build_object('status', v.status, 'version', v.version, 'sent_at', v.sent_at, 'signed_at', v.signed_at,
                                           'signed_name', v.signed_name, 'remarked', v.remark is not null)
                 from private.sub_agreement_shown(g.id) v where v.id is not null),
        'changed', private.sub_agreement_changed(g.id),
        -- his warranty only once he signed it, with the months he signed
        'warranty', (select jsonb_build_object('months', (sv.terms ->> 'warranty_months')::int,
                                               'handover_on', (private.handover_at(c.id) at time zone 'Asia/Riyadh')::date,
                                               'ends_on', private.warranty_end(c.id))
                     from public.subcontractor_agreement_versions sv
                     where sv.agreement_id = g.id and sv.status = 'signed' and coalesce((sv.terms ->> 'warranty_months')::int, 0) > 0
                       and c.status <> 'cancelled'
                     order by sv.version desc limit 1),
        'work', coalesce((select jsonb_agg(jsonb_build_object('work_date', w.work_date, 'quantity_m2', w.quantity_m2, 'percent', w.percent, 'amount', w.amount, 'net', coalesce(w.net, w.amount), 'vat', coalesce(w.vat, 0),
                                                        'recorded', (w.created_at at time zone 'Asia/Riyadh')::date) order by w.work_date, w.created_at)
                          from public.subcontractor_work w where w.agreement_id = g.id), '[]'::jsonb),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'proof', p.proof_path is not null, 'at', p.created_at,
                                                 'vat', p.vat, 'taxable', p.taxable, 'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date,
                                                 'estimated', p.vat > 0 and p.invoice_number is null) order by p.paid_on, p.created_at)
                              from public.subcontractor_payments p where p.agreement_id = g.id), '[]'::jsonb),
        -- money he gave back (piece 5ج-1): live and cancelled ones, never the reason nor who
        'refunds', coalesce((select jsonb_agg(jsonb_build_object('number', r.number, 'received_on', r.received_on, 'amount', r.amount, 'method', r.method,
                                                'about', r.about, 'at', r.created_at, 'status', r.status,
                                                'cancelled_on', (r.cancelled_at at time zone 'Asia/Riyadh')::date) order by r.received_on, r.created_at)
                             from public.subcontractor_receipts r where r.agreement_id = g.id), '[]'::jsonb),
        -- his credit notes (piece 5ج-2): live ones only, never the reason a note was removed
        'credit_notes', coalesce((select jsonb_agg(jsonb_build_object('note_number', n.note_number, 'note_date', n.note_date, 'net', n.net, 'vat', n.vat,
                                                     'invoice_number', n.invoice_number) order by n.note_date, n.recorded_at)
                                  from public.subcontractor_credit_notes n
                                  where n.agreement_id = g.id and n.removed_at is null), '[]'::jsonb),
        'credit_expected', (select jsonb_build_object('vat', e.v, 'net', private.sub_credit_expected_net(g.id, e.v)) || private.sub_credit_reason(g.id) || jsonb_build_object(
                                                      'invoice_number', (select p.invoice_number from public.subcontractor_payments p
                                                                         where p.agreement_id = g.id and p.invoice_number is not null and p.vat > 0
                                                                         order by p.vat - private.sub_payment_noted(p.id) desc, coalesce(p.invoice_date, p.paid_on) desc, p.created_at desc limit 1))
                            from (select private.sub_credit_expected(g.id) as v) e where e.v > 0.005),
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

-- 6) round 2 (Munira): what his live note stands on can't move under it --------------------------------

-- one check after anything that can lower the VAT his live notes stand on (Munira, 5ج-2 rounds 2–3)
create or replace function private.sub_credit_check(p_agreement uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text;
begin
  if private.sub_credit_excess(p_agreement) > 0.005 then
    select n.note_number into v_note from public.subcontractor_credit_notes n
    where n.agreement_id = p_agreement and n.removed_at is null order by n.note_date desc, n.recorded_at desc limit 1;
    raise exception 'credit note on it:%', v_note using errcode = '55000';
  end if;
end;
$$;
revoke all on function private.sub_credit_check(uuid) from public;

-- a) his invoice on the voucher the note lowers: number, VAT, date or removal wait for the note to be removed
create or replace function public.set_sub_invoice_number(p_payment uuid, p_number text, p_vat numeric default null, p_date date default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.subcontractor_payments;
  v text := private.sub_invoice_text(p_number);
  v_agreement uuid;
  v_vat numeric;
  v_rate numeric;
  v_date date;
  v_cn text;
begin
  -- the agreement first, then the voucher — the order every other path takes
  select x.agreement_id into v_agreement from public.subcontractor_payments x where x.id = p_payment;
  perform 1 from public.subcontractor_agreements where id = v_agreement for update;
  -- its Qoyod jobs too, so the worker can't claim it between the check and the update (Munira, round 12)
  perform 1 from public.qoyod_sync_jobs j where j.entity_id = p_payment for update;
  select * into p from public.subcontractor_payments where id = p_payment for update;
  if p.id is null or not private.has_permission(p.organization_id, 'finance.manage')
     or not private.can_access_contract(p.organization_id, private.agreement_contract(p.agreement_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- his live note names this invoice and lowers its VAT: the invoice stays as it is until the note is removed
  -- (Munira, 5ج-2 round 2 — removing / lowering / re-dating it left the note taking off VAT nothing carried)
  select n.note_number into v_cn from public.subcontractor_credit_notes n
  where n.payment_id = p.id and n.removed_at is null order by n.note_date desc, n.recorded_at desc limit 1;
  if v_cn is not null then
    raise exception 'credit note on it:%', v_cn using errcode = '55000';
  end if;
  -- empty = remove it (written on the wrong voucher — Sara, round 3), under the same condition
  if char_length(coalesce(v, '')) > 40 then
    raise exception 'invalid invoice number' using errcode = '22023';
  end if;
  -- a typo is corrected until the voucher may be in Qoyod (Sara); then it stays
  if p.invoice_number is not null and private.sub_payment_in_qoyod(p.id) then
    raise exception 'invoice already set' using errcode = '22023';
  end if;
  if v is null and p.invoice_number is null then
    raise exception 'invalid invoice number' using errcode = '22023';
  end if;
  -- his invoice's VAT (Saleh, «أ»): as typed, else what the voucher carries now; never more than its amount holds
  v_rate := private.sub_vat_rate(p.organization_id);
  v_vat := case when v is null then null else round(coalesce(p_vat, p.invoice_vat, p.vat), 2) end;
  if v_vat is not null and (v_vat < 0 or v_vat > private.sub_invoice_vat_max(p.agreement_id, p.paid_on, p.amount, null, coalesce(p.invoice_vat_now, p.vat))) then
    raise exception 'invalid invoice vat' using errcode = '22023';
  end if;
  -- sent to Qoyod without his invoice (past the wait, no VAT there): his invoice can't be added here —
  -- it needs a correction in Qoyod (Abdulaziz)
  if v is not null and p.invoice_number is null and private.sub_payment_in_qoyod(p.id) then
    raise exception 'vat change in qoyod' using errcode = '55000';
  end if;
  if v_vat is distinct from p.vat and v is not null and private.sub_payment_in_qoyod(p.id) then
    raise exception 'vat change in qoyod' using errcode = '55000';
  end if;
  -- his invoice's date: as typed, else the one kept, else the payment day; never after today
  v_date := case when v is null then null else coalesce(p_date, p.invoice_date, p.paid_on) end;
  if v_date > (now() at time zone 'Asia/Riyadh')::date
     or (coalesce(v_vat, 0) > 0 and v_date < private.sub_vat_since_of(p.agreement_id)) then
    raise exception 'invalid invoice date' using errcode = '22023';
  end if;
  perform set_config('app.sub_invoice', 'on', true);
  perform set_config('app.sub_vat', 'on', true);
  update public.subcontractor_payments
  set invoice_number = v, invoice_vat = v_vat, invoice_date = v_date, invoice_vat_estimate = null, invoice_vat_now = null, invoice_review = false
  where id = p.id;
  perform set_config('app.sub_invoice', 'off', true);
  perform set_config('app.sub_vat', 'off', true);
  -- its VAT and the vouchers after it follow
  perform private.sub_vat_recompute(p.agreement_id);
  -- another voucher's invoice lowered / removed: his notes on the agreement still need VAT behind them (Munira, round 3)
  perform private.sub_credit_check(p.agreement_id);
  return v;
end;
$$;
revoke all on function public.set_sub_invoice_number(uuid, text, numeric, date) from public, anon;
grant execute on function public.set_sub_invoice_number(uuid, text, numeric, date) to authenticated;

-- b) cancelling ANY voucher of the agreement that would leave his notes above the VAT still to take off
-- (after the 2b chain has worked the vouchers out again — runs after subcontractor_payments_zz_vat_recompute)
create or replace function private.sub_payment_delete_credit_after()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text;
begin
  if private.sub_credit_excess(old.agreement_id) > 0.005 then
    select n.note_number into v_note from public.subcontractor_credit_notes n
    where n.agreement_id = old.agreement_id and n.removed_at is null order by n.note_date desc, n.recorded_at desc limit 1;
    raise exception 'credit note on it:%', v_note using errcode = '55000';
  end if;
  return null;
end;
$$;
revoke all on function private.sub_payment_delete_credit_after() from public;
create trigger subcontractor_payments_zzz_credit after delete on public.subcontractor_payments
  for each row execute function private.sub_payment_delete_credit_after();

-- c) his registration day / VAT number corrected (the estimated day «whatever his vouchers»): his vouchers' VAT
-- is worked out again first (subcontractors_zz_voucher_vat), then his live notes must still have VAT behind them
create or replace function private.sub_vat_change_credit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g record;
begin
  for g in select distinct n.agreement_id from public.subcontractor_credit_notes n
           where n.subcontractor_id = new.id and n.removed_at is null loop
    perform private.sub_credit_check(g.agreement_id);
  end loop;
  return null;
end;
$$;
revoke all on function private.sub_vat_change_credit() from public;
create trigger subcontractors_zzz_credit after update of vat_number, vat_since on public.subcontractors
  for each row execute function private.sub_vat_change_credit();
