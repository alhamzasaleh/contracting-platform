-- Owner report (Dec 2026, PO-2026-001): the quote priced Jotun's exterior primer, the invoice was
-- Al-Jazeera «MAX PRIMER 16.2L». Linking the invoice line to the bill-of-quantities line saved it as
-- Jotun. A purchase line now keeps what was really bought and names the list line it stands for:
-- plan_product_id = the quoted product (catalogue) this substitute covers. Nullable, nothing else changes.
alter table public.purchase_lines
  add column if not exists plan_product_id uuid references public.products (id) on delete set null,
  -- the list line's pack size (one product, two sizes: 18 L and 4 L) — only with a product
  add column if not exists plan_size numeric(12,4) check (plan_size > 0),
  add constraint purchase_lines_plan_size_with_product check (plan_size is null or plan_product_id is not null);

-- the product must be this organization's, and only a material line stands for a list line
create or replace function private.check_purchase_plan_product()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.plan_product_id is null then
    return new;
  end if;
  if new.kind <> 'material' then
    raise exception 'only a material line stands for a list line' using errcode = '22023';
  end if;
  if not exists (select 1 from public.products p where p.id = new.plan_product_id and p.organization_id = new.organization_id) then
    raise exception 'plan product not found' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.check_purchase_plan_product() from public;

create trigger purchase_lines_plan_product before insert or update of plan_product_id, kind, organization_id on public.purchase_lines
  for each row execute function private.check_purchase_plan_product();

-- Owner (Dec 2026): suppliers sell studs and runners in two widths (48 / 75 mm) and every profile in
-- several steel gauges — each is its own material. The web width joins the line's specs (identification
-- only; pricing doesn't use it). Nullable, nothing else changes.
alter table public.equivalence_groups
  add column if not exists width_mm numeric(6, 1) check (width_mm >= 10 and width_mm <= 300);
