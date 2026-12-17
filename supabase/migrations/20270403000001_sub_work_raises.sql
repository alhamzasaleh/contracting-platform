-- A work line raised later is due from the day of the increase (Abdulaziz's decision on piece 4d, Dec 2026).
--
-- Every INCREASE of a work line's amount after it was recorded (more work typed on it, his VAT added when his
-- registration day or the agreement's basis changes, a stage due re-priced…) is a new obligation known on the
-- Riyadh day of the increase: due from that day, paid on the first payday after it — never late on its
-- first day. A decrease takes off the newest increases first, then the line's own part. The line's own part
-- (amount − Σ increases) stays dated by when it was recorded.
--
-- `subcontractor_work.raises` = [{a: amount, d: day}], written only by the trigger below (a user's value is
-- ignored); lines from before have none (nothing was raised that the system knew of). `private.sub_pay_due`
-- (the payday notice) and the app (`payLines()` + `subPayState()` in src/lib/subcontractors/payday.ts) read
-- the same parts. His page carries them (`subcontractor_portal_view` work lines: `raises`).

alter table public.subcontractor_work add column raises jsonb not null default '[]'::jsonb;
alter table public.subcontractor_work add constraint subcontractor_work_raises_array check (jsonb_typeof(raises) = 'array');

create or replace function private.sub_work_raises()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_delta numeric;
  v_cut numeric;
  v_out jsonb := '[]'::jsonb;
  v_parts jsonb;
  r record;
begin
  if tg_op = 'INSERT' then
    new.raises := '[]'::jsonb;
    return new;
  end if;
  v_parts := coalesce(old.raises, '[]'::jsonb);
  v_delta := round(coalesce(new.amount, 0) - coalesce(old.amount, 0), 2);
  if v_delta > 0.005 then
    new.raises := v_parts || jsonb_build_array(jsonb_build_object('a', v_delta, 'd', v_today));
    return new;
  end if;
  if v_delta >= -0.005 then
    new.raises := v_parts;
    return new;
  end if;
  -- a decrease: the newest increases first
  v_cut := -v_delta;
  for r in select e.value, e.ordinality as i from jsonb_array_elements(v_parts) with ordinality e order by e.ordinality desc loop
    if v_cut > 0.005 then
      if (r.value ->> 'a')::numeric <= v_cut + 0.005 then
        v_cut := round(v_cut - (r.value ->> 'a')::numeric, 2);
        continue;
      end if;
      v_out := jsonb_build_array(jsonb_build_object('a', round((r.value ->> 'a')::numeric - v_cut, 2), 'd', r.value ->> 'd')) || v_out;
      v_cut := 0;
    else
      v_out := jsonb_build_array(r.value) || v_out;
    end if;
  end loop;
  new.raises := v_out;
  return new;
end;
$$;

-- after every before-trigger that sets the amount (price, split by VAT, stage dues): «zz» sorts last
create trigger subcontractor_work_zz_raises before insert or update on public.subcontractor_work
  for each row execute function private.sub_work_raises();

-- the payday notice reads the line's own part on the day it was recorded and each increase on its own day
create or replace function private.sub_pay_due(p_sub uuid, p_wd int, p_today date)
returns table (due numeric, late numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with parts as (
    select w.id, w.work_date, 0::bigint as ord,
           w.amount - coalesce((select sum((e ->> 'a')::numeric) from jsonb_array_elements(w.raises) e), 0) as amount,
           (w.created_at at time zone 'Asia/Riyadh')::date as known
    from public.subcontractor_work w
    join public.subcontractor_agreements a on a.id = w.agreement_id
    where a.subcontractor_id = p_sub
    union all
    select w.id, w.work_date, e.ordinality, (e.value ->> 'a')::numeric, (e.value ->> 'd')::date
    from public.subcontractor_work w
    join public.subcontractor_agreements a on a.id = w.agreement_id
    cross join lateral jsonb_array_elements(w.raises) with ordinality e
    where a.subcontractor_id = p_sub
  ), lines as (
    select p.id, p.ord, p.amount, p.work_date, private.next_payday(greatest(p.work_date, p.known), p_wd) as payday from parts p
  ), paid as (
    -- vouchers + approved repair deductions − money he gave back (piece 5ج-1)
    select private.sub_paid_net(p_sub) as v
  ), run as (
    select l.payday, l.amount, sum(l.amount) over (order by l.payday, l.work_date, l.id, l.ord) as cum from lines l
  ), rest as (
    select r.payday, greatest(0, least(r.amount, r.cum - (select v from paid))) as v from run r
  )
  select coalesce(sum(v) filter (where payday <= p_today), 0), coalesce(sum(v) filter (where payday < p_today), 0) from rest
$$;

-- his page: each work line carries its increases (his own amounts and the day each became due); each agreement
-- what was taken off him on it by the deductions' rule (`taken`, = his vouchers' — Munira, 4هـ-3 stage B)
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
                                                        'recorded', (w.created_at at time zone 'Asia/Riyadh')::date, 'raises', coalesce(w.raises, '[]'::jsonb)) order by w.work_date, w.created_at)
                          from public.subcontractor_work w where w.agreement_id = g.id), '[]'::jsonb),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'proof', p.proof_path is not null, 'at', p.created_at,
                                                 'vat', p.vat, 'taxable', p.taxable, 'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date,
                                                 'estimated', p.vat > 0 and p.invoice_number is null) order by p.paid_on, p.created_at)
                              from public.subcontractor_payments p where p.agreement_id = g.id and p.method <> 'offset'), '[]'::jsonb),
        -- piece 4هـ-3 rule 6: the repair deductions that settled his work here (never money; his invoice like a voucher)
        -- what was taken off him here (Munira, 4هـ-3 stage B): the offsets on it + what its own deductions still hold
        'taken', private.sub_taken_at(g.id, (now() at time zone 'Asia/Riyadh')::date, now()),
        'offsets', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'paid_on', p.paid_on, 'amount', p.amount, 'vat', p.vat, 'taxable', p.taxable,
                                                'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date, 'our_invoice', b.invoice_number,
                                                'estimated', p.vat > 0 and p.invoice_number is null) order by p.paid_on, p.created_at)
                             from public.subcontractor_payments p join public.subcontractor_backcharges b on b.id = p.backcharge_id
                             where p.agreement_id = g.id and p.method = 'offset'), '[]'::jsonb),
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
