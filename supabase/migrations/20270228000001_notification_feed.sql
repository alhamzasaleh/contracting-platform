-- Staff notifications name the project next to its number (owner, Dec 2026: «اصلحها» — one client,
-- two projects). The notification keeps only the document's number; its project's name is read when
-- it is shown or sent, by ONE rule for the bell, push and WhatsApp:
--   C- (contract) → its title · Q- (quote) → its title · AD- (additional works) / PO- (purchase)
--   → their contract's title · a maintenance request → its contract (params.contract).
-- A notification goes only to members who may see that project (private.notify), so its name is told
-- to the same people whatever the channel — nobody else's notifications, nothing outside the org.
create or replace function private.notification_project(p_org uuid, p_kind text, p_params jsonb)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with d as (select case when p_kind = 'maintenance_request' then p_params ->> 'contract' else p_params ->> 'number' end as doc)
  select nullif(btrim(coalesce(
    (select c.title from public.contracts c, d where d.doc like 'C-%' and c.organization_id = p_org and c.number = d.doc),
    (select q.title from public.quotes q, d where d.doc like 'Q-%' and q.organization_id = p_org and q.number = d.doc),
    (select c.title from public.addenda a join public.contracts c on c.id = a.contract_id, d where d.doc like 'AD-%' and a.organization_id = p_org and a.number = d.doc),
    (select c.title from public.purchases p join public.contracts c on c.id = p.contract_id, d where d.doc like 'PO-%' and p.organization_id = p_org and p.number = d.doc)
  )), '')
$$;
revoke all on function private.notification_project(uuid, text, jsonb) from public, anon, authenticated;

-- The bell in one call: the caller's latest notifications with their project + the unread count.
create or replace function public.notification_feed(p_org uuid, p_limit int default 20)
returns table (id uuid, kind text, params jsonb, link text, read_at timestamptz, created_at timestamptz, project text, unread bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select n.* from public.notifications n
    where n.user_id = auth.uid() and n.organization_id = p_org and private.is_member(p_org)
  ), latest as (
    select m.* from mine m order by m.created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 50)
  )
  select l.id, l.kind::text, l.params, l.link, l.read_at, l.created_at,
    private.notification_project(p_org, l.kind::text, l.params),
    (select count(*) from mine u where u.read_at is null)
  from latest l
  order by l.created_at desc
$$;
revoke all on function public.notification_feed(uuid, int) from public, anon;
grant execute on function public.notification_feed(uuid, int) to authenticated;

-- Push / WhatsApp senders (service role): the project of one notification.
create or replace function public.notification_project_of(p_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select private.notification_project(n.organization_id, n.kind::text, n.params) from public.notifications n where n.id = p_id
$$;
revoke all on function public.notification_project_of(uuid) from public, anon, authenticated;
grant execute on function public.notification_project_of(uuid) to service_role;
