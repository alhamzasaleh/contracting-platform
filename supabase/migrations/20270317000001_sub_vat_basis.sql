-- =============================================================================
-- A subcontractor's VAT, part 2a (Abdulaziz's sheet on Saleh's answers, 15 Dec 2026)
--
-- Per-m² work was priced before VAT while every voucher was booked VAT-inclusive, so a
-- registered subcontractor's balance read 15 % short. Now:
--   * subcontractors.vat_since — the day his VAT registration took effect (with his number;
--     never in the future; cleared with the number; a date typed over a voucher already
--     recorded is refused — except the database's own estimate for existing subcontractors
--     (vat_since_estimated), corrected once from his certificate, and today set by itself when
--     a number comes without a date).
--   * subcontractor_agreements.price_includes_vat — whether the agreed price includes his
--     VAT (answer 1: a quote that shows VAT = inclusive, per m² = before VAT). Fixed once a
--     voucher exists; an items order's stage agreement (rate already with his VAT) is inclusive.
--     vat_review marks the lump sums of registered subcontractors to confirm (database only):
--     their figures stay as they were (taken as inclusive) until the owner answers, which he may
--     do once even after a voucher; only his explicit answer (vat_review = false) clears it.
--     A subcontractor registered later gets the same question on his running lump sums.
--   * subcontractor_work.base / net / vat — every line keeps the price side (base = what the
--     agreement priced: m² × rate, share × rate, or the stage payment), before VAT, VAT and the
--     total (amount, what his balance counts): not registered on the work's date → no VAT;
--     registered and before VAT → + rate %; registered and inclusive → VAT taken out. Rounded
--     per line, half away from zero. Rate = pricing_settings.vat_percent (15 by default).
-- Non-destructive: new columns; existing work lines get their split (a registered per-m²
-- subcontractor's lines rise by his VAT from his estimated date — the owner sees the list before
-- production; lump sums keep their figures until answered).
-- The project's cost counts his work before VAT while the company is registered (it recovers it).
-- =============================================================================

alter table public.subcontractors add column vat_since date;
alter table public.subcontractors add column vat_since_estimated boolean not null default false;
alter table public.subcontractors add constraint subcontractors_vat_since_number check (vat_since is null or vat_number is not null);
alter table public.subcontractor_agreements add column price_includes_vat boolean not null default false;
alter table public.subcontractor_agreements add column vat_review boolean not null default false;
alter table public.subcontractor_work add column base numeric(14, 2);
alter table public.subcontractor_work add column net numeric(14, 2);
alter table public.subcontractor_work add column vat numeric(14, 2) not null default 0 check (vat >= 0);

comment on column public.subcontractors.vat_since is 'the day his VAT registration took effect (with his VAT number)';
comment on column public.subcontractors.vat_since_estimated is 'set by the database: vat_since was estimated for an existing subcontractor, to confirm from his certificate';
comment on column public.subcontractor_agreements.price_includes_vat is 'the agreed price includes his VAT (fixed once a voucher exists)';
comment on column public.subcontractor_agreements.vat_review is 'set by the database: confirm whether the price includes VAT';
comment on column public.subcontractor_work.base is 'the price side: m² × rate, share × rate or the stage payment';
comment on column public.subcontractor_work.net is 'before VAT';
comment on column public.subcontractor_work.vat is 'his VAT on this line';

-- ---------------------------------------------------------------------------
-- Backfill (before the new rules): registered = from his first day with us;
-- an items order's agreement includes his VAT; lump sums of registered ones to review.
-- ---------------------------------------------------------------------------
update public.subcontractors s set vat_since_estimated = true, vat_since = least(
  (s.created_at at time zone 'Asia/Riyadh')::date,
  coalesce((select min(w.work_date) from public.subcontractor_work w join public.subcontractor_agreements a on a.id = w.agreement_id where a.subcontractor_id = s.id), 'infinity'::date),
  coalesce((select min(p.paid_on) from public.subcontractor_payments p join public.subcontractor_agreements a on a.id = p.agreement_id where a.subcontractor_id = s.id), 'infinity'::date))
where s.vat_number is not null;

update public.subcontractor_agreements set price_includes_vat = true where schedule = 'stages';
update public.subcontractor_agreements a set vat_review = true, price_includes_vat = true
where a.status = 'active' and a.basis = 'lump' and a.schedule <> 'stages'
  and exists (select 1 from public.subcontractors s where s.id = a.subcontractor_id and s.vat_number is not null);
