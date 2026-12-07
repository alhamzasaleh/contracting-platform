-- One page per client (owner, Dec 2026, choice «ب»): /c/<CL-…>/<token> lists every project of his
-- that was sent to him (quotes and contracts, each through its own client-page link) and opens each
-- project's own page with the SAME token. The page token is only another key to those links: a
-- project whose link was never issued, was revoked or expired, or belongs to another client never
-- opens with it. One page link per client: a new one revokes the older; 365 days; revocable.

create table public.client_page_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  first_seen_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);
create index client_page_links_client_idx on public.client_page_links (client_id, created_at desc);
create trigger client_page_links_created_by before insert on public.client_page_links
  for each row execute function private.set_created_by();
select private.enable_audit('public.client_page_links');
alter table public.client_page_links enable row level security;
create policy client_page_links_select on public.client_page_links for select to authenticated
  using ((select private.has_permission(organization_id, 'quotes.view')));
revoke all on public.client_page_links from anon, authenticated;
grant select on public.client_page_links to authenticated;
grant all on public.client_page_links to service_role;

-- the client's page opens every project of his, also future ones: only staff who manage quotes and
-- see EVERY project (owner or project scope «all») issue / revoke it
create or replace function private.client_page_allowed(p_client public.clients)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_client.id is not null
    and private.has_permission(p_client.organization_id, 'quotes.manage')
    and private.sees_every_project(p_client.organization_id)
$$;
revoke all on function private.client_page_allowed(public.clients) from public, anon, authenticated;

-- for the client's file: may this user issue / stop his page link?
create or replace function public.client_page_allowed_for(p_client uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.client_page_allowed(cl), false) from public.clients cl where cl.id = p_client
$$;
revoke all on function public.client_page_allowed_for(uuid) from public, anon;
grant execute on function public.client_page_allowed_for(uuid) to authenticated;

