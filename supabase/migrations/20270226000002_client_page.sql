-- One link for the client (owner, Dec 2026, choice «ب»: «the link he has stays; once he has more than
-- one project it becomes his page, without changing the link»). Any of his project links opens every
-- project of his that was sent to him (each through its own live link) — the page lists them first
-- once there are two or more. A link «for this project only» (single) is for someone else (his
-- engineer, an agent): it opens that project alone, never his others, and never answers for him
-- (the app refuses every client action on it — public.portal_link_single).

alter table public.client_portal_links add column if not exists single boolean not null default false;

-- the project's own token, or another live link of the SAME client (not a single one) opening this
-- project's current live client link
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
  v_org uuid;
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
  -- his own link of another project (never a single one): whose client is it?
  select l.organization_id, coalesce(c.client_id, q.client_id) into v_org, v_client
  from public.client_portal_links l
  left join public.contracts c on c.id = l.contract_id
  left join public.quotes q on q.id = coalesce(l.quote_id, c.quote_id)
  where l.token_hash = v_hash and not l.single
    and l.revoked_at is null and l.expires_at > now()
    and (c.id is null or c.status <> 'cancelled')
  limit 1;
  if v_client is null then
    return null;
  end if;
  select l.* into v
  from public.client_portal_links l
  left join public.contracts c on c.id = l.contract_id
  left join public.quotes q on q.id = l.quote_id
  where l.organization_id = v_org and not l.single
    and l.revoked_at is null and l.expires_at > now()
    and (c.id is null or c.status <> 'cancelled')
    and ((c.id is not null and c.number = p_number and c.client_id = v_client)
      or (q.id is not null and q.number = p_number and q.client_id = v_client))
  order by l.created_at desc
  limit 1;
  return v;
end;
$$;
revoke all on function private.portal_link(text, text) from public, anon, authenticated;

-- is this a link for someone else (this project only)? null = no live link
create or replace function public.portal_link_single(p_number text, p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (private.portal_link(p_number, p_token)).single
$$;
revoke all on function public.portal_link_single(text, text) from public, anon, authenticated;
grant execute on function public.portal_link_single(text, text) to service_role;

-- his projects for his page: every project of the client with a live client link (one row per project:
-- its contract once sent / accepted, else its quote); none on a single link
create or replace function private.portal_projects(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links := private.portal_link(p_number, p_token);
  v_client uuid;
begin
  if v_link.id is null or v_link.single then
    return '[]'::jsonb;
  end if;
  select coalesce(c.client_id, q.client_id) into v_client
  from (select v_link.contract_id as cid, v_link.quote_id as qid) x
  left join public.contracts c on c.id = x.cid
  left join public.quotes q on q.id = coalesce(x.qid, c.quote_id);
  return coalesce((
    select jsonb_agg(z.j order by z.at desc)
    from (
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
            'handover_at', case when c.status = 'accepted' then private.handover_at(c.id) end,
            'warranty_end', case when c.status = 'accepted' then private.warranty_end(c.id) end
          ) as j
        from public.client_portal_links l
        left join public.contracts c on c.id = l.contract_id
        left join public.quotes q on q.id = coalesce(l.quote_id, c.quote_id)
        cross join lateral (select c.id is not null and c.status in ('sent', 'accepted') as sent) s
        where l.organization_id = v_link.organization_id and not l.single
          and l.revoked_at is null and l.expires_at > now()
          and (c.id is null or c.status <> 'cancelled')
          and coalesce(c.client_id, q.client_id) = v_client
      ) y
      order by y.key, y.lat desc
    ) z), '[]'::jsonb);
end;
$$;
revoke all on function private.portal_projects(text, text) from public, anon, authenticated;

-- the client page's view: + his projects (two or more → listed first) and whether the link is shared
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
    'shared', coalesce(public.portal_link_single(p_number, p_token), false),
    'projects', private.portal_projects(p_number, p_token));
end;
$$;
revoke all on function public.portal_view(text, text) from public, anon, authenticated;
grant execute on function public.portal_view(text, text) to service_role;

