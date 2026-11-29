-- =============================================================================
-- Supplier prices, batch 2 (owner, Nov 2026): price alerts + prices taken from invoices.
--   * pricing_settings: price_rise_percent (10), price_drop_percent (5), price_stale_days (90)
--   * notification kinds: price_rise · price_drop · price_stale · quote_price_rise (costs.view)
--   * after a new price: a rise against that supplier's previous price, a price clearly below the
--     preferred supplier's / the usual price, open quotes costed lower than the new price
--   * public.run_price_reminders() (service role, daily cron): prices not updated for N days
--   * one invoice price per purchase and pack (an invoice is applied once)
-- Prices compare WITH VAT while the company has no VAT number, before VAT once it has one.
-- Non-destructive.
-- =============================================================================

alter table public.pricing_settings
  add column price_rise_percent numeric(5, 2) not null default 10 check (price_rise_percent between 0 and 100),
  add column price_drop_percent numeric(5, 2) not null default 5 check (price_drop_percent between 0 and 100),
  add column price_stale_days int not null default 90 check (price_stale_days between 7 and 730);

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise'));

-- an invoice updates a pack's price once
create unique index product_prices_invoice_once on public.product_prices (purchase_id, pack_id)
  where source_kind = 'invoice';

-- the price compared: before VAT once the company is VAT-registered, else what it costs us
create or replace function private.price_cmp(p_org uuid, p_gross numeric, p_net numeric)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when coalesce(nullif(btrim(o.vat_number), ''), null) is not null then p_net else p_gross end
  from public.organizations o where o.id = p_org
$$;
revoke all on function private.price_cmp(uuid, numeric, numeric) from public, anon, authenticated;

create or replace function private.price_alerts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_set public.pricing_settings;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_new numeric;
  v_prev numeric;
  v_pref uuid;
  v_ref numeric;
  v_avg numeric;
  v_line text;
  v_number text;
  v_size numeric;
  v_unit text;
  v_supplier text;
  v_params jsonb;
  v_link text;
  q record;
