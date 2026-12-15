-- =============================================================================
-- A subcontractor's VAT, part 2b: each voucher's VAT (Abdulaziz's sheet rules 5–6, Saleh's
-- answers of 15 Dec 2026)
--
--   * subcontractor_payments.taxable / vat — set by the database, never by users. Cumulative
--     (Munira's review): all his live vouchers on the agreement, in the order they were entered, cover
--     his work in date order; a voucher's VAT = the VAT of what the vouchers up to it cover less what
--     the vouchers before it carry (≥ 0, never more than its own amount can hold). The part beyond the
--     recorded work (an advance) carries rate/(100+rate) only if he was registered on the voucher's day
--     (an advance before his registration stays VAT-free — Saleh). Vouchers not yet in Qoyod are worked
--     out again when one is cancelled, his registration changes or the agreement's basis changes; one
--     that may be in Qoyod keeps its figures. taxable = the part that carries VAT (Qoyod's taxed line).
--   * subcontractor_payments.invoice_number — his tax invoice's number (optional, Saleh), written on
--     the voucher or later, once, by public.set_sub_invoice_number (finance.manage).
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
-- Paid ahead without VAT (Abdulaziz on Munira's round 4; Munira, rounds 6–7): his work that was already
-- paid for and then really reduced (a measurement sheet, an order cancelled, a line recorded twice) leaves
-- the part paid for it as paid ahead to us — VAT-free when that work was before his registration, never a
-- new advance with VAT. Kept as records, each tied to the voucher that paid for it (gone when that voucher
-- is cancelled) and to the reduced work's date (counted only while that date is before his registration, so
-- a corrected registration date settles it by the facts). Made only by a real reduction: a measurement sheet
-- (app.measure_sub), or work recorded before the voucher — a line added after the vouchers and deleted was a
-- mistake and makes none. Work added later uses them first. Never above what is paid beyond the work now.
-- Internal: no user reads or writes them.
create table private.sub_vat_kept (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.subcontractor_agreements(id) on delete cascade,
  payment_id uuid not null references public.subcontractor_payments(id) on delete cascade,
  work_date date not null,
  amount numeric(14, 2) not null check (amount > 0),
  created_at timestamptz not null default clock_timestamp(),
  -- the reduction it came from (Munira, round 8): cancelling the voucher that holds it gives it again to the
  -- vouchers there at that moment, as if the cancelled one had never been
  event_id uuid not null,
  line_id uuid not null,
  line_created timestamptz not null,
  line_old numeric(14, 2) not null,
  line_cut numeric(14, 2) not null,
  is_real boolean not null
);
create index sub_vat_kept_agreement on private.sub_vat_kept (agreement_id);
create index sub_vat_kept_payment on private.sub_vat_kept (payment_id);
revoke all on private.sub_vat_kept from public;

-- what is paid beyond his work on the agreement now (all live vouchers, all work)
create or replace function private.sub_paid_ahead(p_agreement uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, coalesce((select sum(x.amount) from public.subcontractor_payments x where x.agreement_id = p_agreement), 0)
                   - coalesce((select sum(w.amount) from public.subcontractor_work w where w.agreement_id = p_agreement), 0));
$$;
revoke all on function private.sub_paid_ahead(uuid) from public;

-- what counts now: records whose work is still before his registration, never above what is paid ahead
create or replace function private.sub_vat_kept_now(p_agreement uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select least(coalesce((
    select sum(k.amount) from private.sub_vat_kept k
    join public.subcontractor_agreements g on g.id = k.agreement_id
    join public.subcontractors s on s.id = g.subcontractor_id
    where k.agreement_id = p_agreement and s.vat_number is not null and s.vat_since is not null and k.work_date < s.vat_since), 0),
    private.sub_paid_ahead(p_agreement));
$$;
revoke all on function private.sub_vat_kept_now(uuid) from public;

-- A line reduced by p_cut (its old amount p_old): the vouchers that paid for the part cut — in the
-- statement's order, each covering his work dated up to its day — get a record for what they paid of it.
-- p_real (a measurement sheet): every such voucher; else only vouchers recorded after the line was.
create or replace function private.sub_vat_keep(p_agreement uuid, p_line uuid, p_date date, p_created timestamptz,
                                              p_old numeric, p_cut numeric, p_real boolean,
                                              p_event uuid default null, p_made timestamptz default null, p_skip uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p record;
  v_paid numeric := 0;
  v_start numeric;
  v_from numeric;
  v_to numeric;
  v_part numeric;
  v_event uuid := coalesce(p_event, gen_random_uuid());
  v_made timestamptz := coalesce(p_made, clock_timestamp());
begin
  if coalesce(p_cut, 0) <= 0 then
    return;
  end if;
  -- the vouchers there when the reduction was made (less the one being cancelled), in the statement's order
  for p in select x.id, x.amount, x.paid_on, x.created_at from public.subcontractor_payments x
           where x.agreement_id = p_agreement and x.created_at <= v_made and x.id is distinct from p_skip
           order by x.paid_on, x.created_at, x.id
  loop
    if p.paid_on >= p_date and (p_real or p.created_at > p_created) then
      -- where the line stood among his work dated up to this voucher's day (the line at its old amount)
      v_start := coalesce((select sum(w.amount) from public.subcontractor_work w
                           where w.agreement_id = p_agreement and w.work_date <= p.paid_on and w.id <> p_line
                             and (w.work_date, w.created_at, w.id) < (p_date, p_created, p_line)), 0);
      v_from := greatest(v_paid, v_start + p_old - p_cut);
      v_to := least(v_paid + p.amount, v_start + p_old);
      v_part := round(greatest(0, v_to - v_from), 2);
      if v_part > 0 then
        insert into private.sub_vat_kept (agreement_id, payment_id, work_date, amount, created_at, event_id, line_id, line_created, line_old, line_cut, is_real)
        values (p_agreement, p.id, p_date, v_part, v_made, v_event, p_line, p_created, p_old, p_cut, p_real);
      end if;
    end if;
    v_paid := v_paid + p.amount;
  end loop;
end;
$$;
revoke all on function private.sub_vat_keep(uuid, uuid, date, timestamptz, numeric, numeric, boolean, uuid, timestamptz, uuid) from public;

-- A voucher holding what is kept is cancelled: each reduction it held is given again to the vouchers there
-- when it was made, without it — never more than was left of it (work added since may have used part)
create or replace function private.sub_vat_kept_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
  v_left numeric;
  v_over numeric;
  k record;
begin
  for e in select distinct on (x.event_id) x.event_id, x.agreement_id, x.line_id, x.work_date, x.line_created,
                  x.line_old, x.line_cut, x.is_real, x.created_at
           from private.sub_vat_kept x where x.payment_id = old.id order by x.event_id
  loop
    select coalesce(sum(x.amount), 0) into v_left from private.sub_vat_kept x where x.event_id = e.event_id;
    delete from private.sub_vat_kept where event_id = e.event_id;
    perform private.sub_vat_keep(e.agreement_id, e.line_id, e.work_date, e.line_created, e.line_old, e.line_cut, e.is_real,
                                 e.event_id, e.created_at, old.id);
    v_over := coalesce((select sum(x.amount) from private.sub_vat_kept x where x.event_id = e.event_id), 0) - v_left;
    for k in select x.id, x.amount from private.sub_vat_kept x where x.event_id = e.event_id
             order by x.amount, x.id
    loop
      exit when v_over <= 0;
      if k.amount <= v_over then
        delete from private.sub_vat_kept where id = k.id;
        v_over := v_over - k.amount;
      else
        update private.sub_vat_kept set amount = k.amount - v_over where id = k.id;
        v_over := 0;
      end if;
    end loop;
  end loop;
  return old;
end;
$$;
create trigger subcontractor_payments_kept_on_cancel before delete on public.subcontractor_payments
  for each row execute function private.sub_vat_kept_on_cancel();

-- Work added uses what is kept first (the newest records first)
create or replace function private.sub_vat_use(p_agreement uuid, p_added numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  k record;
  v_left numeric := coalesce(p_added, 0);
begin
  for k in select x.id, x.amount from private.sub_vat_kept x where x.agreement_id = p_agreement
           order by x.created_at desc, x.id desc for update
  loop
    exit when v_left <= 0;
    if k.amount <= v_left then
      delete from private.sub_vat_kept where id = k.id;
      v_left := v_left - k.amount;
    else
      update private.sub_vat_kept set amount = k.amount - v_left where id = k.id;
      v_left := 0;
    end if;
  end loop;
end;
$$;
revoke all on function private.sub_vat_use(uuid, numeric) from public;
comment on column public.subcontractor_payments.taxable is 'set by the database: the part of the voucher that carries his VAT';
comment on column public.subcontractor_payments.vat is 'set by the database: his VAT in this voucher (cumulative; kept once it may be in Qoyod)';
comment on column public.subcontractor_payments.invoice_number is 'his tax invoice number (optional)';

-- the voided copy keeps them too (a cancelled voucher's print)
alter table public.subcontractor_payments_void add column if not exists taxable numeric(14, 2) not null default 0;
alter table public.subcontractor_payments_void add column if not exists vat numeric(14, 2) not null default 0;
alter table public.subcontractor_payments_void add column if not exists invoice_number text;

-- ---------------------------------------------------------------------------
-- What his first p_paid riyals on an agreement carry (one rule, Munira's review): his work dated up to
-- p_day in date order, each line's own VAT on the part covered; beyond the recorded work (an advance)
-- rate/(100+rate) only if he was registered on p_day (an advance before his registration stays VAT-free).
-- ---------------------------------------------------------------------------
create or replace function private.sub_vat_covered(p_agreement uuid, p_paid numeric, p_day date, p_kept numeric default 0,
                                                  out taxable numeric, out vat numeric, out zero numeric)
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
  zero := 0;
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
    elsif v_part > 0 then
      zero := zero + v_part;
    end if;
    v_cum := v_cum + w.amount;
  end loop;
  -- p_kept: what VAT-free work once covered and no longer does — paid ahead to us, no VAT on it
  v_advance := greatest(0, p_paid - v_cum - p_kept);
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
revoke all on function private.sub_vat_covered(uuid, numeric, date, numeric) from public;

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
                                                    p_before_taxable numeric, p_before_vat numeric, p_kept numeric default 0,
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
  select * into c from private.sub_vat_covered(p_agreement, p_paid, p_day, p_kept);
  v_rate := private.sub_vat_rate((select g.organization_id from public.subcontractor_agreements g where g.id = p_agreement));
  vat := least(greatest(c.vat - p_before_vat, 0), round(p_amount * v_rate / (100 + v_rate), 2));
  taxable := case when vat > 0 then least(greatest(c.taxable - p_before_taxable, round(vat * (100 + v_rate) / v_rate, 2)), p_amount) else 0 end;
end;
$$;
revoke all on function private.sub_payment_share(uuid, numeric, date, numeric, numeric, numeric, numeric) from public;

-- Works his vouchers on one agreement out again by date (then entry order — the statement's order:
-- the oldest is paid first; Munira, round 2). Kept as they stand: only a voucher that may be in Qoyod.
-- His invoice number freezes nothing (Munira, round 3: the figure kept was ours, not his invoice's, and
-- freezing it lost VAT next to vouchers dated back).
-- What was paid ahead for VAT-free work later reduced (private.sub_vat_kept_now) comes off the advance
-- before its VAT, the same for every voucher by date.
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
  v_kept numeric;
begin
  -- serialised with payments on the agreement, and with the Qoyod worker claiming their jobs
  perform 1 from public.subcontractor_agreements where id = p_agreement for update;
  perform 1 from public.qoyod_sync_jobs j
  where j.entity_id in (select x.id from public.subcontractor_payments x where x.agreement_id = p_agreement) for update;
  v_kept := private.sub_vat_kept_now(p_agreement);
  perform set_config('app.sub_vat', 'on', true);
  for p in select x.id, x.amount, x.paid_on, x.taxable, x.vat, x.invoice_number from public.subcontractor_payments x
           where x.agreement_id = p_agreement order by x.paid_on, x.created_at, x.id
  loop
    v_paid := v_paid + p.amount;
    v_qoyod := not p_all and private.sub_payment_in_qoyod(p.id);
    select * into r from private.sub_payment_share(p_agreement, v_paid, p.paid_on, p.amount, v_taxable, v_vat, v_kept);
    if v_qoyod then
      if p_strict and (r.vat is distinct from p.vat or r.taxable is distinct from p.taxable) then
        raise exception 'vat change in qoyod' using errcode = '55000';
      end if;
      v_taxable := v_taxable + p.taxable;
      v_vat := v_vat + p.vat;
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
    end if;
    if coalesce(current_setting('app.sub_invoice', true), '') <> 'on' then
      new.invoice_number := old.invoice_number;
    end if;
    return new;
  end if;
  new.invoice_number := private.sub_invoice_text(new.invoice_number);
  select coalesce(sum(x.amount), 0), coalesce(sum(x.taxable), 0), coalesce(sum(x.vat), 0) into v_paid, v_taxable, v_vat
  from public.subcontractor_payments x where x.agreement_id = new.agreement_id;
  select * into s from private.sub_payment_share(new.agreement_id, v_paid + new.amount, new.paid_on, new.amount, v_taxable, v_vat);
  new.taxable := s.taxable;
  new.vat := s.vat;
  new.earned_vat := exists (select 1 from public.subcontractor_work w where w.agreement_id = new.agreement_id and w.work_date <= new.paid_on and w.vat > 0);
  return new;
end;
$$;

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

create trigger subcontractor_payments_zvat before insert or update of taxable, vat, earned_vat, invoice_number on public.subcontractor_payments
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
  -- paid ahead without VAT (Abdulaziz / Munira, rounds 6–7): a real reduction of work already paid for
  -- keeps what was paid for it; work added uses it first. A re-pricing (his registration date or the
  -- basis corrected) and a move to another agreement are corrections: they neither keep nor use.
  -- the agreement(s) first — the order every other path takes (a cancellation locks it, then drops records)
  perform 1 from public.subcontractor_agreements g
  where g.id in (case when tg_op <> 'INSERT' then old.agreement_id end, case when tg_op <> 'DELETE' then new.agreement_id end)
  order by g.id for update;
  if coalesce(current_setting('app.sub_reprice', true), '') <> 'on' then
    if tg_op = 'INSERT' then
      perform private.sub_vat_use(new.agreement_id, new.amount);
    elsif tg_op = 'DELETE' then
      perform private.sub_vat_keep(old.agreement_id, old.id, old.work_date, old.created_at, old.amount, old.amount,
                                   coalesce(current_setting('app.measure_sub', true), '') = 'on');
    elsif new.agreement_id is not distinct from old.agreement_id and new.work_date = old.work_date then
      if new.amount < old.amount then
        perform private.sub_vat_keep(old.agreement_id, old.id, old.work_date, old.created_at, old.amount, old.amount - new.amount,
                                     coalesce(current_setting('app.measure_sub', true), '') = 'on');
      elsif new.amount > old.amount then
        perform private.sub_vat_use(new.agreement_id, new.amount - old.amount);
      end if;
    end if;
  end if;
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
create or replace function public.set_sub_invoice_number(p_payment uuid, p_number text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.subcontractor_payments;
  v text := private.sub_invoice_text(p_number);
begin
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
  perform set_config('app.sub_invoice', 'on', true);
  update public.subcontractor_payments set invoice_number = v where id = p.id;
  perform set_config('app.sub_invoice', 'off', true);
  return v;
end;
$$;
revoke all on function public.set_sub_invoice_number(uuid, text) from public, anon;
grant execute on function public.set_sub_invoice_number(uuid, text) to authenticated;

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
  select p.taxable, p.vat, p.invoice_number into new.taxable, new.vat, new.invoice_number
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
                           'vat', p.vat, 'taxable', p.taxable, 'rate', private.sub_vat_rate(o.id), 'invoice_number', p.invoice_number,
                           'earned_vat', p.earned_vat)
      else
        jsonb_build_object('number', v.number, 'paid_on', v.paid_on, 'amount', v.amount, 'method', v.method, 'reference', v.reference, 'note', v.note,
                           'earned_then', null, 'paid_before', null, 'vat', v.vat, 'taxable', v.taxable, 'invoice_number', v.invoice_number,
                           'cancelled', jsonb_build_object('on', (v.cancelled_at at time zone 'Asia/Riyadh')::date))
      end,
    'subcontractor', (select jsonb_build_object('number', s.number, 'name', s.name, 'iban', s.iban, 'vat_number', s.vat_number) from public.subcontractors s where s.id = g.subcontractor_id),
    'agreement', (select jsonb_build_object('contract', c.number, 'client', cl.name, 'title', c.title, 'scope', g.scope, 'schedule', g.schedule)
                  from public.contracts c join public.clients cl on cl.id = c.client_id where c.id = g.contract_id));
end;
$$;
revoke all on function public.subcontractor_portal_voucher(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_voucher(text, text, text) to service_role;
