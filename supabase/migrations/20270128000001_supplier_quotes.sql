-- =============================================================================
-- Supplier prices, batch 3 (owner, Nov 2026): supplier price quotes read by AI.
--   * product_prices.valid_until — how long a supplier's quote holds (supplier_quote only)
--   * a supplier_quote price names its supplier; its document lives in the private bucket
--     supplier-docs (<org>/<uuid>.<ext>, costs.view reads, catalogue.manage + costs.view uploads)
--   * supplier_aliases — the supplier's own name for a pack («جوتن فينو 18»), remembered once
--     the owner links it, so the next quote matches by itself (costs.view; catalogue.manage writes)
--   * the monthly old-prices reminder also counts a pack whose newest price is an expired quote
-- Non-destructive.
-- =============================================================================

alter table public.product_prices add column valid_until date;
alter table public.product_prices add constraint product_prices_valid_until_check
  check (valid_until is null or (source_kind = 'supplier_quote' and valid_until >= effective_from));

create or replace function private.product_price_quote()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.source_kind = 'supplier_quote' and new.supplier_id is null then
    raise exception 'a supplier quote names its supplier' using errcode = '22023';
  end if;
  if new.document_path is not null
     and (new.source_kind <> 'supplier_quote' or split_part(new.document_path, '/', 1) <> new.organization_id::text
          or new.document_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$') then
    raise exception 'bad document path' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.product_price_quote() from public, anon, authenticated;
create trigger product_prices_wy_quote before insert on public.product_prices
  for each row execute function private.product_price_quote();

-- the current price per pack and supplier, now with its quote's validity and document
create or replace view public.product_current_prices
with (security_invoker = true) as
select distinct on (pp.product_id, pp.pack_id, pp.supplier_id)
  pp.id, pp.product_id, pp.pack_id, pp.supplier_id, pp.organization_id, pp.unit_price, pp.price_net,
  pp.vat_included, pp.vat_percent, pp.effective_from, pp.source_kind, pp.purchase_id, pp.created_at,
  pp.valid_until, pp.document_path
from public.product_prices pp
where pp.effective_from <= (now() at time zone 'Asia/Riyadh')::date
order by pp.product_id, pp.pack_id, pp.supplier_id, pp.effective_from desc, pp.created_at desc;
revoke all on public.product_current_prices from anon;
grant select on public.product_current_prices to authenticated;

-- Private bucket for supplier quotes: <org id>/<file>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('supplier-docs', 'supplier-docs', false, 10485760,
        array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;
create policy supplier_docs_select on storage.objects
  for select to authenticated
  using (bucket_id = 'supplier-docs' and (select private.has_permission(private.storage_object_org(name), 'costs.view')));
create policy supplier_docs_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'supplier-docs'
              and (select private.has_permission(private.storage_object_org(name), 'catalogue.manage'))
              and (select private.has_permission(private.storage_object_org(name), 'costs.view')));

-- The supplier's own names for our packs ------------------------------------------------------
create table public.supplier_aliases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  alias text not null check (length(btrim(alias)) between 1 and 300),
  alias_key text not null check (length(alias_key) between 1 and 300),
  pack_id uuid not null references public.product_packs (id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (supplier_id, alias_key)
);
create index supplier_aliases_pack on public.supplier_aliases (pack_id);
create trigger supplier_aliases_created_by before insert on public.supplier_aliases for each row execute function private.set_created_by();
create trigger supplier_aliases_updated_at before update on public.supplier_aliases for each row execute function private.set_updated_at();

create or replace function private.check_supplier_alias()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.product_packs k where k.id = new.pack_id and k.organization_id = new.organization_id)
     or not exists (select 1 from public.suppliers s where s.id = new.supplier_id and s.organization_id = new.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.check_supplier_alias() from public, anon, authenticated;
create trigger supplier_aliases_check before insert or update on public.supplier_aliases
  for each row execute function private.check_supplier_alias();

alter table public.supplier_aliases enable row level security;
create policy supplier_aliases_select on public.supplier_aliases for select to authenticated
  using ((select private.has_permission(organization_id, 'costs.view')));
create policy supplier_aliases_insert on public.supplier_aliases for insert to authenticated
  with check ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
create policy supplier_aliases_update on public.supplier_aliases for update to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')))
  with check ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
create policy supplier_aliases_delete on public.supplier_aliases for delete to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
revoke all on public.supplier_aliases from anon;
grant select, insert, update, delete on public.supplier_aliases to authenticated;
grant all on public.supplier_aliases to service_role;
select private.enable_audit('public.supplier_aliases');

-- Monthly reminder: a pack is "old" when its newest price in force (active supplier, or none) is
-- older than price_stale_days, or is a supplier quote whose validity has ended.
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
      select distinct on (pp.pack_id) pp.pack_id, pp.effective_from, pp.valid_until
      from public.product_prices pp
      left join public.suppliers s on s.id = pp.supplier_id
      where pp.organization_id = o.organization_id and pp.effective_from <= v_today
        and (pp.supplier_id is null or s.is_active)
      order by pp.pack_id, pp.effective_from desc, pp.created_at desc
    ) st
    join public.product_packs k on k.id = st.pack_id
    join public.products p on p.id = k.product_id
    where p.equivalence_group_id is not null
      and (st.effective_from < v_today - o.price_stale_days or st.valid_until < v_today);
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