begin
  if new.pack_id is null or new.effective_from > v_today then
    return null;
  end if;
  select * into v_set from public.pricing_settings where organization_id = new.organization_id;
  v_set.price_rise_percent := coalesce(v_set.price_rise_percent, 10);
  v_set.price_drop_percent := coalesce(v_set.price_drop_percent, 5);
  v_new := private.price_cmp(new.organization_id, new.unit_price, new.price_net);

  select coalesce(g.name, p.name) || coalesce(' — ' || b.name, ''), g.number, k.size, coalesce(g.purchase_unit, p.purchase_unit)
    into v_line, v_number, v_size, v_unit
  from public.product_packs k
  join public.products p on p.id = k.product_id
  left join public.equivalence_groups g on g.id = p.equivalence_group_id
  left join public.brands b on b.id = p.brand_id
  where k.id = new.pack_id;
  select s.name into v_supplier from public.suppliers s where s.id = new.supplier_id;
  v_link := case when v_number is not null then '/catalogue/products/' || v_number else '/catalogue/products' end;
  v_params := jsonb_build_object('material', v_line, 'size', v_size, 'unit', v_unit, 'supplier', v_supplier, 'to', round(v_new, 2));

  -- 1. a rise against the same supplier's previous price
  if new.supplier_id is not null then
    select private.price_cmp(new.organization_id, pp.unit_price, pp.price_net) into v_prev
    from public.product_prices pp
    where pp.pack_id = new.pack_id and pp.supplier_id = new.supplier_id and pp.id <> new.id
      and (pp.effective_from, pp.created_at) <= (new.effective_from, new.created_at)
    order by pp.effective_from desc, pp.created_at desc
    limit 1;
    if v_prev > 0 and v_new >= v_prev * (1 + v_set.price_rise_percent / 100) then
      perform private.notify(new.organization_id, 'costs.view', 'price_rise',
        v_params || jsonb_build_object('from', round(v_prev, 2), 'percent', round((v_new - v_prev) / v_prev * 100, 1)),
        v_link, 'price_rise:' || new.id);
    end if;
  end if;

  -- 2. clearly cheaper than the preferred supplier, or than the usual price (12-month average)
  if new.supplier_id is not null then
    select ps.supplier_id into v_pref from public.pack_preferred_suppliers ps where ps.pack_id = new.pack_id;
    if v_pref is not null and v_pref <> new.supplier_id then
      select private.price_cmp(new.organization_id, c.unit_price, c.price_net) into v_ref
      from public.product_current_prices c where c.pack_id = new.pack_id and c.supplier_id = v_pref;
    end if;
    if v_ref > 0 and v_new <= v_ref * (1 - v_set.price_drop_percent / 100) then
      perform private.notify(new.organization_id, 'costs.view', 'price_drop',
        v_params || jsonb_build_object('from', round(v_ref, 2), 'percent', round((v_ref - v_new) / v_ref * 100, 1), 'basis', 'preferred'),
        v_link, 'price_drop:' || new.id);
    else
      select avg(private.price_cmp(new.organization_id, pp.unit_price, pp.price_net)) into v_avg
      from public.product_prices pp
      where pp.pack_id = new.pack_id and pp.id <> new.id and pp.supplier_id is not null
        and pp.effective_from > v_today - 365;
      if v_avg > 0 and v_new <= v_avg * (1 - v_set.price_drop_percent / 100) then
        perform private.notify(new.organization_id, 'costs.view', 'price_drop',
          v_params || jsonb_build_object('from', round(v_avg, 2), 'percent', round((v_avg - v_new) / v_avg * 100, 1), 'basis', 'usual'),
          v_link, 'price_drop:' || new.id);
      end if;
    end if;
  end if;

  -- 3. open quotes that costed this product lower than the new price (per litre / kg / piece of the pack)
  for q in
    select qu.id, qu.number, it.cost / nullif(vol.volume, 0) as unit_cost
    from public.quotes qu
    join public.quote_versions v on v.quote_id = qu.id and v.version = qu.current_version
    join public.quote_version_costs c on c.quote_version_id = v.id
    cross join lateral jsonb_array_elements(c.purchase_list) as x (it_json)
    cross join lateral (select (x.it_json ->> 'cost')::numeric as cost) it
    cross join lateral (
      select sum((pk ->> 'size')::numeric * (pk ->> 'count')::numeric) as volume
      from jsonb_array_elements(coalesce(x.it_json -> 'packs', '[]'::jsonb)) pk
    ) vol
    where qu.organization_id = new.organization_id
      and qu.status in ('draft', 'pending_approval', 'issued', 'accepted')
      and not exists (select 1 from public.contracts k where k.quote_id = qu.id and k.status = 'accepted')
      and x.it_json ->> 'productId' = new.product_id::text
      and exists (select 1 from jsonb_array_elements(coalesce(x.it_json -> 'packs', '[]'::jsonb)) pk
                  where (pk ->> 'size')::numeric = v_size and (pk ->> 'count')::numeric > 0)
  loop
    if q.unit_cost > 0 and v_size > 0
       and v_new / v_size >= q.unit_cost * (1 + v_set.price_rise_percent / 100) then
      perform private.notify(new.organization_id, 'costs.view', 'quote_price_rise',
        v_params || jsonb_build_object('number', q.number, 'from', round(q.unit_cost * v_size, 2),
                                       'percent', round((v_new / v_size - q.unit_cost) / q.unit_cost * 100, 1)),
        '/quotations/' || q.number, 'quote_price_rise:' || q.id || ':' || new.pack_id || ':' || v_today, null, 'quotes.view');
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function private.price_alerts() from public, anon, authenticated;
create trigger product_prices_alerts after insert on public.product_prices
  for each row execute function private.price_alerts();

-- Daily: packs whose every supplier's price is older than price_stale_days — one notice per
-- organization per month with how many (the material page lists them).
create or replace function public.run_price_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  o record;
  v_count int;
  v_sent int := 0;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  for o in select ps.organization_id, ps.price_stale_days from public.pricing_settings ps loop
    select count(*) into v_count
    from (
      select pp.pack_id
      from public.product_prices pp
      join public.product_packs k on k.id = pp.pack_id
      where pp.organization_id = o.organization_id
      group by pp.pack_id
      having max(pp.effective_from) < v_today - o.price_stale_days
    ) s;
    if v_count > 0 then
      perform private.notify(o.organization_id, 'costs.view', 'price_stale',
        jsonb_build_object('count', v_count, 'days', o.price_stale_days),
        '/catalogue/products?stale=1', 'price_stale:' || to_char(v_today, 'YYYY-MM'));
      v_sent := v_sent + 1;
    end if;
  end loop;
  return v_sent;
end;
$$;
revoke all on function public.run_price_reminders() from public, anon, authenticated;
grant execute on function public.run_price_reminders() to service_role;
