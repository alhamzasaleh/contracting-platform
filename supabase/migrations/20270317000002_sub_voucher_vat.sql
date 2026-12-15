-- =============================================================================
-- A subcontractor's VAT, part 2b: each voucher's VAT (Abdulaziz's sheet rules 5–6, Saleh's
-- answers of 15 Dec 2026)
--
--   * subcontractor_payments.taxable / vat — set by the database on insert, never by users:
--     a voucher covers his work on that agreement in date order from where the vouchers dated
--     before it stopped (paid_before, the same «حتى تاريخه» as the printed voucher); its VAT is
--     the share of the VAT of the lines it covers; the part beyond the recorded work (an advance)
--     carries rate/(100+rate) only if he was VAT-registered on the voucher's day (an advance
--     before his registration stays VAT-free — Saleh). Frozen: later work or a later registration
--     never changes it. taxable = the part of the voucher that carries VAT (Qoyod's taxed line).
--   * subcontractor_payments.invoice_number — his tax invoice's number (optional, Saleh).
--   * Every agreement's vouchers are capped by its value: the recorded work as recorded + what
--     is left at today's VAT (rule 5; before, only stages agreements were capped). More than he
--     earned stays a warning on screen; a closed agreement takes no more than he earned.
-- Non-destructive: new columns; existing vouchers get their VAT by the same rule.
-- =============================================================================

alter table public.subcontractor_payments add column taxable numeric(14, 2) not null default 0 check (taxable >= 0);
alter table public.subcontractor_payments add column vat numeric(14, 2) not null default 0 check (vat >= 0);
alter table public.subcontractor_payments add column invoice_number text check (invoice_number is null or char_length(btrim(invoice_number)) between 1 and 40);
comment on column public.subcontractor_payments.taxable is 'set by the database: the part of the voucher that carries his VAT';
comment on column public.subcontractor_payments.vat is 'set by the database: his VAT in this voucher (frozen at insert)';
comment on column public.subcontractor_payments.invoice_number is 'his tax invoice number (optional)';

-- the voided copy keeps them too (a cancelled voucher's print)
alter table public.subcontractor_payments_void add column if not exists taxable numeric(14, 2) not null default 0;
alter table public.subcontractor_payments_void add column if not exists vat numeric(14, 2) not null default 0;
alter table public.subcontractor_payments_void add column if not exists invoice_number text;

-- ---------------------------------------------------------------------------
-- One voucher's slice of his work (one rule, used on insert and by the backfill).
-- ---------------------------------------------------------------------------
create or replace function private.sub_payment_vat(p_agreement uuid, p_day date, p_before numeric, p_amount numeric, out taxable numeric, out vat numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  w record;
  v_cum numeric := 0;
  v_from numeric := coalesce(p_before, 0);
  v_to numeric := coalesce(p_before, 0) + p_amount;
  v_overlap numeric;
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
    v_overlap := greatest(0, least(v_cum + w.amount, v_to) - greatest(v_cum, v_from));
    if v_overlap > 0 and w.vat > 0 and w.amount > 0 then
      taxable := taxable + v_overlap;
      vat := vat + w.vat * v_overlap / w.amount;
    end if;
    v_cum := v_cum + w.amount;
  end loop;
  -- beyond the recorded work: an advance, VAT inside it only if he was registered on the voucher's day
  v_advance := greatest(0, v_to - greatest(v_cum, v_from));
  if v_advance > 0 then
    select s.vat_number, s.vat_since into v_number, v_since from public.subcontractors s where s.id = g.subcontractor_id;
    select coalesce((select ps.vat_percent from public.pricing_settings ps where ps.organization_id = g.organization_id), 15) into v_rate;
    if v_number is not null and v_since is not null and v_since <= p_day and v_rate > 0 then
      taxable := taxable + v_advance;
      vat := vat + v_advance * v_rate / (100 + v_rate);
    end if;
  end if;
  taxable := round(taxable, 2);
  vat := round(vat, 2);
end;
$$;
revoke all on function private.sub_payment_vat(uuid, date, numeric, numeric) from public;

-- after the snapshot (paid_before) — triggers fire in name order
create or replace function private.sub_payment_zvat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
begin
  if tg_op = 'UPDATE' then
    -- frozen: his VAT and invoice number are the voucher's own
    new.taxable := old.taxable;
    new.vat := old.vat;
    new.invoice_number := old.invoice_number;
    return new;
  end if;
  new.invoice_number := nullif(btrim(coalesce(new.invoice_number, '')), '');
  select * into s from private.sub_payment_vat(new.agreement_id, new.paid_on, new.paid_before, new.amount);
  new.taxable := s.taxable;
  new.vat := s.vat;
  return new;
end;
$$;
create trigger subcontractor_payments_zvat before insert or update of taxable, vat, invoice_number on public.subcontractor_payments
  for each row execute function private.sub_payment_zvat();

-- existing vouchers, by the same rule (their paid_before is already set by date)
alter table public.subcontractor_payments disable trigger subcontractor_payments_zvat;
update public.subcontractor_payments p set taxable = x.taxable, vat = x.vat
from (select p2.id, (private.sub_payment_vat(p2.agreement_id, p2.paid_on, p2.paid_before, p2.amount)).* from public.subcontractor_payments p2) x
where x.id = p.id;
alter table public.subcontractor_payments enable trigger subcontractor_payments_zvat;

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
                           'vat', p.vat, 'invoice_number', p.invoice_number)
      else
        jsonb_build_object('number', v.number, 'paid_on', v.paid_on, 'amount', v.amount, 'method', v.method, 'reference', v.reference, 'note', v.note,
                           'earned_then', null, 'paid_before', null, 'vat', v.vat, 'invoice_number', v.invoice_number,
                           'cancelled', jsonb_build_object('on', (v.cancelled_at at time zone 'Asia/Riyadh')::date))
      end,
    'subcontractor', (select jsonb_build_object('number', s.number, 'name', s.name, 'iban', s.iban, 'vat_number', s.vat_number) from public.subcontractors s where s.id = g.subcontractor_id),
    'agreement', (select jsonb_build_object('contract', c.number, 'client', cl.name, 'title', c.title, 'scope', g.scope, 'schedule', g.schedule)
                  from public.contracts c join public.clients cl on cl.id = c.client_id where c.id = g.contract_id));
end;
$$;
revoke all on function public.subcontractor_portal_voucher(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_voucher(text, text, text) to service_role;
