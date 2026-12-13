-- A new quote and its first version in one transaction (owner, Dec 2026: a failed save kept an
-- empty quote and used up its number). The quote is opened for the survey's own client with the
-- user's permissions checked here (a definer bypasses RLS), then save_quote_version runs as him;
-- any refusal rolls back both, the document number included.
create or replace function public.save_new_quote(p_user uuid, p_new jsonb, p_payload jsonb)
returns table (quote_id uuid, quote_number text, version_id uuid, version int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.surveys;
  v_service text := p_new ->> 'service';
  v_service_id uuid := nullif(p_new ->> 'service_id', '')::uuid;
  v_quote uuid;
  v_number text;
  r record;
begin
  if p_user is null or p_new is null or jsonb_typeof(p_new) <> 'object' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into s from public.surveys x where x.id = nullif(p_new ->> 'survey_id', '')::uuid;
  -- the survey must be of the organization the user is working in (never another membership's)
  if s.id is null or s.organization_id is distinct from nullif(p_new ->> 'organization_id', '')::uuid then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  if not private.has_permission(s.organization_id, 'quotes.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_service_id is not null and not exists (select 1 from public.services x where x.id = v_service_id and x.organization_id = s.organization_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.quotes (organization_id, client_id, survey_id, service, service_id)
  values (s.organization_id, s.client_id, s.id, v_service, v_service_id)
  returning id, number into v_quote, v_number;
  select * into r from public.save_quote_version(p_user, v_quote, p_payload);
  return query select v_quote, v_number, r.id, r.version;
end;
$$;
revoke all on function public.save_new_quote(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_new_quote(uuid, jsonb, jsonb) to service_role;
