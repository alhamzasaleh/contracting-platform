-- =============================================================================
-- Supplier prices, batch 1 (owner, Nov 2026).
--
-- Owner decisions:
--   1. every pack has prices per supplier (product_prices already held supplier + date and was
--      insert-only = a full history); each price now says whether it was entered with VAT,
--      keeps both values (before / after VAT), where it came from (typed, a purchase invoice,
--      a supplier's quote) and an optional note;
--   2. one preferred supplier per pack (pack_preferred_suppliers — costs.view only: which
--      supplier sells what is purchasing information); pricing uses the preferred supplier's
--      current price, else the cheapest;
--   3. the existing prices were entered WITH VAT; they stay as they are, without a supplier
--      (the owner links them later), and get their before-VAT value at 15 %;
--   4. technical specs as fields on the product line: board thickness / type / sheet size,
--      metal gauge (bar length already existed) — each thickness or size is its own line with
--      its own brands, packs and supplier prices;
--   5. a new permission to delete materials (catalogue.delete, owner by default): a brand row
--      whose stock was ever bought can't be deleted (hide it instead).
-- =============================================================================

-- 1. Permission -------------------------------------------------------------------------------
create or replace function private.all_permissions()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'settings.manage', 'members.manage', 'audit.view',
    'clients.view', 'clients.manage',
    'catalogue.view', 'catalogue.manage', 'catalogue.delete', 'costs.view',
    'quotes.view', 'quotes.manage',
    'projects.view', 'projects.manage',
    'schedule.view', 'schedule.manage',
    'purchases.view', 'purchases.manage',
    'finance.view', 'finance.manage',
    'approvals.decide', 'reports.view',
    'hr.view', 'hr.manage',
    'marketers.manage'
  ]::text[]
$$;

-- deleting catalogue rows needs the new permission (was catalogue.manage)
do $$
declare t text;
begin
  foreach t in array array['equivalence_groups', 'products', 'product_packs'] loop
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format($f$
      create policy %1$s_delete on public.%1$s for delete to authenticated
        using ((select private.has_permission(organization_id, 'catalogue.delete')));
    $f$, t);
  end loop;
end $$;

-- a brand a sent / accepted contract will buy from (its frozen purchase list names it)
create or replace function private.product_in_open_contract(p_product uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.contracts k
    join public.quote_versions v on v.quote_id = k.quote_id and v.version = k.quote_version
    join public.quote_version_costs c on c.quote_version_id = v.id
    where k.status in ('sent', 'accepted')
      and c.purchase_list @> jsonb_build_array(jsonb_build_object('productId', p_product::text))
  )
$$;
revoke all on function private.product_in_open_contract(uuid) from public, anon, authenticated;

-- a brand row whose stock was ever bought stays (its purchases and stock point at it), and so
-- does one a sent / accepted contract still has to buy
create or replace function private.guard_product_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.inventory_items i where i.product_id = old.id) then
    raise exception 'product has purchases' using errcode = '23503';
  end if;
  if private.product_in_open_contract(old.id) then
    raise exception 'product in a contract' using errcode = '23503';
  end if;
  return old;
end;
$$;

-- a pack keeps its price history once its product was bought (prices from invoices…)
create or replace function private.guard_pack_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.inventory_items i where i.product_id = old.product_id) then
    raise exception 'product has purchases' using errcode = '23503';
  end if;
  return old;
end;
$$;
drop trigger if exists product_packs_guard_delete on public.product_packs;
create trigger product_packs_guard_delete before delete on public.product_packs
  for each row execute function private.guard_pack_delete();
drop trigger if exists products_guard_delete on public.products;
create trigger products_guard_delete before delete on public.products
  for each row execute function private.guard_product_delete();

-- a product line goes with its brands (each checked above); deleting it alone would leave
-- brand rows unlinked, so it takes them along
create or replace function private.line_delete_brands()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.products p where p.equivalence_group_id = old.id;
  return old;
end;
$$;
drop trigger if exists equivalence_groups_delete_brands on public.equivalence_groups;
create trigger equivalence_groups_delete_brands before delete on public.equivalence_groups
  for each row execute function private.line_delete_brands();

-- 2. Prices: VAT, both values, source --------------------------------------------------------
alter table public.product_prices
  add column if not exists vat_included boolean not null default true,
  add column if not exists vat_percent numeric(5, 2) not null default 15 check (vat_percent >= 0 and vat_percent <= 100),
  add column if not exists price_net numeric(14, 4) check (price_net >= 0),
  add column if not exists source_kind text not null default 'manual' check (source_kind in ('manual', 'invoice', 'supplier_quote')),
  add column if not exists purchase_id uuid references public.purchases (id) on delete set null,
  add column if not exists document_path text check (char_length(document_path) <= 300),
  add column if not exists note text check (char_length(note) <= 500);