create or replace function public.issue_client_page_link(p_client uuid, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  cl public.clients;
  v_id uuid;
begin
  select * into cl from public.clients where id = p_client for update;
  if not coalesce(private.client_page_allowed(cl), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid link' using errcode = '22023';
  end if;
  insert into public.client_page_links (organization_id, client_id, token_hash, expires_at)
  values (cl.organization_id, cl.id, p_token_hash, now() + interval '365 days')
  returning id into v_id;
  update public.client_page_links set revoked_at = now() where client_id = cl.id and revoked_at is null and id <> v_id;
  return v_id;
end;
$$;
revoke all on function public.issue_client_page_link(uuid, text) from public, anon;
grant execute on function public.issue_client_page_link(uuid, text) to authenticated;

create or replace function public.revoke_client_page_links(p_client uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  cl public.clients;
  v_count int;
begin
  select * into cl from public.clients where id = p_client;
  if not coalesce(private.client_page_allowed(cl), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.client_page_links set revoked_at = now() where client_id = cl.id and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.revoke_client_page_links(uuid) from public, anon;
grant execute on function public.revoke_client_page_links(uuid) to authenticated;

-- the client a page token opens (live link of that client number), else null
create or replace function private.client_page_link(p_number text, p_token text)
returns public.client_page_links
language sql
stable
security definer
set search_path = ''
as $$
  select p.*
  from public.client_page_links p
  join public.clients cl on cl.id = p.client_id
  where private.portal_token_ok(p_token)
    and p.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and p.revoked_at is null
    and p.expires_at > now()
    and cl.number = p_number
  limit 1
$$;
revoke all on function private.client_page_link(text, text) from public, anon, authenticated;

-- A project's client-page link: its own token as before, or the client's page token — which opens
-- the project's current live link only when that project is his.
create or replace function private.portal_link(p_number text, p_token text)
returns public.client_portal_links
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.client_portal_links;
  v_hash text := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  v_client uuid;
begin
  select l.* into v
  from public.client_portal_links l
  left join public.contracts c on c.id = l.contract_id
  left join public.quotes q on q.id = l.quote_id
  where l.token_hash = v_hash
    and l.revoked_at is null
    and l.expires_at > now()
    and (c.id is null or c.status <> 'cancelled')
    and ((c.id is not null and c.number = p_number) or (q.id is not null and q.number = p_number))
  limit 1;
  if v.id is not null then
    return v;
  end if;
  select p.client_id into v_client
  from public.client_page_links p
  where p.token_hash = v_hash and p.revoked_at is null and p.expires_at > now();
  if v_client is null then
    return null;
  end if;
  select l.* into v
  from public.client_portal_links l
  left join public.contracts c on c.id = l.contract_id
  left join public.quotes q on q.id = l.quote_id
  where l.revoked_at is null
    and l.expires_at > now()
    and (c.id is null or c.status <> 'cancelled')
    and ((c.id is not null and c.number = p_number and c.client_id = v_client)
      or (q.id is not null and q.number = p_number and q.client_id = v_client))
  order by l.created_at desc
  limit 1;
  return v;
end;
$$;
revoke all on function private.portal_link(text, text) from public, anon, authenticated;

-- The client's page: his name, the company, and every project of his with a live link
-- (one row per project: its contract once one was made from the quote and sent, else the quote).
create or replace function public.client_page_view(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p public.client_page_links;
  cl public.clients;
  o public.organizations;
begin
  p := private.client_page_link(p_number, p_token);
  if p.id is null then
    return null;
  end if;
  select * into cl from public.clients where id = p.client_id;
  select * into o from public.organizations where id = p.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'phone', o.phone, 'whatsapp', o.whatsapp, 'logo_path', o.logo_path, 'brand', o.brand),
    'client', jsonb_build_object('number', cl.number, 'name', cl.name),
    'expires_at', p.expires_at,
    'projects', coalesce((
      select jsonb_agg(x.j order by x.at desc)
      from (
        -- a contract counts once it was sent; a draft one still reads as its quote
        select distinct on (y.key) y.at, y.j
        from (
          select case when s.sent then c.id else q.id end as key, l.created_at as lat,
            coalesce(case when s.sent then c.created_at end, q.created_at) as at,
            jsonb_build_object(
              'number', case when s.sent then c.number else q.number end,
              'kind', case when s.sent then 'contract' else 'quote' end,
              'title', case when s.sent then c.title else q.title end,
              'service', coalesce(c.service, q.service),
              'status', case when s.sent then c.status else q.status end,
              'decision', q.client_decision,
              'valid_until', q.valid_until,
              'date', case when s.sent then c.start_date::text else q.valid_until::text end,
              'handover_at', case when c.status = 'accepted' then private.handover_at(c.id) end,
              'warranty_end', case when c.status = 'accepted' then private.warranty_end(c.id) end
            ) as j
          from public.client_portal_links l
          left join public.contracts c on c.id = l.contract_id
          left join public.quotes q on q.id = coalesce(l.quote_id, c.quote_id)
          cross join lateral (select c.id is not null and c.status in ('sent', 'accepted') as sent) s
          where l.organization_id = p.organization_id
            and l.revoked_at is null
            and l.expires_at > now()
            and (c.id is null or c.status <> 'cancelled')
            and coalesce(c.client_id, q.client_id) = cl.id
        ) y
        order by y.key, y.lat desc
      ) x), '[]'::jsonb));
end;
$$;
revoke all on function public.client_page_view(text, text) from public, anon, authenticated;
grant execute on function public.client_page_view(text, text) to service_role;

-- the first time he opens his page (shown to staff on the client's page)
create or replace function public.client_page_seen(p_number text, p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.client_page_links;
begin
  p := private.client_page_link(p_number, p_token);
  if p.id is null then
    return false;
  end if;
  update public.client_page_links set first_seen_at = now() where id = p.id and first_seen_at is null;
  return true;
end;
$$;
revoke all on function public.client_page_seen(text, text) from public, anon, authenticated;
grant execute on function public.client_page_seen(text, text) to service_role;

-- a project opened from the client's page links back to it (his page's number when the token is his page's)
create or replace function public.portal_view(p_number text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_out jsonb := private.portal_view_core(p_number, p_token);
begin
  if v_out is null then return null; end if;
  return v_out || jsonb_build_object(
    'project', private.portal_project_title(p_number, p_token),
    'client_page', (select cl.number from public.client_page_links p join public.clients cl on cl.id = p.client_id
                    where p.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and p.revoked_at is null and p.expires_at > now()));
end;
$$;
revoke all on function public.portal_view(text, text) from public, anon, authenticated;
grant execute on function public.portal_view(text, text) to service_role;
