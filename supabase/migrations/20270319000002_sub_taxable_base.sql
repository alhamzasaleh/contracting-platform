-- Piece 2d, Munira's review (Dec 2026): a voucher's taxable part was worked back from its rounded VAT
-- (round(vat × (100 + rate) / rate, 2)), which can't give back the base it came from: a fully taxable
-- voucher of 3,000 with VAT 391.30 read «الخاضع للضريبة 2,999.97» (+ «غير خاضع 0.03» on its print), and
-- typing his invoice moved a mixed voucher's part by halalas. Its VAT is the sum of his lines' VAT, each
-- rounded on its own, so the base can't be checked against the VAT either (round 2: two lines of 1,565.12
-- carry 204.14 where 1,565.12 alone gives 204.15). One rule, private.sub_taxable_for:
--   the part the vouchers really cover whenever the voucher's VAT is those lines' VAT; else (capped, or his
--   invoice's VAT differs) the whole amount when it gives that VAT; else worked back, never above the amount.
-- Round 3: his invoice may carry the covered part's VAT worked on the whole (15% of the net we told him: 204.15
-- for lines that carry 204.14) — a rounding difference, never a different base: the part stays the covered work,
-- and the chain goes on from the work's own VAT, so the halala never moves into the next voucher (private.sub_vat_rounding).
-- A voucher kept as it stands (in Qoyod / a closed quarter) trips a strict check only when its VAT changes
-- or its stored part neither is the part computed now nor gives its VAT (older rows were worked back).
-- Every agreement is worked out again once (vouchers in Qoyod / closed quarters keep their figures).

create or replace function private.sub_taxable_fits(p_taxable numeric, p_vat numeric, p_rate numeric, p_amount numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when coalesce(p_vat, 0) <= 0 or coalesce(p_rate, 0) <= 0 then coalesce(p_taxable, 0) = 0
              else p_taxable is not null and p_taxable > 0 and p_taxable <= p_amount
                   and round(p_taxable * p_rate / (100 + p_rate), 2) = p_vat end;
$$;
revoke all on function private.sub_taxable_fits(numeric, numeric, numeric, numeric) from public;

-- his VAT is the covered work's VAT, line by line or worked on the whole (from its net or from its gross)
create or replace function private.sub_vat_rounding(p_vat numeric, p_rate numeric, p_covered numeric, p_covered_vat numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_vat, 0) > 0 and coalesce(p_rate, 0) > 0 and coalesce(p_covered, 0) > 0 and p_covered_vat is not null
     and (p_vat = p_covered_vat
          or p_vat = round((p_covered - p_covered_vat) * p_rate / 100, 2)
          or p_vat = round(p_covered * p_rate / (100 + p_rate), 2));
$$;
revoke all on function private.sub_vat_rounding(numeric, numeric, numeric, numeric) from public;

create or replace function private.sub_taxable_for(p_vat numeric, p_rate numeric, p_amount numeric, p_covered numeric, p_covered_vat numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_vat, 0) <= 0 or coalesce(p_rate, 0) <= 0 then 0
    -- its VAT is the VAT of the lines it covers (each line rounded on its own, or worked on the whole): their part
    when private.sub_vat_rounding(p_vat, p_rate, p_covered, p_covered_vat) then least(round(p_covered, 2), p_amount)
    when private.sub_taxable_fits(p_amount, p_vat, p_rate, p_amount) then p_amount
    else least(p_amount, round(p_vat * (100 + p_rate) / p_rate, 2))
  end;
$$;
revoke all on function private.sub_taxable_for(numeric, numeric, numeric, numeric, numeric) from public;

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
  taxable := private.sub_taxable_for(vat, v_rate, p_amount, c.taxable - p_before_taxable, c.vat - p_before_vat);
end;
$$;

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
    -- a closed VAT quarter covers it (piece 2c-1): kept as it stands, like one in Qoyod
    v_closed := not p_all and not v_qoyod and private.sub_voucher_closed((select x from public.subcontractor_payments x where x.id = p.id));
    select * into r from private.sub_payment_share(p_agreement, v_paid, p.paid_on, p.amount, v_taxable, v_vat);
    -- a voucher with his invoice: its VAT = his invoice's, never above what it may carry that day
    if p.invoice_vat is not null then
      v_cap := private.sub_invoice_vat_cap(p_agreement, p.paid_on, p.amount);
      v_eff := least(p.invoice_vat, v_cap);
      v_eff_taxable := private.sub_taxable_for(v_eff, v_rate, p.amount, r.taxable, r.vat);
    end if;
    if v_closed then
      if p.invoice_vat is not null then
        v_cap := private.sub_invoice_vat_cap(p_agreement, p.paid_on, p.amount);
        v_eff := least(p.invoice_vat, v_cap);
        v_eff_taxable := private.sub_taxable_for(v_eff, v_rate, p.amount, r.taxable, r.vat);
        -- a registration / basis change that would move it: reopen the quarter first
        if p_strict and (v_eff is distinct from p.vat or (v_eff_taxable is distinct from p.taxable and not private.sub_taxable_fits(p.taxable, v_eff, v_rate, p.amount))) then
          raise exception 'voucher in a closed quarter' using errcode = '55000';
        end if;
        if p.invoice_vat_estimate is not null
           and (r.vat is distinct from p.invoice_vat_now or (r.vat is distinct from p.invoice_vat_estimate) <> p.invoice_review) then
          update public.subcontractor_payments set invoice_vat_now = r.vat, invoice_review = (r.vat is distinct from p.invoice_vat_estimate)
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
            or (r.vat is distinct from p.invoice_vat_estimate or p.invoice_vat > v_cap) <> p.invoice_review then
        update public.subcontractor_payments set invoice_vat_now = r.vat, vat = v_eff, taxable = v_eff_taxable,
          invoice_review = (r.vat is distinct from p.invoice_vat_estimate or p.invoice_vat > v_cap)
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

-- correct the stored parts once (kept-as-they-stand vouchers are skipped by the recount itself)
do $$
declare g record;
begin
  for g in select id from public.subcontractor_agreements loop
    perform private.sub_vat_recompute(g.id);
  end loop;
end;
$$;