-- a closed lump sum is settled: taken as VAT-inclusive, its figures unchanged, never asked (Saleh, 15 Dec 2026)
update public.subcontractor_agreements a set price_includes_vat = true
where a.status = 'closed' and a.basis = 'lump' and a.schedule <> 'stages'
  and exists (select 1 from public.subcontractors s where s.id = a.subcontractor_id and s.vat_number is not null);

-- ---------------------------------------------------------------------------
-- The split of one line (one rule, used by the pricing trigger).
-- ---------------------------------------------------------------------------
create or replace function private.sub_work_split(p_agreement uuid, p_day date, p_base numeric, out net numeric, out vat numeric, out amount numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_number text;
  v_since date;
  v_rate numeric;
begin
  select * into g from public.subcontractor_agreements where id = p_agreement;
  select s.vat_number, s.vat_since into v_number, v_since from public.subcontractors s where s.id = g.subcontractor_id;
  select coalesce((select ps.vat_percent from public.pricing_settings ps where ps.organization_id = g.organization_id), 15) into v_rate;
  if v_number is null or v_since is null or v_since > p_day or v_rate <= 0 then
    net := p_base; vat := 0; amount := p_base;
  elsif g.price_includes_vat then
    amount := p_base; net := round(p_base / (1 + v_rate / 100), 2); vat := amount - net;
  else
    net := p_base; vat := round(p_base * v_rate / 100, 2); amount := net + vat;
  end if;
end;
$$;
revoke all on function private.sub_work_split(uuid, date, numeric) from public;


-- ---------------------------------------------------------------------------
-- Pricing a work line: the base as before, then the split. app.sub_reprice = on keeps
-- the base and only splits again (his registration / the agreement's basis changed).
-- ---------------------------------------------------------------------------
create or replace function private.price_subcontractor_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_others numeric;
  v_due boolean := coalesce(current_setting('app.sub_due', true), '') = 'on';
  v_reprice boolean := coalesce(current_setting('app.sub_reprice', true), '') = 'on';
  v_base numeric;
  s record;
begin
  select * into g from public.subcontractor_agreements where id = new.agreement_id for update;
  if v_reprice and tg_op = 'UPDATE' then
    v_base := coalesce(old.base, old.amount);
  else
    if g.status = 'closed' then
      raise exception 'the agreement is closed' using errcode = '22023';
    end if;
    -- an agreement paid by its schedule earns only from its dues
    if g.schedule = 'stages' and not v_due then
      raise exception 'the agreement is paid by its schedule' using errcode = '22023';
    end if;
    if g.basis = 'per_m2' then
      if new.quantity_m2 is null then
        raise exception 'enter the executed area' using errcode = '22023';
      end if;
      select coalesce(sum(w.quantity_m2), 0) into v_others from public.subcontractor_work w
      where w.agreement_id = g.id and w.id <> new.id;
      if v_others + new.quantity_m2 > coalesce(g.quantity_m2, 0) + 0.01 then
        raise exception 'more than the agreement (area)' using errcode = '22023';
      end if;
      new.percent := null;
      if tg_op = 'UPDATE' and coalesce(current_setting('app.measure_sub', true), '') = 'on' and coalesce(old.quantity_m2, 0) > 0 then
        -- trimmed by a measurement sheet: keeps the price per m² it was recorded at
        v_base := round(coalesce(old.base, old.amount) * new.quantity_m2 / old.quantity_m2, 2);
      else
        v_base := round(new.quantity_m2 * g.rate, 2);
      end if;
    else
      if new.percent is null then
        raise exception 'enter the share of the job done' using errcode = '22023';
      end if;
      select coalesce(sum(w.percent), 0) into v_others from public.subcontractor_work w
      where w.agreement_id = g.id and w.id <> new.id;
      -- a due's share comes from his schedule (its amounts add up to the agreement by construction)
      if not v_due and v_others + new.percent > 100.01 then
        raise exception 'more than the agreement (share)' using errcode = '22023';
      end if;
      new.quantity_m2 := null;
      if v_due then
        v_base := new.amount;
      else
        v_base := round(g.rate * new.percent / 100, 2);
      end if;
    end if;
  end if;
  select * into s from private.sub_work_split(g.id, new.work_date, v_base);
  new.base := v_base;
  new.net := s.net;
  new.vat := s.vat;
  new.amount := s.amount;
  return new;
end;
$$;

-- Splitting again isn't the owner correcting an automatic line.
create or replace function private.subcontractor_work_corrected()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.sub_reprice', true), '') = 'on' then
    return null;
  end if;
  -- a measurement sheet's trim isn't one either (20270305000006)
  if old.auto and coalesce(current_setting('app.measure_sub', true), '') <> 'on' then
    update public.subcontractor_agreements set auto_progress = false where id = old.agreement_id;
  end if;
  return null;
end;
$$;

-- Split the lines of one agreement, or of all one subcontractor's agreements, again.
create or replace function private.sub_reprice(p_agreement uuid, p_sub uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev text := coalesce(current_setting('app.sub_reprice', true), '');
begin
  perform set_config('app.sub_reprice', 'on', true);
  update public.subcontractor_work w set base = w.base
  where (p_agreement is not null and w.agreement_id = p_agreement)
     or (p_sub is not null and w.agreement_id in (select a.id from public.subcontractor_agreements a where a.subcontractor_id = p_sub));
  perform set_config('app.sub_reprice', v_prev, true);
end;
$$;
revoke all on function private.sub_reprice(uuid, uuid) from public;

-- the existing lines: base = what they were priced at, then the split
select set_config('app.sub_reprice', 'on', true);
update public.subcontractor_work set base = amount where base is null;
select set_config('app.sub_reprice', '', true);
alter table public.subcontractor_work alter column base set not null;
alter table public.subcontractor_work alter column net set not null;

-- ---------------------------------------------------------------------------
-- His registration date
-- ---------------------------------------------------------------------------
create or replace function private.sub_vat_since()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_from date;
  v_defaulted boolean := false;
  v_estimated boolean := tg_op = 'UPDATE' and old.vat_since_estimated;
begin
  -- a signed-in user (this trigger runs as its owner: current_user can't tell)
  if auth.uid() is not null then
    if new.vat_since_estimated and (tg_op = 'INSERT' or not old.vat_since_estimated) then
      raise exception 'the estimate flag is set by the database' using errcode = '42501';
    end if;
    -- any date a user gives (or keeps while changing it) is his certificate's
    if tg_op = 'UPDATE' and new.vat_since is distinct from old.vat_since then
      new.vat_since_estimated := false;
    end if;
  end if;
  if new.vat_number is null then
    new.vat_since := null;
    new.vat_since_estimated := false;
  elsif new.vat_since is null and tg_op = 'UPDATE' and old.vat_number is not null and old.vat_since is not null then
    -- registered already: an empty date keeps his own (never a way around the voucher check — Munira)
    new.vat_since := old.vat_since;
    new.vat_since_estimated := old.vat_since_estimated;
  elsif new.vat_since is null then
    -- a number given now without its date (read from his quote): today, nothing before it changes
    new.vat_since := v_today;
    v_defaulted := true;
  end if;
  if new.vat_since > v_today then
    raise exception 'future date' using errcode = '22023';
  end if;
  -- a date typed over a voucher would change what it covered; not the database's own estimate
  -- (corrected once from his certificate) nor today set by itself (a number read from his quote)
  if tg_op = 'UPDATE' and new.vat_since is distinct from old.vat_since and not v_estimated and not v_defaulted then
    -- a voucher on or after the earlier of the two days would read another VAT (it may cover work in between)
    v_from := least(coalesce(old.vat_since, 'infinity'::date), coalesce(new.vat_since, 'infinity'::date));
    if exists (select 1 from public.subcontractor_payments p join public.subcontractor_agreements a on a.id = p.agreement_id
               where a.subcontractor_id = new.id and p.paid_on >= v_from) then
      raise exception 'vat date has vouchers' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
create trigger subcontractors_vat_since before insert or update of vat_number, vat_since, vat_since_estimated on public.subcontractors
  for each row execute function private.sub_vat_since();

create or replace function private.sub_vat_since_reprice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- registered now: his running lump sums keep their figures and are asked about (per m² = before VAT)
  if old.vat_number is null and new.vat_number is not null then
    update public.subcontractor_agreements a set price_includes_vat = true, vat_review = true
    where a.subcontractor_id = new.id and a.status = 'active' and a.basis = 'lump' and a.schedule <> 'stages';
    -- his closed lump sums are settled: VAT-inclusive, figures unchanged, not asked (Saleh, 15 Dec 2026)
    update public.subcontractor_agreements a set price_includes_vat = true
    where a.subcontractor_id = new.id and a.status = 'closed' and a.basis = 'lump' and a.schedule <> 'stages';
  end if;
  if new.vat_since is distinct from old.vat_since then
    perform private.sub_reprice(null, new.id);
  end if;
  return null;
end;
$$;
create trigger subcontractors_vat_since_reprice after update of vat_number, vat_since on public.subcontractors
  for each row execute function private.sub_vat_since_reprice();

-- the same permission as his VAT number
create or replace function private.guard_payee_numbers()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null
     or private.has_permission(new.organization_id, 'costs.view')
     or private.has_permission(new.organization_id, 'finance.manage') then
    return new;
  end if;
  if tg_table_name = 'subcontractors' then
    if (tg_op = 'INSERT' and (new.iban is not null or new.vat_number is not null or new.vat_since is not null))
       or (tg_op = 'UPDATE' and (new.iban is distinct from old.iban or new.vat_number is distinct from old.vat_number or new.vat_since is distinct from old.vat_since or new.vat_since_estimated is distinct from old.vat_since_estimated)) then
      raise exception 'payee numbers need costs.view' using errcode = '42501';
    end if;
  elsif tg_op = 'UPDATE' and old.vat_number is not null and new.vat_number is distinct from old.vat_number then
    raise exception 'payee numbers need costs.view' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- The agreement's VAT basis and its review mark
-- ---------------------------------------------------------------------------
create or replace function private.guard_agreement_vat()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- an items order's stage agreement is priced from his quote with his VAT already in it
  if tg_op = 'INSERT' and new.schedule = 'stages' then
    new.price_includes_vat := true;
  end if;
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.vat_review then
        raise exception 'the review flag is set by the database' using errcode = '42501';
      end if;
      return new;
    end if;
    if new.vat_review and not old.vat_review then
      raise exception 'the review flag is set by the database' using errcode = '42501';
    end if;
    -- only the owner's explicit answer (vat_review = false) clears the question, never another save
    if tg_op = 'UPDATE' and new.price_includes_vat is distinct from old.price_includes_vat then
      if old.schedule = 'stages' then
        raise exception 'the agreement is paid by its schedule' using errcode = '22023';
      end if;
      -- fixed once he was paid on it, except the one answer to the database's question
      if not old.vat_review and exists (select 1 from public.subcontractor_payments p where p.agreement_id = new.id) then
        raise exception 'vat basis locked' using errcode = '22023';
      end if;
      -- that answer closes the question (asked once — Munira)
      new.vat_review := false;
    end if;
  end if;
  return new;
end;
$$;
create trigger subcontractor_agreements_vat before insert or update on public.subcontractor_agreements
  for each row execute function private.guard_agreement_vat();

create or replace function private.agreement_vat_reprice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.price_includes_vat is distinct from old.price_includes_vat then
    perform private.sub_reprice(new.id, null);
  end if;
  return null;
end;
$$;
create trigger subcontractor_agreements_vat_reprice after update of price_includes_vat on public.subcontractor_agreements
  for each row execute function private.agreement_vat_reprice();

-- ---------------------------------------------------------------------------
-- The project's cost: his work before VAT while the company is VAT-registered on the work's
-- day (it recovers his VAT — rule 9); the total when it isn't. Otherwise as 20270215000001.
-- ---------------------------------------------------------------------------
create or replace function private.project_actuals(p_contract uuid)
returns table (materials numeric, subcontractors numeric, labour numeric, maintenance numeric, commission numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(m.quantity * m.unit_cost) from public.inventory_movements m where m.contract_id = p_contract), 0)
    + coalesce((select sum(l.amount * case when not coalesce(p.vat_in_cost, false) or p.subtotal = 0 then 1 else p.total / p.subtotal end)
                from public.purchases p
                join public.purchase_lines l on l.purchase_id = p.id and l.kind = 'expense'
                where p.contract_id = p_contract and p.status = 'recorded'), 0)
    + coalesce((select sum(e.amount) from public.petty_cash_entries e where e.contract_id = p_contract and e.kind = 'expense'), 0)
    - private.contract_vat_recovered(p_contract),
    coalesce((select sum(w.net + case when o.vat_since is not null and (o.vat_since at time zone 'Asia/Riyadh')::date <= w.work_date then 0 else w.vat end)
              from public.subcontractor_work w
              join public.subcontractor_agreements g on g.id = w.agreement_id
              join public.organizations o on o.id = g.organization_id
              where g.contract_id = p_contract), 0),
    private.project_labour(p_contract),
    coalesce((select sum(r.cost) from public.maintenance_requests r where r.contract_id = p_contract and r.covered), 0),
    coalesce((select sum(k.amount) from public.commission_payments k where k.contract_id = p_contract), 0)
$$;