-- «a link for someone else — this project only»: quotes.manage + the project; an issued quote (no
-- contract yet) or a sent / accepted contract; a new one replaces only the earlier single link
create or replace function public.issue_share_link(p_quote uuid, p_contract uuid, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  c public.contracts;
  v_id uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid link' using errcode = '22023';
  end if;
  if p_contract is not null then
    select * into c from public.contracts where id = p_contract for update;
    if c.id is null or not private.has_permission(c.organization_id, 'quotes.manage') or not private.can_access_contract(c.organization_id, c.id) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if c.status not in ('sent', 'accepted') then
      raise exception 'contract not sent' using errcode = '22023';
    end if;
    -- the contract's own floor (planned end + warranty) sets the expiry on insert
    insert into public.client_portal_links (organization_id, contract_id, quote_id, token_hash, expires_at, single)
    values (c.organization_id, c.id, c.quote_id, p_token_hash, now() + interval '1 day', true)
    returning id into v_id;
    update public.client_portal_links set revoked_at = now()
    where contract_id = c.id and single and revoked_at is null and id <> v_id;
    return v_id;
  end if;
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null or not private.has_permission(q.organization_id, 'quotes.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if q.status <> 'issued' then
    raise exception 'quote not issued' using errcode = '22023';
  end if;
  if exists (select 1 from public.contracts x where x.quote_id = q.id and x.status in ('sent', 'accepted')) then
    raise exception 'a contract exists: share it from the contract' using errcode = '22023';
  end if;
  insert into public.client_portal_links (organization_id, quote_id, token_hash, expires_at, single)
  values (q.organization_id, q.id, p_token_hash, private.quote_link_expiry(q.valid_until), true)
  returning id into v_id;
  update public.client_portal_links set revoked_at = now()
  where quote_id = q.id and contract_id is null and single and revoked_at is null and id <> v_id;
  return v_id;
end;
$$;
revoke all on function public.issue_share_link(uuid, uuid, text) from public, anon;
grant execute on function public.issue_share_link(uuid, uuid, text) to authenticated;

-- a new link for the client replaces his earlier link of that project, never a link shared with someone else
create or replace function public.issue_quote_link(p_quote uuid, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  v_id uuid;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null or not private.has_permission(q.organization_id, 'quotes.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid link' using errcode = '22023';
  end if;
  if q.status <> 'issued' then
    raise exception 'quote not issued' using errcode = '22023';
  end if;
  if exists (select 1 from public.contracts c where c.quote_id = q.id and c.status <> 'cancelled') then
    raise exception 'a contract exists: send it from the contract' using errcode = '22023';
  end if;
  insert into public.client_portal_links (organization_id, quote_id, token_hash, expires_at)
  values (q.organization_id, q.id, p_token_hash, private.quote_link_expiry(q.valid_until))
  returning id into v_id;
  update public.client_portal_links set revoked_at = now()
  where quote_id = q.id and revoked_at is null and id <> v_id and not single;
  return v_id;
end;
$$;
revoke all on function public.issue_quote_link(uuid, text) from public, anon;
grant execute on function public.issue_quote_link(uuid, text) to authenticated;

create or replace function public.issue_portal_link(p_contract uuid, p_token_hash text, p_expires timestamptz)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  v_id uuid;
begin
  select * into c from public.contracts where id = p_contract for update;
  if c.id is null or not private.has_permission(c.organization_id, 'quotes.manage') or not private.can_access_contract(c.organization_id, c.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if c.status = 'cancelled' or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_expires is null or p_expires <= now() or p_expires > now() + interval '3 years' then
    raise exception 'invalid link' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contract_payments p where p.contract_id = c.id) then
    raise exception 'no payment schedule' using errcode = '22023';
  end if;
  insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at)
  values (c.organization_id, c.id, p_token_hash, p_expires)
  returning id into v_id;
  update public.client_portal_links set revoked_at = now()
  where contract_id = c.id and revoked_at is null and id <> v_id and not single;
  return v_id;
end;
$$;
revoke all on function public.issue_portal_link(uuid, text, timestamptz) from public, anon;
grant execute on function public.issue_portal_link(uuid, text, timestamptz) to authenticated;
