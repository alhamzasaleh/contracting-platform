-- The client's list of projects (?all=1) knows an offer / contract priced without VAT before the company
-- registered (review, Dec 2026): one rule per link, the same as the project's own page (portal_before_vat).

create or replace function private.link_before_vat(p_contract uuid, p_quote uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  q public.quotes;
begin
  if p_contract is not null then
    select * into c from public.contracts where id = p_contract;
    if c.status in ('draft', 'sent') then
      return private.version_before_vat(c.quote_id, c.quote_version);
    end if;
    return false;
  end if;
  select * into q from public.quotes where id = p_quote;
  if q.id is null or q.status not in ('issued', 'pending_approval', 'draft') or q.client_decision = 'rejected' then
    return false;
  end if;
  if q.client_decision = 'accepted' then
    return private.version_before_vat(q.id, coalesce(q.client_version, q.current_version));
  end if;
  return private.quote_before_vat(q.id);
end;
$$;
revoke all on function private.link_before_vat(uuid, uuid) from public, anon, authenticated;

create or replace function private.portal_before_vat(p_number text, p_token text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.client_portal_links := private.portal_link(p_number, p_token);
begin
  if l.id is null then return false; end if;
  return private.link_before_vat(l.contract_id, l.quote_id);
end;
$$;
revoke all on function private.portal_before_vat(text, text) from public, anon, authenticated;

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
            'warranty_end', case when c.status = 'accepted' then private.warranty_end(c.id) end,
            'before_vat', private.link_before_vat(l.contract_id, l.quote_id)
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
