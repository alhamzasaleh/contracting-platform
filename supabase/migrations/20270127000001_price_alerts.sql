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

-- an invoice updates a pack's price once; each price taken from an invoice names its line
alter table public.product_prices add column purchase_line_id uuid references public.purchase_lines (id) on delete set null;
create unique index product_prices_invoice_once on public.product_prices (purchase_id, pack_id)
  where source_kind = 'invoice';

-- A price taken from an invoice: the purchase must be recorded and from the same supplier, its
-- line must belong to it, and the VAT is the invoice's own rate (not the supplier record's —
-- a supplier without a VAT number on file who charged VAT would otherwise be saved 15 % cheap).
create or replace function private.product_price_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  pu record;
begin
  if new.source_kind <> 'invoice' then
    if new.purchase_line_id is not null then
      raise exception 'only an invoice price names a purchase line' using errcode = '22023';
    end if;
    return new;
  end if;
  select p.status, p.supplier_id, p.subtotal, p.vat into pu from public.purchases p where p.id = new.purchase_id;
  if pu.status is distinct from 'recorded' or pu.supplier_id is distinct from new.supplier_id then
    raise exception 'invoice price needs a recorded purchase from that supplier' using errcode = '22023';
  end if;
  if new.purchase_line_id is not null
     and not exists (select 1 from public.purchase_lines l where l.id = new.purchase_line_id and l.purchase_id = new.purchase_id) then
    raise exception 'line of another purchase' using errcode = '22023';
  end if;
  -- runs after product_prices_vat (name order): redo the VAT split at the invoice's rate
  new.vat_percent := case when pu.vat > 0 and pu.subtotal > 0 then round(pu.vat / pu.subtotal * 100, 2) else 0 end;
  if new.vat_included then
    new.price_net := round(new.unit_price * 100 / (100 + new.vat_percent), 4);
  else
    new.unit_price := round(new.price_net * (100 + new.vat_percent) / 100, 4);
  end if;
  return new;
end;
$$;
revoke all on function private.product_price_invoice() from public, anon, authenticated;
create trigger product_prices_wz_invoice before insert on public.product_prices
  for each row execute function private.product_price_invoice();

-- the price compared: before VAT once the company is VAT-registered, else what it costs us
create or replace function private.price_cmp(p_org uuid, p_gross numeric, p_net numeric)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when nullif(btrim(o.vat_number), '') is not null then p_net else p_gross end
  from public.organizations o where o.id = p_org
$$;
revoke all on function private.price_cmp(uuid, numeric, numeric) from public, anon, authenticated;

