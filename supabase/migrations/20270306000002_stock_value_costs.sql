-- Stock value is the company's (Saleh, Dec 2026): a member without costs.view — the field supervisor —
-- sees stock quantities, never their value or cost, general stock included. The movements' cost column
-- is no longer selectable by users; costs.view reads it through public.inventory_move_costs().

revoke select on public.inventory_movements from authenticated;
grant select (id, organization_id, item_id, contract_id, kind, quantity, purchase_line_id, transfer_group, note, created_at, created_by)
  on public.inventory_movements to authenticated;

create or replace function public.inventory_move_costs(p_org uuid)
returns table (id uuid, item_id uuid, contract_id uuid, quantity numeric, unit_cost numeric, plan_product_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.item_id, m.contract_id, m.quantity, m.unit_cost, l.plan_product_id
  from public.inventory_movements m
  left join public.purchase_lines l on l.id = m.purchase_line_id
  where m.organization_id = p_org
    and private.has_permission(p_org, 'costs.view')
    and private.has_permission(p_org, 'purchases.view')
    and (m.contract_id is null or private.can_access_contract(p_org, m.contract_id));
$$;
revoke all on function public.inventory_move_costs(uuid) from public, anon;
grant execute on function public.inventory_move_costs(uuid) to authenticated, service_role;
