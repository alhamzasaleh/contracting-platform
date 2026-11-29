-- =============================================================================
-- Linked-pages batch 1 (owner, Nov 2026): a notification opens the page that explains it, for
-- each recipient by what he may open (the same rule as projectHref() in the app):
--   payment_received / payment_late → /contracts/<C>#payments (quotes.view), else
--     /projects/<C> (projects.view), else /reports (the recipients' finance.view)
--   project_over_budget / project_losing → /projects/<C> (its cost card, projects.view), else
--     /purchases/costs (needs purchases.view as well), else no link
--   agreement_review → /purchases/subcontractors (purchases.view), else the contract / project
-- Non-destructive: private.notify keeps its signature.
-- =============================================================================

create or replace function private.member_link(p_org uuid, p_user uuid, p_kind text, p_link text, p_contract uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_perms text[] := private.member_permissions(p_org, p_user);
  v_number text;
  v_project text;
begin
  if p_contract is null or p_kind not in ('payment_received', 'payment_late', 'project_over_budget', 'project_losing', 'agreement_review') then
    return p_link;
  end if;
  select c.number into v_number from public.contracts c where c.id = p_contract and c.organization_id = p_org;
  if v_number is null then
    return p_link;
  end if;
  -- the project page reads its contract: projects.view with quotes.view or finance.view (contracts RLS)
  v_project := case
    when 'quotes.view' = any (v_perms) then '/contracts/' || v_number
    when 'projects.view' = any (v_perms) and 'finance.view' = any (v_perms) then '/projects/' || v_number
  end;
  if p_kind in ('payment_received', 'payment_late') then
    return case
      when 'quotes.view' = any (v_perms) then '/contracts/' || v_number || '#payments'
      when 'projects.view' = any (v_perms) then '/projects/' || v_number
      else p_link
    end;
  elsif p_kind in ('project_over_budget', 'project_losing') then
    return case
      when 'projects.view' = any (v_perms) and ('quotes.view' = any (v_perms) or 'finance.view' = any (v_perms)) then '/projects/' || v_number
      when 'purchases.view' = any (v_perms) then p_link
      else null
    end;
  else -- agreement_review
    return case when 'purchases.view' = any (v_perms) then p_link else v_project end;
  end if;
end;
$$;
revoke all on function private.member_link(uuid, uuid, text, text, uuid) from public, anon, authenticated;

create or replace function private.notify(p_org uuid, p_permission text, p_kind text, p_params jsonb, p_link text, p_dedupe text default null, p_contract uuid default null,
                                          p_also_permission text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m record;
  v_id uuid;
  v_pref public.notification_preferences;
  v_phone text;
  v_contract uuid := coalesce(p_contract, private.link_contract(p_org, p_link));
begin
  for m in select ms.user_id from public.memberships ms
           where ms.organization_id = p_org and ms.status = 'active' loop
    if not (p_permission = any (private.member_permissions(p_org, m.user_id)))
       or (p_also_permission is not null and not (p_also_permission = any (private.member_permissions(p_org, m.user_id)))) then
      continue;
    end if;
    if v_contract is not null and not private.member_can_access(p_org, m.user_id, v_contract) then
      continue;
    end if;
    select * into v_pref from public.notification_preferences where organization_id = p_org and user_id = m.user_id and kind = p_kind;
    if v_pref.kind is null or v_pref.in_app then
      insert into public.notifications (organization_id, user_id, kind, params, link, dedupe_key)
      values (p_org, m.user_id, p_kind, coalesce(p_params, '{}'::jsonb), private.member_link(p_org, m.user_id, p_kind, p_link, v_contract), p_dedupe)
      on conflict (user_id, dedupe_key) do nothing
      returning id into v_id;
    else
      v_id := null;
    end if;
    if v_id is null then
      continue;
    end if;
    if v_pref.whatsapp then
      select p.phone into v_phone from public.profiles p where p.id = m.user_id;
      if v_phone ~ '^[0-9]{8,15}$' then
        insert into public.notification_deliveries (notification_id, organization_id, phone) values (v_id, p_org, v_phone);
      end if;
    end if;
    if (v_pref.kind is null or v_pref.push)
       and exists (select 1 from public.push_subscriptions s where s.user_id = m.user_id and s.organization_id = p_org) then
      insert into public.notification_deliveries (notification_id, organization_id, channel, user_id) values (v_id, p_org, 'push', m.user_id);
    end if;
  end loop;
end;
$$;
revoke all on function private.notify(uuid, text, text, jsonb, text, text, uuid, text) from public;