-- The price pricing uses for a pack now — the same rule as pickPrice(): the preferred supplier's
-- (when active and priced), else the cheapest active supplier's; a price without a supplier counts
-- only while no supplier has priced the pack.
create or replace function private.pack_used_price(p_pack uuid, out supplier_id uuid, out price numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_pref uuid;
  v_any_supplier boolean;
begin
  select k.organization_id into v_org from public.product_packs k where k.id = p_pack;
  select ps.supplier_id into v_pref from public.pack_preferred_suppliers ps where ps.pack_id = p_pack;
  select exists (select 1 from public.product_current_prices c join public.suppliers s on s.id = c.supplier_id
                 where c.pack_id = p_pack and s.is_active) into v_any_supplier;
  if v_pref is not null then
    select c.supplier_id, private.price_cmp(v_org, c.unit_price, c.price_net) into supplier_id, price
    from public.product_current_prices c join public.suppliers s on s.id = c.supplier_id
    where c.pack_id = p_pack and c.supplier_id = v_pref and s.is_active;
    if price is not null then
      return;
    end if;
  end if;
  select c.supplier_id, private.price_cmp(v_org, c.unit_price, c.price_net) into supplier_id, price
  from public.product_current_prices c left join public.suppliers s on s.id = c.supplier_id
  where c.pack_id = p_pack
    and (case when v_any_supplier then s.is_active else c.supplier_id is null end)
  order by private.price_cmp(v_org, c.unit_price, c.price_net), c.effective_from desc
  limit 1;
end;
$$;
revoke all on function private.pack_used_price(uuid) from public, anon, authenticated;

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
  v_single boolean;
  v_used record;
  v_params jsonb;
  v_link text;
  q record;
begin
  if new.pack_id is null or new.effective_from > v_today then
    return null;
  end if;
  -- an older-dated price (an old invoice) is history, not today's price: no alert
  if exists (select 1 from public.product_prices pp
             where pp.pack_id = new.pack_id and pp.supplier_id is not distinct from new.supplier_id and pp.id <> new.id
               and (pp.effective_from, pp.created_at) > (new.effective_from, new.created_at)
               and pp.effective_from <= v_today) then
    return null;
  end if;
  -- a supplier the owner stopped is never used: his prices don't alert
  if new.supplier_id is not null and not exists (select 1 from public.suppliers s where s.id = new.supplier_id and s.is_active) then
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
  select count(*) = 1 into v_single from public.product_packs k where k.product_id = new.product_id;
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
        v_link, 'price_rise:' || new.id, null, 'catalogue.view');
    end if;
  end if;

  -- 2. clearly cheaper than the preferred supplier (when he is active and priced); without one,
  --    than the usual price = the 12 months' prices of active suppliers
  if new.supplier_id is not null then
    select ps.supplier_id into v_pref from public.pack_preferred_suppliers ps
    join public.suppliers s on s.id = ps.supplier_id and s.is_active
    where ps.pack_id = new.pack_id;
    if v_pref is not null and v_pref <> new.supplier_id then
      select private.price_cmp(new.organization_id, c.unit_price, c.price_net) into v_ref
      from public.product_current_prices c where c.pack_id = new.pack_id and c.supplier_id = v_pref;
    end if;
    if v_ref > 0 then
      if v_new <= v_ref * (1 - v_set.price_drop_percent / 100) then
        perform private.notify(new.organization_id, 'costs.view', 'price_drop',
          v_params || jsonb_build_object('from', round(v_ref, 2), 'percent', round((v_ref - v_new) / v_ref * 100, 1), 'basis', 'preferred'),
          v_link, 'price_drop:' || new.id, null, 'catalogue.view');
      end if;
    elsif v_pref is null then
      select avg(private.price_cmp(new.organization_id, pp.unit_price, pp.price_net)) into v_avg
      from public.product_prices pp
      join public.suppliers s on s.id = pp.supplier_id and s.is_active
      where pp.pack_id = new.pack_id and pp.id <> new.id
        and pp.effective_from > v_today - 365 and pp.effective_from <= v_today;
      if v_avg > 0 and v_new <= v_avg * (1 - v_set.price_drop_percent / 100) then
        perform private.notify(new.organization_id, 'costs.view', 'price_drop',
          v_params || jsonb_build_object('from', round(v_avg, 2), 'percent', round((v_avg - v_new) / v_avg * 100, 1), 'basis', 'usual'),
          v_link, 'price_drop:' || new.id, null, 'catalogue.view');
      end if;
    end if;
  end if;

  -- 3. open quotes priced on a lower price for this very pack — only when the new row IS the price
  --    pricing uses now. "Open" = no contract yet (a contract freezes the quote), versions = the
  --    current one and every offered option. The frozen price of the pack is the version's own:
  --    a packs line's price for that size, a bar line's price per bar of that length, a units line's
  --    price when the product has a single pack.
  select * into v_used from private.pack_used_price(new.pack_id);
  if v_used.price is not null and v_used.supplier_id is not distinct from new.supplier_id and v_used.price = v_new then
    for q in
      select distinct on (qu.id) qu.id, qu.number, fz.price
      from public.quotes qu
      join public.quote_versions v on v.quote_id = qu.id
        and (v.version = qu.current_version
             or exists (select 1 from jsonb_array_elements(coalesce(qu.options, '[]'::jsonb)) e where (e ->> 'version')::int = v.version))
      join public.quote_version_costs c on c.quote_version_id = v.id
      cross join lateral jsonb_array_elements(c.lines) as l (j)
      cross join lateral (
        select case l.j -> 'purchase' ->> 'kind'
          when 'packs' then (select (pk ->> 'price')::numeric from jsonb_array_elements(l.j -> 'purchase' -> 'packs') pk
                             where (pk ->> 'size')::numeric = v_size and (pk ->> 'count')::numeric > 0 limit 1)
          when 'bars' then case when (l.j -> 'purchase' ->> 'stockLength')::numeric = v_size then (l.j ->> 'unitPrice')::numeric end
          when 'units' then case when v_single then (l.j ->> 'unitPrice')::numeric end
        end as price
      ) fz
      where qu.organization_id = new.organization_id
        and qu.status in ('draft', 'pending_approval', 'issued', 'accepted')
        and not exists (select 1 from public.contracts k where k.quote_id = qu.id and k.status <> 'cancelled')
        and l.j ->> 'productId' = new.product_id::text
        and l.j ->> 'group' in ('material', 'hatch')
        and fz.price > 0
      order by qu.id, fz.price
    loop
      if v_new >= q.price * (1 + v_set.price_rise_percent / 100) then
        perform private.notify(new.organization_id, 'costs.view', 'quote_price_rise',
          v_params || jsonb_build_object('number', q.number, 'from', round(q.price, 2), 'percent', round((v_new - q.price) / q.price * 100, 1)),
          '/quotations/' || q.number, 'quote_price_rise:' || q.id || ':' || new.pack_id || ':' || v_today, null, 'quotes.view');
      end if;
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function private.price_alerts() from public, anon, authenticated;
create trigger product_prices_alerts after insert on public.product_prices
  for each row execute function private.price_alerts();

-- Daily: product LINES (the list's own unit) with a pack whose newest price in force — of an
-- active supplier, or without a supplier — is older than price_stale_days: one notice per
-- organization per month with how many (the same rule as the list filtered by ?stale=1).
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
    select count(distinct p.equivalence_group_id) into v_count
    from (
      select pp.pack_id
      from public.product_prices pp
      left join public.suppliers s on s.id = pp.supplier_id
      where pp.organization_id = o.organization_id and pp.effective_from <= v_today
        and (pp.supplier_id is null or s.is_active)
      group by pp.pack_id
      having max(pp.effective_from) < v_today - o.price_stale_days
    ) st
    join public.product_packs k on k.id = st.pack_id
    join public.products p on p.id = k.product_id
    where p.equivalence_group_id is not null;
    if v_count > 0 then
      perform private.notify(o.organization_id, 'costs.view', 'price_stale',
        jsonb_build_object('count', v_count, 'days', o.price_stale_days),
        '/catalogue/products?stale=1', 'price_stale:' || to_char(v_today, 'YYYY-MM'), null, 'catalogue.view');
      v_sent := v_sent + 1;
    end if;
  end loop;
  return v_sent;
end;
$$;
revoke all on function public.run_price_reminders() from public, anon, authenticated;
grant execute on function public.run_price_reminders() to service_role;
