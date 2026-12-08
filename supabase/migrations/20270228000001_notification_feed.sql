-- Staff notifications name the project next to its number (owner, Dec 2026: «اصلحها» — one client,
-- two projects). The notification keeps only the document's number; its project's name is read when
-- it is shown or sent, by ONE rule for the bell, push and WhatsApp:
--   C- (contract) → its title · Q- (quote) → its title · AD- (additional works) / PO- (purchase)
--   → their contract's title · a maintenance request → its contract (params.contract);
-- and only for a recipient who may see it NOW: a project he can access (private.member_can_access)
-- with quotes.view, finance.view or projects.view (the pages that show the name); a quote with
-- quotes.view. Otherwise the number alone — the same on every channel.
create or replace function private.notification_project(p_org uuid, p_user uuid, p_kind text, p_params jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_doc text := case when p_kind = 'maintenance_request' then p_params ->> 'contract' else p_params ->> 'number' end;
  v_contract uuid;
  v_title text;
  v_perms text[];
begin
  if v_doc is null or p_user is null then return null; end if;
  if v_doc like 'Q-%' then
    select q.title into v_title from public.quotes q where q.organization_id = p_org and q.number = v_doc;
    if v_title is null then return null; end if;
    v_perms := private.member_permissions(p_org, p_user);
    if not ('quotes.view' = any (coalesce(v_perms, '{}'))) then return null; end if;
    return nullif(btrim(v_title), '');
  end if;
  if v_doc like 'C-%' then
    select c.id, c.title into v_contract, v_title from public.contracts c where c.organization_id = p_org and c.number = v_doc;
  elsif v_doc like 'AD-%' then
    select c.id, c.title into v_contract, v_title from public.addenda a join public.contracts c on c.id = a.contract_id where a.organization_id = p_org and a.number = v_doc;
  elsif v_doc like 'PO-%' then
    select c.id, c.title into v_contract, v_title from public.purchases p join public.contracts c on c.id = p.contract_id where p.organization_id = p_org and p.number = v_doc;
  else
    return null;
  end if;
  if v_title is null or btrim(v_title) = '' then return null; end if;
  v_perms := private.member_permissions(p_org, p_user);
  if not (coalesce(v_perms, '{}') && array['quotes.view', 'finance.view', 'projects.view']) then return null; end if;
  if not private.member_can_access(p_org, p_user, v_contract) then return null; end if;
  return btrim(v_title);
end;
$$;
revoke all on function private.notification_project(uuid, uuid, text, jsonb) from public, anon, authenticated;

-- The bell in one call: the caller's latest notifications (index notifications_user_idx) with their
-- project + the unread count.
create or replace function public.notification_feed(p_org uuid, p_limit int default 20)
returns table (id uuid, kind text, params jsonb, link text, read_at timestamptz, created_at timestamptz, project text, unread bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_unread bigint;
begin
  if v_user is null or not private.is_member(p_org) then return; end if;
  select count(*) into v_unread from public.notifications u where u.user_id = v_user and u.organization_id = p_org and u.read_at is null;
  return query
    select l.id, l.kind::text, l.params, l.link, l.read_at, l.created_at,
      private.notification_project(p_org, v_user, l.kind::text, l.params), v_unread
    from (
      select n.id, n.kind, n.params, n.link, n.read_at, n.created_at from public.notifications n
      where n.user_id = v_user and n.organization_id = p_org
      order by n.created_at desc
      limit least(greatest(coalesce(p_limit, 20), 1), 50)
    ) l
    order by l.created_at desc;
end;
$$;
revoke all on function public.notification_feed(uuid, int) from public, anon;
grant execute on function public.notification_feed(uuid, int) to authenticated;

-- Push / WhatsApp senders (service role): the project of one notification, for its recipient.
create or replace function public.notification_project_of(p_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select private.notification_project(n.organization_id, n.user_id, n.kind::text, n.params) from public.notifications n where n.id = p_id
$$;
revoke all on function public.notification_project_of(uuid) from public, anon, authenticated;
grant execute on function public.notification_project_of(uuid) to service_role;
