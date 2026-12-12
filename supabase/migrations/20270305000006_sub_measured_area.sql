-- A subcontractor priced per m² is paid on the measured m² (owner, Dec 2026). When a measurement sheet
-- is approved (internally or signed by the client), an active per-m² agreement that covers the whole
-- project (its area = the contract's agreed m² + earlier approved sheets' real differences) takes the
-- sheet's real difference — up or down; recorded work above the new area is trimmed, newest first, and
-- when he was already paid more than he now earned, finance is told (nothing is taken back). An
-- agreement for part of the project is only flagged for review, as before. A trimmed line keeps its own
-- price per m² and says which sheet changed it; purchasing is told the area changed by itself.

-- the system's own trim never turns an agreement's automatic progress off

create or replace function private.subcontractor_work_corrected()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.auto and coalesce(current_setting('app.measure_sub', true), '') <> 'on' then
    update public.subcontractor_agreements set auto_progress = false where id = old.agreement_id;
  end if;
  return null;
end;
$$;


create or replace function private.measure_subcontractors(p_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.contract_measurements;
  g record;
  w record;
  v_delta numeric;
  v_total numeric;
  v_prior numeric;
  v_new numeric;
  v_cut numeric;
  v_paid numeric;
  v_earned numeric;
  v_flagged int := 0;
  v_adjusted int := 0;
  v_trimmed boolean;
  v_number text;
begin
  select * into m from public.contract_measurements where id = p_id;
  select coalesce(sum((l ->> 'diff_area')::numeric), 0) into v_delta from jsonb_array_elements(m.lines) l;
  select coalesce(sum((w2 ->> 'area')::numeric), 0) into v_total
  from jsonb_array_elements(coalesce(private.contract_measure_basis(m.contract_id) -> 'work_types', '[]'::jsonb)) w2;
  select coalesce(sum((l ->> 'diff_area')::numeric), 0) into v_prior
  from public.contract_measurements x, jsonb_array_elements(x.lines) l
  where x.contract_id = m.contract_id and x.status = 'approved' and x.id <> m.id;
  select number into v_number from public.contracts where id = m.contract_id;

  perform set_config('app.measure_sub', 'on', true);
  for g in select a.*, s.name as sub_name, s.number as sub_number
           from public.subcontractor_agreements a join public.subcontractors s on s.id = a.subcontractor_id
           where a.contract_id = m.contract_id and a.status = 'active' and a.basis = 'per_m2'
           order by a.created_at for update of a loop
    if v_total > 0 and abs(coalesce(g.quantity_m2, 0) - (v_total + v_prior)) <= 0.01 then
      continue when v_delta = 0;
      v_adjusted := v_adjusted + 1;
      v_new := greatest(round(coalesce(g.quantity_m2, 0) + v_delta, 2), 0);
      -- work recorded above the new area, newest first
      select coalesce(sum(quantity_m2), 0) - v_new into v_cut from public.subcontractor_work where agreement_id = g.id;
      v_trimmed := v_cut > 0.005;
      for w in select id, quantity_m2 from public.subcontractor_work where agreement_id = g.id
               order by work_date desc, created_at desc loop
        exit when v_cut <= 0.005;
        if w.quantity_m2 <= v_cut + 0.005 then
          delete from public.subcontractor_work where id = w.id;
          v_cut := v_cut - w.quantity_m2;
        else
          update public.subcontractor_work set quantity_m2 = round(w.quantity_m2 - v_cut, 2),
            note = left(concat_ws(' · ', note, 'عُدّل حسب كشف القياس ' || m.number), 500)
          where id = w.id;
          v_cut := 0;
        end if;
      end loop;
      update public.subcontractor_agreements set quantity_m2 = v_new where id = g.id;
      select coalesce(sum(amount), 0) into v_paid from public.subcontractor_payments where agreement_id = g.id;
      select coalesce(sum(amount), 0) into v_earned from public.subcontractor_work where agreement_id = g.id;
      if v_trimmed and v_paid > v_earned + 0.005 then
        perform private.notify(m.organization_id, 'finance.manage', 'agreement_review',
          jsonb_build_object('number', v_number, 'addendum', m.number, 'name', g.sub_name, 'overpaid', round(v_paid - v_earned, 2)),
          '/purchases/subcontractors?s=' || g.sub_number, 'sub_overpaid:' || g.id || ':' || m.id, m.contract_id);
      end if;
    elsif exists (select 1 from jsonb_array_elements(m.lines) l where (l ->> 'diff_area')::numeric <> 0) then
      update public.subcontractor_agreements set review_measurement_id = m.id where id = g.id;
      v_flagged := v_flagged + 1;
    end if;
  end loop;
  perform set_config('app.measure_sub', '', true);
  if v_adjusted > 0 then
    perform private.notify(m.organization_id, 'purchases.manage', 'agreement_review',
      jsonb_build_object('number', v_number, 'addendum', m.number, 'adjusted', v_adjusted, 'area', v_delta),
      '/purchases/subcontractors', 'sub_adjusted:' || m.id, m.contract_id);
  end if;
  return v_flagged;
end;
$$;
revoke all on function private.measure_subcontractors(uuid) from public;

-- a line trimmed by a sheet keeps the price per m² it was recorded at

create or replace function private.price_subcontractor_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.subcontractor_agreements;
  v_others numeric;
begin
  select * into g from public.subcontractor_agreements where id = new.agreement_id for update;
  if g.status = 'closed' then
    raise exception 'the agreement is closed' using errcode = '22023';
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
      new.amount := round(old.amount * new.quantity_m2 / old.quantity_m2, 2);
    else
      new.amount := round(new.quantity_m2 * g.rate, 2);
    end if;
  else
    if new.percent is null then
      raise exception 'enter the share of the job done' using errcode = '22023';
    end if;
    select coalesce(sum(w.percent), 0) into v_others from public.subcontractor_work w
    where w.agreement_id = g.id and w.id <> new.id;
    if v_others + new.percent > 100.01 then
      raise exception 'more than the agreement (share)' using errcode = '22023';
    end if;
    new.quantity_m2 := null;
    new.amount := round(g.rate * new.percent / 100, 2);
  end if;
  return new;
end;
$$;


-- the settlement hands the subcontractors to the rule above

create or replace function private.apply_measurement(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.contract_measurements;
  r record;
  v_left numeric;
  v_take numeric;
  v_applied jsonb := '[]'::jsonb;
  v_row public.contract_payments;
  v_handed boolean;
  v_seq int;
  v_credit numeric;
  v_count int;
  v_number text;
begin
  select * into m from public.contract_measurements where id = p_id for update;
  perform 1 from public.contracts where id = m.contract_id for update;
  v_left := m.diff_total;
  if v_left > 0 then
    for r in select id, measure_adjust from public.contract_payments
             where contract_id = m.contract_id and kind = 'schedule' and status = 'pending' and measure_adjust < 0
             order by seq for update loop
      exit when v_left <= 0;
      v_take := least(v_left, -r.measure_adjust);
      update public.contract_payments set amount = amount + v_take, measure_adjust = measure_adjust + v_take where id = r.id;
      v_applied := v_applied || jsonb_build_object('kind', 'restored', 'payment', r.id, 'amount', v_take);
      v_left := v_left - v_take;
    end loop;
    if v_left > 0 then
      select * into v_row from public.contract_payments
      where contract_id = m.contract_id and kind = 'measurement' and status = 'pending' order by seq desc limit 1 for update;
      if v_row.id is not null then
        update public.contract_payments set amount = amount + v_left where id = v_row.id;
      else
        select coalesce(max(seq), 0) + 1 into v_seq from public.contract_payments where contract_id = m.contract_id;
        insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event, kind)
        values (m.organization_id, m.contract_id, v_seq, 'تسوية الأمتار', 0, v_left, 'handover', 'measurement')
        returning * into v_row;
        select exists (select 1 from public.project_stages s where s.contract_id = m.contract_id and s.is_final and s.status = 'confirmed')
        into v_handed;
        if v_handed then
          update public.contract_payments set status = 'requested' where id = v_row.id;
        end if;
      end if;
      v_applied := v_applied || jsonb_build_object('kind', 'settlement', 'payment', v_row.id, 'amount', v_left);
    end if;
  elsif v_left < 0 then
    v_left := -v_left;
    -- a) a settlement payment still pending
    for r in select id, amount from public.contract_payments
             where contract_id = m.contract_id and kind = 'measurement' and status = 'pending'
             order by seq desc for update loop
      exit when v_left <= 0;
      v_take := least(v_left, r.amount);
      if v_take >= r.amount then
        delete from public.contract_payments where id = r.id;
      else
        update public.contract_payments set amount = amount - v_take where id = r.id;
      end if;
      v_applied := v_applied || jsonb_build_object('kind', 'settlement_reduced', 'payment', r.id, 'amount', v_take);
      v_left := v_left - v_take;
    end loop;
    -- b) the last payments still pending (no invoice yet; the final payment first)
    for r in select id, amount from public.contract_payments
             where contract_id = m.contract_id and kind = 'schedule' and status = 'pending' and amount > 0
             order by seq desc for update loop
      exit when v_left <= 0;
      v_take := least(v_left, r.amount);
      update public.contract_payments set amount = amount - v_take, measure_adjust = measure_adjust - v_take where id = r.id;
      v_applied := v_applied || jsonb_build_object('kind', 'reduced', 'payment', r.id, 'amount', v_take);
      v_left := v_left - v_take;
    end loop;
    -- c) requested and not fully paid: its unpaid part, with a credit note on its invoice
    for r in select p.id, p.amount, coalesce(p.paid_amount, 0) as paid, i.id as invoice_id
             from public.contract_payments p join public.invoices i on i.payment_id = p.id
             where p.contract_id = m.contract_id and p.status = 'requested' and p.amount - coalesce(p.paid_amount, 0) > 0.005
             order by p.seq desc for update of p loop
      exit when v_left <= 0;
      v_take := least(v_left, r.amount - r.paid);
      update public.contract_payments
      set amount = amount - v_take, measure_adjust = measure_adjust - v_take
      where id = r.id;
      -- nothing left to pay on it: settled (no receipt — nothing was received)
      if r.amount - v_take <= r.paid + 0.005 then
        update public.contract_payments set status = 'paid', paid_amount = r.paid, paid_at = coalesce(paid_at, (now() at time zone 'Asia/Riyadh')::date)
        where id = r.id;
      end if;
      perform private.issue_credit_note(m.id, r.invoice_id, r.id, v_take);
      v_applied := v_applied || jsonb_build_object('kind', 'credited', 'payment', r.id, 'amount', v_take);
      v_left := v_left - v_take;
    end loop;
    -- d) everything paid: owed back to the client, with credit notes on the contract's paid payment invoices
    -- (newest first, each at most what is still on that invoice — never on an addendum's invoice)
    if v_left > 0 then
      v_credit := v_left;
      for r in select i.id, i.total - coalesce((select sum(n.total) from public.credit_notes n where n.invoice_id = i.id), 0) as room
               from public.invoices i join public.contract_payments p on p.id = i.payment_id
               where i.contract_id = m.contract_id and p.status = 'paid'
               order by i.issue_date desc, i.number desc loop
        exit when v_credit <= 0;
        continue when r.room <= 0.005;
        v_take := least(v_credit, r.room);
        perform private.issue_credit_note(m.id, r.id, null, v_take);
        v_credit := v_credit - v_take;
      end loop;
      v_applied := v_applied || jsonb_build_object('kind', 'credit', 'amount', v_left);
    end if;
  end if;
  update public.contract_measurements set applied = v_applied, credit_amount = case when m.diff_total < 0 then greatest(v_left, 0) else 0 end
  where id = m.id;

  select number into v_number from public.contracts where id = m.contract_id;
  -- finance is told about money owed back to the client
  if m.diff_total < 0 and v_left > 0 then
    perform private.notify(m.organization_id, 'finance.manage', 'measurement_credit',
      jsonb_build_object('number', v_number, 'measurement', m.number, 'amount', v_left),
      '/contracts/' || v_number, 'measurement_credit:' || m.id, m.contract_id);
  end if;
  -- subcontractors priced per m² on this project: review the quantity
  if m.diff_total <> 0 or exists (select 1 from jsonb_array_elements(m.lines) l where (l ->> 'diff_area')::numeric <> 0) then
    v_count := private.measure_subcontractors(m.id);
    if v_count > 0 then
      perform private.notify(m.organization_id, 'purchases.manage', 'agreement_review',
        jsonb_build_object('number', v_number, 'addendum', m.number, 'count', v_count), '/purchases/subcontractors', 'agreement_review:' || m.id, m.contract_id);
      perform private.notify(m.organization_id, 'finance.manage', 'agreement_review',
        jsonb_build_object('number', v_number, 'addendum', m.number, 'count', v_count), '/purchases/subcontractors', 'agreement_review:' || m.id, m.contract_id);
    end if;
  end if;
end;
$$;
