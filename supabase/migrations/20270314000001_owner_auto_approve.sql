-- A quote the owner saves himself needs no approval from him (owner, Dec 2026): its margin /
-- discount approvals are stored approved under his name and time (details.auto = true), so the
-- quote can be issued at once and nobody is notified. Anyone else — even a member who may decide
-- approvals — still raises them for the owner. Only quote approvals; purchases and additional
-- works keep their own flow.

create or replace function private.approval_owner_auto()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  -- users never write the decision on insert, nor mark a request automatic themselves
  new.details := coalesce(new.details, '{}'::jsonb) - 'auto';
  new.decided_by := null;
  new.decided_at := null;
  if new.status = 'pending' and new.entity = 'quote' and new.kind in ('quote_margin', 'quote_discount')
     and private.is_owner(new.organization_id) then
    new.status := 'approved';
    new.decided_by := auth.uid();
    new.decided_at := now();
    new.details := new.details || '{"auto": true}'::jsonb;
  end if;
  return new;
end;
$$;
grant execute on function private.approval_owner_auto() to authenticated, service_role;

create trigger approvals_owner_auto before insert on public.approvals
  for each row execute function private.approval_owner_auto();

-- the insert policy's check runs after the trigger: a pending request, or the owner's own automatic one
drop policy approvals_insert on public.approvals;
create policy approvals_insert on public.approvals for insert to authenticated
  with check (
    (select private.has_permission(organization_id, 'quotes.manage'))
    and (
      status = 'pending'
      or (status = 'approved' and entity = 'quote' and kind in ('quote_margin', 'quote_discount')
          and (details ->> 'auto') = 'true' and decided_by = (select auth.uid())
          and (select private.is_owner(organization_id)))
    )
  );
