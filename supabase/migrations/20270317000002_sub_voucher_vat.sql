-- =============================================================================
-- A subcontractor's VAT, part 2b: each voucher's VAT (Abdulaziz's sheet rules 5–6, Saleh's
-- answers of 15 Dec 2026)
--
--   * subcontractor_payments.taxable / vat — set by the database, never by users. Cumulative
--     (Munira's review): all his live vouchers on the agreement, by date then entry, cover his work in
--     date order; a voucher's VAT = the VAT of what the vouchers up to it cover less what the vouchers
--     before it carry (≥ 0, never more than its own amount can hold). The part beyond the recorded work
--     (an advance) carries rate/(100+rate) only if he was registered on the voucher's day (Saleh).
--     taxable = the part that carries VAT (Qoyod's taxed line). Worked out again after every change of
--     his vouchers, his work, his registration or the agreement's basis; one that may be in Qoyod keeps
--     its figures (a change that would move them is refused: 'vat change in qoyod' — a reversing entry).
--   * His own tax invoice decides (Saleh, option «أ», 15 Dec 2026): a voucher with his invoice number
--     carries invoice_vat = the VAT printed on his invoice (filled with the database's estimate, corrected
--     by finance — public.set_sub_invoice_number(payment, number, vat, date)), with his invoice's own date,, and from then on its vat /
--     taxable follow that figure, never a recount. If his work changes so that the recount differs from
--     the estimate the invoice was entered on, invoice_review = true («راجع فاتورته») until finance saves
--     the invoice again. A voucher without his invoice keeps the estimate and is never counted as
--     recoverable VAT (piece 2c).
--   * Every agreement's vouchers are capped by its value: the recorded work as recorded + what
--     is left at today's VAT (rule 5; before, only stages agreements were capped). More than he
--     earned stays a warning on screen; a closed stages agreement takes no more than he earned.
-- Non-destructive: new columns; existing vouchers get their VAT by the same rule.
-- =============================================================================

alter table public.subcontractor_payments add column taxable numeric(14, 2) not null default 0 check (taxable >= 0);
alter table public.subcontractor_payments add column vat numeric(14, 2) not null default 0 check (vat >= 0);
alter table public.subcontractor_payments add column invoice_number text check (invoice_number is null or char_length(btrim(invoice_number)) between 1 and 40);
-- the work done up to the voucher's day carries his VAT («(شامل الضريبة)» on its account box): kept with the
-- voucher so finance reads it without the work lines' costs.view (Munira, round 4)
alter table public.subcontractor_payments add column earned_vat boolean not null default false;
-- His tax invoice's VAT (Saleh, 15 Dec 2026, option «أ»: input VAT follows his invoice — ZATCA accepts no
-- recovery without it): with his invoice number the voucher carries the VAT printed on it — filled with the
-- estimate, corrected by the accountant — and keeps it whatever changes after; a later change of the work
-- that moves the estimate only flags it «راجع فاتورته». Without his invoice the voucher shows the estimate
-- and isn't recovered (2c). Written only through the insert and public.set_sub_invoice_number.
alter table public.subcontractor_payments add column invoice_vat numeric(14, 2) check (invoice_vat >= 0);
-- the estimate when his invoice's VAT was taken (filled by the recompute), and the flag it raises
alter table public.subcontractor_payments add column invoice_vat_estimate numeric(14, 2);
alter table public.subcontractor_payments add column invoice_review boolean not null default false;
-- what the recount gives now, so the review shows «his invoice X · its work now Y» (Sara)
alter table public.subcontractor_payments add column invoice_vat_now numeric(14, 2);
alter table public.subcontractor_payments add constraint subcontractor_payments_invoice_vat_number
  check (invoice_vat is null or invoice_number is not null);
comment on column public.subcontractor_payments.taxable is 'set by the database: the part of the voucher that carries his VAT';
comment on column public.subcontractor_payments.vat is 'set by the database: his VAT in this voucher (cumulative; kept once it may be in Qoyod)';
comment on column public.subcontractor_payments.invoice_number is 'his tax invoice number (optional)';
-- his invoice's own date (Saleh, Dec 2026, Abdulaziz): the Qoyod bill is dated by it; with his number only
alter table public.subcontractor_payments add column invoice_date date;
alter table public.subcontractor_payments add constraint subcontractor_payments_invoice_date_number
  check (invoice_date is null or invoice_number is not null);
comment on column public.subcontractor_payments.invoice_date is 'his tax invoice''s date (with its number; else none)';

-- the voided copy keeps them too (a cancelled voucher's print)
alter table public.subcontractor_payments_void add column if not exists taxable numeric(14, 2) not null default 0;
alter table public.subcontractor_payments_void add column if not exists vat numeric(14, 2) not null default 0;
alter table public.subcontractor_payments_void add column if not exists invoice_number text;
alter table public.subcontractor_payments_void add column if not exists invoice_date date;

-- ---------------------------------------------------------------------------
-- What his first p_paid riyals on an agreement carry (one rule, Munira's review): his work dated up to
-- p_day in date order, each line's own VAT on the part covered; beyond the recorded work (an advance)
-- rate/(100+rate) only if he was registered on p_day (an advance before his registration stays VAT-free).
-- ---------------------------------------------------------------------------
create or replace function private.sub_vat_covered(p_agreement uuid, p_paid numeric, p_day date,
                                                  out taxable numeric, out vat numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  w record;
  v_cum numeric := 0;
  v_part numeric;
  v_advance numeric;
  v_number text;
  v_since date;
  v_rate numeric;
begin
  taxable := 0;
  vat := 0;
  select * into g from public.subcontractor_agreements where id = p_agreement;
  for w in
    select x.amount, x.vat from public.subcontractor_work x
    where x.agreement_id = p_agreement and x.work_date <= p_day
    order by x.work_date, x.created_at, x.id
  loop
    v_part := greatest(0, least(v_cum + w.amount, p_paid) - v_cum);
    if v_part > 0 and w.vat > 0 and w.amount > 0 then
      taxable := taxable + v_part;
      vat := vat + w.vat * v_part / w.amount;
    end if;
    v_cum := v_cum + w.amount;
  end loop;
  v_advance := greatest(0, p_paid - v_cum);
  if v_advance > 0 then
    select x.vat_number, x.vat_since into v_number, v_since from public.subcontractors x where x.id = g.subcontractor_id;
    v_rate := private.sub_vat_rate(g.organization_id);
    if v_number is not null and v_since is not null and v_since <= p_day and v_rate > 0 then
      taxable := taxable + v_advance;
      vat := vat + v_advance * v_rate / (100 + v_rate);
    end if;
  end if;
  taxable := round(taxable, 2);
  vat := round(vat, 2);
end;
$$;
revoke all on function private.sub_vat_covered(uuid, numeric, date) from public;

create or replace function private.sub_vat_rate(p_org uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select ps.vat_percent from public.pricing_settings ps where ps.organization_id = p_org), 15);
$$;
revoke all on function private.sub_vat_rate(uuid) from public;

-- A voucher that may already be in Qoyod keeps its VAT (the same rule as its cancellation)
create or replace function private.sub_payment_in_qoyod(p_payment uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.qoyod_sync_jobs j
                 where j.entity_id = p_payment
                   and not ((j.status = 'queued' and j.first_claimed_at is null)
                            or (j.status = 'failed' and coalesce(j.last_error, '') like 'missing:%')));
$$;
revoke all on function private.sub_payment_in_qoyod(uuid) from public;

-- One voucher's share: what all live vouchers up to it cover, less what the vouchers before it carry;
-- never below 0, never more VAT than its own amount can hold. Rounded once on the running total, so
-- the vouchers' VAT always adds up to the work's (no stray halala).
create or replace function private.sub_payment_share(p_agreement uuid, p_paid numeric, p_day date, p_amount numeric,
                                                    p_before_taxable numeric, p_before_vat numeric,
                                                    out taxable numeric, out vat numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c record;
  v_rate numeric;
begin
  select * into c from private.sub_vat_covered(p_agreement, p_paid, p_day);
  v_rate := private.sub_vat_rate((select g.organization_id from public.subcontractor_agreements g where g.id = p_agreement));
  vat := least(greatest(c.vat - p_before_vat, 0), round(p_amount * v_rate / (100 + v_rate), 2));
  taxable := case when vat > 0 then least(greatest(c.taxable - p_before_taxable, round(vat * (100 + v_rate) / v_rate, 2)), p_amount) else 0 end;
end;
$$;
revoke all on function private.sub_payment_share(uuid, numeric, date, numeric, numeric, numeric) from public;

-- The most VAT his invoice may carry on a voucher (Munira, round 11): none unless he has a VAT number and
-- was registered on the voucher's day (Saleh, 2a: before his registration nothing carries VAT); else what
-- its amount holds at the company's rate.
create or replace function private.sub_invoice_vat_cap(p_agreement uuid, p_day date, p_amount numeric)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when s.vat_number is not null and s.vat_since is not null and s.vat_since <= p_day and private.sub_vat_rate(g.organization_id) > 0
              then round(p_amount * private.sub_vat_rate(g.organization_id) / (100 + private.sub_vat_rate(g.organization_id)), 2)
              else 0 end
  from public.subcontractor_agreements g join public.subcontractors s on s.id = g.subcontractor_id
  where g.id = p_agreement
$$;
revoke all on function private.sub_invoice_vat_cap(uuid, date, numeric) from public;

-- Works his vouchers on one agreement out again by date (then entry order — the statement's order:
-- the oldest is paid first; Munira, round 2). Kept as they stand: only a voucher that may be in Qoyod.
-- His invoice number freezes nothing (Munira, round 3: the figure kept was ours, not his invoice's, and
-- freezing it lost VAT next to vouchers dated back).
-- A voucher with his invoice's VAT keeps it (as a voucher in Qoyod keeps its figures); when the estimate
-- it was taken against moves, it is flagged «راجع فاتورته» (Saleh, option «أ»).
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
begin
  -- serialised with payments on the agreement, and with the Qoyod worker claiming their jobs
  perform 1 from public.subcontractor_agreements where id = p_agreement for update;
  perform 1 from public.qoyod_sync_jobs j
  where j.entity_id in (select x.id from public.subcontractor_payments x where x.agreement_id = p_agreement) for update;
  v_rate := private.sub_vat_rate((select g.organization_id from public.subcontractor_agreements g where g.id = p_agreement));
  perform set_config('app.sub_vat', 'on', true);
  for p in select x.id, x.amount, x.paid_on, x.taxable, x.vat, x.invoice_number, x.invoice_vat, x.invoice_vat_estimate,
                  x.invoice_review, x.invoice_vat_now from public.subcontractor_payments x
           where x.agreement_id = p_agreement order by x.paid_on, x.created_at, x.id
  loop
    v_paid := v_paid + p.amount;
    v_qoyod := not p_all and private.sub_payment_in_qoyod(p.id);
    select * into r from private.sub_payment_share(p_agreement, v_paid, p.paid_on, p.amount, v_taxable, v_vat);
    -- a voucher with his invoice: its VAT = his invoice's, never above what it may carry that day
    if p.invoice_vat is not null then
      v_cap := private.sub_invoice_vat_cap(p_agreement, p.paid_on, p.amount);
      v_eff := least(p.invoice_vat, v_cap);
      v_eff_taxable := case when v_eff > 0 and v_rate > 0 then least(p.amount, round(v_eff * (100 + v_rate) / v_rate, 2)) else 0 end;
    end if;
    if v_qoyod then
      -- in Qoyod a voucher with his invoice is judged by its invoice, not by our recount (Munira, round 11)
      if p_strict and p.invoice_vat is not null and (v_eff is distinct from p.vat or v_eff_taxable is distinct from p.taxable) then
        raise exception 'vat change in qoyod' using errcode = '55000';
      end if;
      -- in Qoyod its VAT stays as on his invoice, but a change of its work still asks for his note
      -- («راجع فاتورته» — Abdulaziz's match: the case that most needs a credit / debit note)
      if p.invoice_vat is not null and p.invoice_vat_estimate is not null
         and (r.vat is distinct from p.invoice_vat_now or (r.vat is distinct from p.invoice_vat_estimate) <> p.invoice_review) then
        update public.subcontractor_payments set invoice_vat_now = r.vat, invoice_review = (r.vat is distinct from p.invoice_vat_estimate)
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
      v_taxable := v_taxable + p.taxable;
      v_vat := v_vat + p.vat;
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
            or (r.vat is distinct from p.invoice_vat_estimate or p.invoice_vat > v_cap) <> p.invoice_review then
        update public.subcontractor_payments set invoice_vat_now = r.vat, vat = v_eff, taxable = v_eff_taxable,
          invoice_review = (r.vat is distinct from p.invoice_vat_estimate or p.invoice_vat > v_cap)
        where id = p.id;
      end if;
      v_taxable := v_taxable + v_eff_taxable;
      v_vat := v_vat + v_eff;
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
revoke all on function private.sub_vat_recompute(uuid, boolean, boolean, uuid) from public;

-- After the snapshot (paid_before) — triggers fire in name order. On insert: a new voucher comes last in
-- entry order, so its share follows the vouchers already there as they stand.
create or replace function private.sub_payment_zvat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  v_paid numeric;
  v_taxable numeric;
  v_vat numeric;
begin
  if tg_op = 'UPDATE' then
    -- his VAT: only the recompute; his invoice number: only set_sub_invoice_number (once)
    if coalesce(current_setting('app.sub_vat', true), '') <> 'on' then
      new.taxable := old.taxable;
      new.vat := old.vat;
      new.earned_vat := old.earned_vat;
      new.invoice_vat_estimate := old.invoice_vat_estimate;
      new.invoice_review := old.invoice_review;
      new.invoice_vat_now := old.invoice_vat_now;
    end if;
    if coalesce(current_setting('app.sub_invoice', true), '') <> 'on' then
      new.invoice_number := old.invoice_number;
      new.invoice_vat := old.invoice_vat;
      new.invoice_date := old.invoice_date;
    end if;
    return new;
  end if;
  new.invoice_number := private.sub_invoice_text(new.invoice_number);
  new.invoice_vat_estimate := null;
  new.invoice_vat_now := null;
  new.invoice_review := false;
  -- his invoice's date: with his number only, the payment day when not typed, never after today
  if new.invoice_number is null then
    new.invoice_date := null;
  else
    new.invoice_date := coalesce(new.invoice_date, new.paid_on);
    if new.invoice_date > (now() at time zone 'Asia/Riyadh')::date then
      raise exception 'invalid invoice date' using errcode = '22023';
    end if;
  end if;
  if new.invoice_number is null then
    new.invoice_vat := null;
  elsif new.invoice_vat is not null
        and new.invoice_vat > private.sub_invoice_vat_cap(new.agreement_id, new.paid_on, new.amount) then
    raise exception 'invalid invoice vat' using errcode = '22023';
  end if;
  select coalesce(sum(x.amount), 0), coalesce(sum(x.taxable), 0), coalesce(sum(x.vat), 0) into v_paid, v_taxable, v_vat
  from public.subcontractor_payments x where x.agreement_id = new.agreement_id;
  select * into s from private.sub_payment_share(new.agreement_id, v_paid + new.amount, new.paid_on, new.amount, v_taxable, v_vat);
  new.taxable := s.taxable;
  new.vat := s.vat;
  -- his invoice number without its VAT typed: the estimate, as the dialog filled it
  if new.invoice_number is not null and new.invoice_vat is null then
    new.invoice_vat := s.vat;
  end if;
  -- an invoice carrying VAT is never dated before his registration (bug-hunter)
  if coalesce(new.invoice_vat, 0) > 0 and new.invoice_date < private.sub_vat_since_of(new.agreement_id) then
    raise exception 'invalid invoice date' using errcode = '22023';
  end if;
  new.earned_vat := exists (select 1 from public.subcontractor_work w where w.agreement_id = new.agreement_id and w.work_date <= new.paid_on and w.vat > 0);
  return new;
end;
$$;

-- his registration day (null = not registered) for an agreement: an invoice carrying VAT can't be dated before it
create or replace function private.sub_vat_since_of(p_agreement uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select s.vat_since from public.subcontractor_agreements a join public.subcontractors s on s.id = a.subcontractor_id
  where a.id = p_agreement and s.vat_number is not null;
$$;
revoke all on function private.sub_vat_since_of(uuid) from public;

-- his invoice number as written: trimmed, Arabic / Persian digits in Latin, empty = none
create or replace function private.sub_invoice_text(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(btrim(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')), '');
$$;
revoke all on function private.sub_invoice_text(text) from public;

create trigger subcontractor_payments_zvat before insert or update of taxable, vat, earned_vat, invoice_number, invoice_vat, invoice_date, invoice_vat_estimate, invoice_review, invoice_vat_now on public.subcontractor_payments
  for each row execute function private.sub_payment_zvat();

-- existing vouchers, by the same rule (entry order; nothing kept: none carried VAT figures yet)
do $$
declare
  a uuid;
begin
  for a in select distinct agreement_id from public.subcontractor_payments loop
    perform private.sub_vat_recompute(a, true);
  end loop;
  -- «(شامل الضريبة)»: the work to its day, as its earned_then was taken
  perform set_config('app.sub_vat', 'on', true);
  update public.subcontractor_payments p set earned_vat = true
  where exists (select 1 from public.subcontractor_work w where w.agreement_id = p.agreement_id and w.work_date <= p.paid_on and w.vat > 0);
  perform set_config('app.sub_vat', 'off', true);
end $$;

-- A voucher dated before others changes their share: worked out again after every insert (by date)
create or replace function private.sub_vat_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.sub_vat_recompute(new.agreement_id, false, false, new.id);
  return null;
end;
$$;
create trigger subcontractor_payments_zz_vat_insert after insert on public.subcontractor_payments
  for each row execute function private.sub_vat_after_insert();

-- Work recorded, corrected or deleted after a voucher (a supervisor often records the m² after paying):
-- worked out again, so the order they were entered in never changes the VAT (Munira, round 3)
create or replace function private.sub_vat_after_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a uuid;
begin
  -- the agreement(s) first — the order every other path takes
  perform 1 from public.subcontractor_agreements g
  where g.id in (case when tg_op <> 'INSERT' then old.agreement_id end, case when tg_op <> 'DELETE' then new.agreement_id end)
  order by g.id for update;
  -- a line moved to another agreement: both agreements' vouchers are worked out again (Munira, round 4),
  -- in id order so two moves at once never lock them the other way round
  for a in
    select distinct x.id from unnest(array[
      case when tg_op <> 'INSERT' then old.agreement_id end,
      case when tg_op <> 'DELETE' then new.agreement_id end
    ]) as x(id)
    where x.id is not null
    order by x.id
  loop
    if exists (select 1 from public.subcontractor_payments p where p.agreement_id = a) then
      perform private.sub_vat_recompute(a);
    end if;
  end loop;
  return null;
end;
$$;
create trigger subcontractor_work_zz_voucher_vat after insert or update or delete on public.subcontractor_work
  for each row execute function private.sub_vat_after_work();

-- Worked out again when a voucher goes (its cancellation), when his registration changes, and when the
-- agreement's basis changes (his work is split again first — those triggers fire before these)
create or replace function private.sub_vat_after_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.sub_vat_recompute(old.agreement_id);
  return null;
end;
$$;
create trigger subcontractor_payments_zz_vat_recompute after delete on public.subcontractor_payments
  for each row execute function private.sub_vat_after_cancel();

create or replace function private.sub_vat_after_registration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a uuid;
begin
  if new.vat_number is not distinct from old.vat_number and new.vat_since is not distinct from old.vat_since then
    return null;
  end if;
  for a in select g.id from public.subcontractor_agreements g where g.subcontractor_id = new.id loop
    perform private.sub_vat_recompute(a, false, true);
  end loop;
  return null;
end;
$$;
create trigger subcontractors_zz_voucher_vat after update of vat_number, vat_since on public.subcontractors
  for each row execute function private.sub_vat_after_registration();

create or replace function private.sub_vat_after_basis()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.price_includes_vat is distinct from old.price_includes_vat then
    perform private.sub_vat_recompute(new.id, false, true);
  end if;
  return null;
end;
$$;
create trigger subcontractor_agreements_zz_voucher_vat after update of price_includes_vat on public.subcontractor_agreements
  for each row execute function private.sub_vat_after_basis();

-- His tax invoice number after the voucher (Sara / Munira): his invoice usually comes after the transfer.
-- Finance (finance.manage, the project in reach) writes or corrects it until the voucher may be in Qoyod;
-- audited with the voucher.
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
  if v_vat is not null and (v_vat < 0 or v_vat > private.sub_invoice_vat_cap(p.agreement_id, p.paid_on, p.amount)) then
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
  return v;
end;
$$;
revoke all on function public.set_sub_invoice_number(uuid, text, numeric, date) from public, anon;
grant execute on function public.set_sub_invoice_number(uuid, text, numeric, date) to authenticated;

-- the cancellation keeps them on the voided copy
do $$
declare
  v_def text;
begin
  select pg_get_functiondef('public.cancel_sub_payment(uuid, text)'::regprocedure) into v_def;
  if position('insert into public.subcontractor_payments_void' in v_def) = 0 then
    raise exception 'cancel_sub_payment changed: check the voided copy';
  end if;
end $$;
create or replace function private.sub_void_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select p.taxable, p.vat, p.invoice_number, p.invoice_date into new.taxable, new.vat, new.invoice_number, new.invoice_date
  from public.subcontractor_payments p where p.id = new.id;
  return new;
end;
$$;
create trigger subcontractor_payments_void_vat before insert on public.subcontractor_payments_void
  for each row execute function private.sub_void_vat();

-- ---------------------------------------------------------------------------
-- The agreement's value with his VAT: recorded work as recorded + what is left at today's VAT
-- ---------------------------------------------------------------------------
create or replace function private.agreement_value_vat(p_agreement uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_recorded numeric;
  v_done numeric;
  v_left numeric;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  -- an items order's stage agreement: its amounts already include his VAT
  if g.schedule = 'stages' then
    return private.agreement_value(g);
  end if;
  select coalesce(sum(w.amount), 0), coalesce(sum(case when g.basis = 'per_m2' then w.quantity_m2 else w.percent end), 0)
    into v_recorded, v_done
  from public.subcontractor_work w where w.agreement_id = g.id;
  v_left := case when g.basis = 'per_m2' then greatest(0, coalesce(g.quantity_m2, 0) - v_done) * g.rate
                 else g.rate * greatest(0, 100 - v_done) / 100 end;
  return v_recorded + (select s.amount from private.sub_work_split(g.id, (now() at time zone 'Asia/Riyadh')::date, round(v_left, 2)) s);
end;
$$;
revoke all on function private.agreement_value_vat(uuid) from public;

create or replace function private.cap_sub_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_others numeric;
  v_cap numeric;
begin
  select * into g from public.subcontractor_agreements where id = new.agreement_id for update;
  select coalesce(sum(p.amount), 0) into v_others from public.subcontractor_payments p where p.agreement_id = g.id and p.id <> new.id;
  -- open: up to the agreement's value with his VAT (more than is due is a warning on screen);
  -- a closed stages agreement (a cancelled order): up to what he earned
  v_cap := case when g.status = 'closed' and g.schedule = 'stages'
                then (select coalesce(sum(w.amount), 0) from public.subcontractor_work w where w.agreement_id = g.id)
                else private.agreement_value_vat(g.id) end;
  if v_others + new.amount > v_cap + 0.005 then
    if g.status = 'closed' and g.schedule = 'stages' then
      raise exception 'more than he earned on a closed agreement' using errcode = '22023';
    end if;
    raise exception 'more than the agreement' using errcode = '22023';
  end if;
  return new;
end;
$$;

-- His copy of the voucher prints the same VAT split and his tax invoice number (piece 2b).
create or replace function public.subcontractor_portal_voucher(p_number text, p_token text, p_voucher text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  p public.subcontractor_payments;
  v public.subcontractor_payments_void;
  g public.subcontractor_agreements;
  o public.organizations;
  a_id uuid;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null or p_voucher is null or char_length(p_voucher) > 30 then
    return null;
  end if;
  select x.* into p from public.subcontractor_payments x join public.subcontractor_agreements a on a.id = x.agreement_id
  where x.number = p_voucher and x.organization_id = l.organization_id and a.subcontractor_id = l.subcontractor_id;
  if p.id is null then
    select x.* into v from public.subcontractor_payments_void x join public.subcontractor_agreements a on a.id = x.agreement_id
    where x.number = p_voucher and x.organization_id = l.organization_id and a.subcontractor_id = l.subcontractor_id;
    if v.id is null then
      return null;
    end if;
  end if;
  a_id := coalesce(p.agreement_id, v.agreement_id);
  select * into g from public.subcontractor_agreements where id = a_id;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'cr_number', o.cr_number, 'vat_number', o.vat_number, 'phone', o.phone,
                              'city', o.city, 'address', o.address, 'signatory_name', o.signatory_name, 'signatory_title', o.signatory_title, 'logo_path', o.logo_path, 'brand', o.brand),
    'voucher', case when p.id is not null then
        jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'reference', p.reference, 'note', p.note,
                           'earned_then', p.earned_then, 'paid_before', p.paid_before, 'cancelled', null,
                           'vat', p.vat, 'taxable', p.taxable, 'rate', private.sub_vat_rate(o.id), 'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date,
                           'earned_vat', p.earned_vat)
      else
        jsonb_build_object('number', v.number, 'paid_on', v.paid_on, 'amount', v.amount, 'method', v.method, 'reference', v.reference, 'note', v.note,
                           'earned_then', null, 'paid_before', null, 'vat', v.vat, 'taxable', v.taxable, 'invoice_number', v.invoice_number, 'invoice_date', v.invoice_date,
                           'cancelled', jsonb_build_object('on', (v.cancelled_at at time zone 'Asia/Riyadh')::date))
      end,
    'subcontractor', (select jsonb_build_object('number', s.number, 'name', s.name, 'iban', s.iban, 'vat_number', s.vat_number) from public.subcontractors s where s.id = g.subcontractor_id),
    'agreement', (select jsonb_build_object('contract', c.number, 'client', cl.name, 'title', c.title, 'scope', g.scope, 'schedule', g.schedule)
                  from public.contracts c join public.clients cl on cl.id = c.client_id where c.id = g.contract_id));
end;
$$;
revoke all on function public.subcontractor_portal_voucher(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_voucher(text, text, text) to service_role;

-- =============================================================================
-- Qoyod waits for his invoice (Abdulaziz on Munira's round 11): input VAT is deducted only on a tax
-- invoice addressed to us, so a voucher's bill (and its payment) isn't sent while it has no invoice
-- number — until the end of the month after the voucher's (he must issue it by the 15th of the next
-- month; two weeks to enter it — the period waits for Saleh's word). Past that it goes with no VAT
-- (all of it an expense). Never claimed = never «in Qoyod», so his invoice can still be entered.
-- =============================================================================
create or replace function private.sub_invoice_deadline(p_paid_on date)
returns date
language sql
immutable
set search_path = ''
as $$
  select (date_trunc('month', p_paid_on) + interval '2 months' - interval '1 day')::date
$$;
revoke all on function private.sub_invoice_deadline(date) from public;

create or replace function public.qoyod_claim_jobs(p_limit integer)
returns setof public.qoyod_sync_jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.qoyod_sync_jobs set status = 'queued'
  where status = 'running' and updated_at < now() - interval '10 minutes';
  return query
  with claimed as (
  update public.qoyod_sync_jobs j set status = 'running', attempts = j.attempts + 1
  where j.id in (
    select q.id from public.qoyod_sync_jobs q
    join public.qoyod_settings s on s.organization_id = q.organization_id and s.enabled
    where q.status = 'queued' and q.next_attempt_at <= now()
      and (s.invoice_status = 'Approved' or q.kind not in ('invoice_payment', 'bill_payment', 'payroll', 'transfer', 'credit_allocation'))
      and not (q.entity_type = 'subcontractor_payment' and q.kind in ('bill', 'bill_payment') and exists (
        select 1 from public.subcontractor_payments sp
        where sp.id = q.entity_id and sp.invoice_number is null
          -- only a voucher that may carry his VAT waits (no VAT number / before his registration: at once — Munira, round 12)
          and private.sub_invoice_vat_cap(sp.agreement_id, sp.paid_on, sp.amount) > 0
          and private.sub_invoice_deadline(sp.paid_on) >= (now() at time zone 'Asia/Riyadh')::date))
    order by case q.kind when 'customer' then 0 when 'vendor' then 0 when 'invoice' then 1 when 'bill' then 1 when 'credit_note' then 2 else 3 end, q.created_at
    limit least(greatest(p_limit, 1), 50)
    for update of q skip locked)
  returning j.*)
  select * from claimed c
  order by case c.kind when 'customer' then 0 when 'vendor' then 0 when 'invoice' then 1 when 'bill' then 1 when 'credit_note' then 2 else 3 end, c.created_at;
  -- a voucher's bill sent without his invoice goes with no VAT: ours says the same from that moment
  perform set_config('app.sub_vat', 'on', true);
  update public.subcontractor_payments sp set vat = 0, taxable = 0
  where sp.invoice_number is null and (sp.vat <> 0 or sp.taxable <> 0)
    and exists (select 1 from public.qoyod_sync_jobs j
                where j.entity_id = sp.id and j.entity_type = 'subcontractor_payment' and j.kind = 'bill' and j.first_claimed_at is not null);
  perform set_config('app.sub_vat', 'off', true);
end;
$$;
revoke all on function public.qoyod_claim_jobs(integer) from public, anon, authenticated;
grant execute on function public.qoyod_claim_jobs(integer) to service_role;