comment on column public.product_prices.unit_price is 'price WITH VAT (what the company pays while it has no VAT number)';
comment on column public.product_prices.price_net is 'price before VAT (set by the database from unit_price / vat_percent)';

-- the price is entered as typed (with or without VAT); the database keeps both:
-- unit_price = with VAT, price_net = before VAT
-- definer: the reference checks must see suppliers / purchases whatever the caller may read
create or replace function private.product_price_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- a supplier without a VAT number charges none: the price is the same before and after
  if new.supplier_id is not null
     and exists (select 1 from public.suppliers s where s.id = new.supplier_id and s.vat_number is null) then
    new.vat_percent := 0;
  end if;
  if new.vat_included then
    new.price_net := round(new.unit_price * 100 / (100 + new.vat_percent), 4);
  else
    new.price_net := new.unit_price;
    new.unit_price := round(new.unit_price * (100 + new.vat_percent) / 100, 4);
  end if;
  if new.source_kind = 'invoice' and new.purchase_id is null then
    raise exception 'invoice price needs its purchase' using errcode = '22023';
  end if;
  if new.purchase_id is not null
     and not exists (select 1 from public.purchases pu where pu.id = new.purchase_id and pu.organization_id = new.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new.supplier_id is not null
     and not exists (select 1 from public.suppliers s where s.id = new.supplier_id and s.organization_id = new.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new.pack_id is not null
     and not exists (select 1 from public.product_packs k where k.id = new.pack_id and k.product_id = new.product_id and k.organization_id = new.organization_id) then
    raise exception 'pack of another product' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists product_prices_vat on public.product_prices;
create trigger product_prices_vat before insert on public.product_prices
  for each row execute function private.product_price_vat();

-- existing prices were entered with VAT (owner): before-VAT value at 15 % — except a supplier
-- without a VAT number, who charges none
update public.product_prices pp
set vat_percent = 0
where pp.supplier_id is not null
  and exists (select 1 from public.suppliers s where s.id = pp.supplier_id and s.vat_number is null);
update public.product_prices
set price_net = round(unit_price * 100 / (100 + vat_percent), 4)
where price_net is null;
alter table public.product_prices alter column price_net set not null;


-- the current price per pack and supplier, with its details
drop view if exists public.product_current_prices;
create view public.product_current_prices
with (security_invoker = true) as
select distinct on (pp.product_id, pp.pack_id, pp.supplier_id)
  pp.id, pp.product_id, pp.pack_id, pp.supplier_id, pp.organization_id, pp.unit_price, pp.price_net,
  pp.vat_included, pp.vat_percent, pp.effective_from, pp.source_kind, pp.purchase_id, pp.created_at
from public.product_prices pp
where pp.effective_from <= (now() at time zone 'Asia/Riyadh')::date
order by pp.product_id, pp.pack_id, pp.supplier_id, pp.effective_from desc, pp.created_at desc;
revoke all on public.product_current_prices from anon;
grant select on public.product_current_prices to authenticated;

-- 3. Preferred supplier per pack (costs.view) -----------------------------------------------
create table public.pack_preferred_suppliers (
  pack_id uuid primary key references public.product_packs (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
create trigger pack_preferred_suppliers_created_by before insert on public.pack_preferred_suppliers for each row execute function private.set_created_by();
create trigger pack_preferred_suppliers_updated_at before update on public.pack_preferred_suppliers for each row execute function private.set_updated_at();

create or replace function private.check_pack_preferred()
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
create trigger pack_preferred_suppliers_check before insert or update on public.pack_preferred_suppliers
  for each row execute function private.check_pack_preferred();

alter table public.pack_preferred_suppliers enable row level security;
create policy pack_preferred_suppliers_select on public.pack_preferred_suppliers for select to authenticated
  using ((select private.has_permission(organization_id, 'costs.view')));
create policy pack_preferred_suppliers_insert on public.pack_preferred_suppliers for insert to authenticated
  with check ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
create policy pack_preferred_suppliers_update on public.pack_preferred_suppliers for update to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')))
  with check ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
create policy pack_preferred_suppliers_delete on public.pack_preferred_suppliers for delete to authenticated
  using ((select private.has_permission(organization_id, 'catalogue.manage')) and (select private.has_permission(organization_id, 'costs.view')));
revoke all on public.pack_preferred_suppliers from anon;
grant select, insert, update, delete on public.pack_preferred_suppliers to authenticated;
select private.enable_audit('public.pack_preferred_suppliers');

-- 4. Technical specs on the product line ------------------------------------------------------
alter table public.equivalence_groups
  add column if not exists thickness_mm numeric(6, 2) check (thickness_mm > 0 and thickness_mm <= 100),
  add column if not exists gauge_mm numeric(5, 2) check (gauge_mm > 0 and gauge_mm <= 10),
  add column if not exists board_type text check (board_type in ('normal', 'moisture', 'fire')),
  add column if not exists sheet_size text check (sheet_size ~ '^[0-9]{2,3}x[0-9]{2,3}$');

-- board lines (also the seed's) take their type from their role and their thickness from their name
-- when not given
create or replace function private.line_spec_defaults()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.board_type is null and new.role in ('board_normal', 'board_moisture', 'board_fire') then
    new.board_type := case new.role when 'board_normal' then 'normal' when 'board_moisture' then 'moisture' else 'fire' end;
  end if;
  if new.thickness_mm is null and new.category = 'gypsum_board' and new.name ~ '[0-9]+(\.[0-9]+)?\s*(مم|mm)' then
    new.thickness_mm := (regexp_match(new.name, '([0-9]+(?:\.[0-9]+)?)\s*(?:مم|mm)'))[1]::numeric;
  end if;
  return new;
end;
$$;
drop trigger if exists equivalence_groups_spec_defaults on public.equivalence_groups;
create trigger equivalence_groups_spec_defaults before insert on public.equivalence_groups
  for each row execute function private.line_spec_defaults();

-- the seeded board lines say their type in their role; their thickness was in the name only
update public.equivalence_groups g
set board_type = case g.role when 'board_normal' then 'normal' when 'board_moisture' then 'moisture' when 'board_fire' then 'fire' end
where g.role in ('board_normal', 'board_moisture', 'board_fire') and g.board_type is null;
update public.equivalence_groups g
set thickness_mm = (regexp_match(g.name, '([0-9]+(?:\.[0-9]+)?)\s*(?:مم|mm)'))[1]::numeric
where g.category = 'gypsum_board' and g.thickness_mm is null and g.name ~ '[0-9]+(\.[0-9]+)?\s*(مم|mm)';

-- 5. Readable numbers for the material and supplier pages (MT-, SU-) ----------------------
create or replace function private.document_prefix(p_doc_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_doc_type
    when 'client' then 'CL'
    when 'request' then 'R'
    when 'survey' then 'SV'
    when 'quote' then 'Q'
    when 'contract' then 'C'
    when 'project' then 'P'
    when 'purchase' then 'PO'
    when 'invoice' then 'INV'
    when 'addendum' then 'AD'
    when 'maintenance' then 'MR'
    when 'receipt' then 'RV'
    when 'marketer' then 'MK'
    when 'payment_voucher' then 'PV'
    when 'measurement' then 'MS'
    when 'credit_note' then 'CN'
    when 'subcontractor' then 'SC'
    when 'sub_payment' then 'SP'
    when 'material' then 'MT'
    when 'supplier' then 'SU'
  end
$$;

alter table public.equivalence_groups add column if not exists number text;
alter table public.suppliers add column if not exists number text;
do $$
declare r record;
begin
  for r in select id, organization_id from public.equivalence_groups where number is null order by created_at, id loop
    update public.equivalence_groups set number = private.next_document_number(r.organization_id, 'material') where id = r.id;
  end loop;
  for r in select id, organization_id from public.suppliers where number is null order by created_at, id loop
    update public.suppliers set number = private.next_document_number(r.organization_id, 'supplier') where id = r.id;
  end loop;
end $$;
alter table public.equivalence_groups alter column number set not null;
alter table public.suppliers alter column number set not null;
alter table public.equivalence_groups add constraint equivalence_groups_org_number_key unique (organization_id, number);
alter table public.suppliers add constraint suppliers_org_number_key unique (organization_id, number);
create trigger equivalence_groups_a_guard_number before insert on public.equivalence_groups
  for each row execute function private.guard_sub_numbers();
create trigger suppliers_a_guard_number before insert on public.suppliers
  for each row execute function private.guard_sub_numbers();
create trigger equivalence_groups_number before insert on public.equivalence_groups
  for each row execute function private.assign_document_number('material');
create trigger suppliers_number before insert on public.suppliers
  for each row execute function private.assign_document_number('supplier');
create trigger equivalence_groups_lock_number before update of number on public.equivalence_groups
  for each row execute function private.lock_number();
create trigger suppliers_lock_number before update of number on public.suppliers
  for each row execute function private.lock_number();
