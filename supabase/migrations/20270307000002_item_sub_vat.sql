-- His VAT per line (owner, Dec 2026: a subcontractor's quote of 5,550 + 832.50 VAT was priced on
-- a 5,550 cost). A quote line / catalogue item says whether he adds VAT on it (`subVat` /
-- `sub_vat`); the app adds it to our cost while the company has no VAT number. Non-destructive:
-- one new column (false for every existing item), cost kept to the halala of a VAT-inclusive
-- price (4 places), and the simplified contract's agreement with him adds his VAT on those lines
-- when the company is VAT-registered and his VAT number isn't on file.
alter table public.service_items add column sub_vat boolean not null default false;
alter table public.service_items alter column cost type numeric(14, 4);
comment on column public.service_items.sub_vat is 'the subcontractor adds VAT on this item (his quote said so)';

create or replace function private.create_order(p_quote uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  v public.quote_versions;
  s public.services;
  o jsonb;
  p jsonb;
  v_id uuid;
  v_number text;
  v_seq int := 0;
  v_n int;
  v_rest numeric;
  v_amount numeric;
  v_cost numeric;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null or q.service <> 'items' or q.client_decision is distinct from 'accepted' then
    raise exception 'not an accepted items quote' using errcode = '22023';
  end if;
  if exists (select 1 from public.contracts c where c.quote_id = q.id and c.status <> 'cancelled') then
    return null;
  end if;
  select * into v from public.quote_versions x where x.quote_id = q.id and x.version = q.client_version;
  if v.id is null or not private.order_terms_ok(v.client_view) then
    raise exception 'invalid order terms' using errcode = '22023';
  end if;
  o := v.client_view -> 'order';

  insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, project_type,
                                start_date, duration_days, warranty_months, total, terms, status)
  values (q.organization_id, q.id, v.version, q.client_id, 'items', 'full',
          v_today, (o ->> 'days')::int, (o ->> 'warrantyMonths')::int, v.total, '{}'::jsonb, 'sent')
  returning id, number into v_id, v_number;

  -- the payments: amounts from the agreed percentages, the last absorbs rounding
  v_n := jsonb_array_length(o -> 'payments');
  v_rest := v.total;
  for p in select * from jsonb_array_elements(o -> 'payments') loop
    v_seq := v_seq + 1;
    v_amount := case when v_seq = v_n then v_rest else round(v.total * (p ->> 'percent')::numeric / 100, 2) end;
    v_rest := v_rest - v_amount;
    insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event)
    values (q.organization_id, v_id, v_seq, left(btrim(p ->> 'label'), 120), (p ->> 'percent')::numeric, greatest(v_amount, 0), p ->> 'event');
  end loop;

  -- accepted with the client's own answer on the quote (stages, the signing payment, notifications follow)
  update public.contracts
  set status = 'accepted', accepted_at = q.client_decided_at, accepted_name = q.client_name,
      accepted_ip = q.client_ip, accepted_user_agent = q.client_user_agent
  where id = v_id;
  update public.quotes set status = 'accepted' where id = q.id;

  -- the service's subcontractor: one lump agreement = the items' cost to us
  select * into s from public.services where id = q.service_id;
  if s.subcontractor_id is not null
     and exists (select 1 from public.subcontractors x where x.id = s.subcontractor_id and x.is_active)
     and not exists (select 1 from public.subcontractor_agreements a where a.subcontractor_id = s.subcontractor_id and a.contract_id = v_id) then
    select c.cost into v_cost from public.quote_version_costs c where c.quote_version_id = v.id;
    -- a VAT-registered company prices on his cost before VAT (it claims the VAT back), but pays
    -- a VAT-registered subcontractor his price with VAT: the agreement is what we pay him
    -- (Dec 2026) …and his VAT on the lines his quote charged it on (`subVat`) when his VAT
    -- number isn't on file; an unregistered company already has it in the cost
    if coalesce(v.vat_percent, 0) > 0 and exists (select 1 from public.subcontractors x where x.id = s.subcontractor_id and x.vat_number is not null) then
      v_cost := round(v_cost * (1 + v.vat_percent / 100), 2);
    elsif coalesce(v.vat_percent, 0) > 0 then
      v_cost := v_cost + round(coalesce((
        select sum((l ->> 'qty')::numeric * (l ->> 'cost')::numeric)
        from jsonb_array_elements(coalesce(v.selection -> 'lines', '[]'::jsonb)) l
        where coalesce((l ->> 'subVat')::boolean, false)
      ), 0) * v.vat_percent / 100, 2);
    end if;
    insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule)
    values (q.organization_id, s.subcontractor_id, v_id, left(s.name_ar || ' — ' || v_number, 1000), 'lump', greatest(coalesce(v_cost, 0), 0), 'progress');
  end if;
  return v_id;
end;
$$;

revoke all on function private.create_order(uuid) from public, anon, authenticated;
