-- The owner's own price for one item line (owner, Dec 2026: «كيف اقدر اعدل سعر الوحده للعميل لخدمه
-- واحده»). The app freezes each items line's `manual` + `marginPercent` in quote_version_costs.lines;
-- a line typed under the minimum margin raises a quote_margin approval. Issuing now checks it in the
-- database too, as the quote's own margin: anyone without approvals.decide needs that approval
-- approved for the version (never only the app's word).
create or replace function private.manual_line_below_min(p_version_id uuid, p_min numeric)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.quote_version_costs c,
         jsonb_array_elements(case when jsonb_typeof(c.lines) = 'array' then c.lines else '[]'::jsonb end) l
    where c.quote_version_id = p_version_id
      and l ->> 'manual' = 'true'
      and jsonb_typeof(l -> 'marginPercent') = 'number'
      and (l ->> 'marginPercent')::numeric < p_min
  );
$$;
revoke all on function private.manual_line_below_min(uuid, numeric) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.issue_quote(p_quote uuid, p_valid_until date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  q public.quotes;
  v int;
  v_min numeric;
  v_margin numeric;
  v_discount numeric;
  v_decider boolean;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null or not private.has_permission(q.organization_id, 'quotes.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if q.status = 'accepted' then
    raise exception 'an accepted quote can''t be issued again' using errcode = '22023';
  end if;
  if q.current_version = 0 then
    raise exception 'nothing to issue' using errcode = '22023';
  end if;
  if p_valid_until is not null and (p_valid_until < current_date or p_valid_until > current_date + 366) then
    raise exception 'invalid validity date' using errcode = '22023';
  end if;
  select s.min_margin_percent into v_min from public.pricing_settings s where s.organization_id = q.organization_id;
  v_min := coalesce(v_min, 20);
  v_decider := private.has_permission(q.organization_id, 'approvals.decide');
  foreach v in array private.offered_versions(q.id) loop
    if not exists (select 1 from public.quote_versions x where x.quote_id = q.id and x.version = v) then
      raise exception 'option is not a version of this quote' using errcode = '22023';
    end if;
    if exists (select 1 from public.quote_versions x where x.quote_id = q.id and x.version = v and x.problems > 0) then
      raise exception 'unpriced items' using errcode = '22023';
    end if;
    if exists (select 1 from public.approvals a where a.entity = 'quote' and a.entity_id = q.id
               and a.status in ('pending', 'rejected') and a.details ->> 'version' = v::text) then
      raise exception 'waiting for the owner''s approval' using errcode = '22023';
    end if;
    -- the owner approves by issuing; anyone else needs an approved request
    if not v_decider then
      select c.margin_percent, x.discount into v_margin, v_discount
      from public.quote_versions x left join public.quote_version_costs c on c.quote_version_id = x.id
      where x.quote_id = q.id and x.version = v;
      if (v_margin is null or v_margin < v_min
          or private.manual_line_below_min((select x.id from public.quote_versions x where x.quote_id = q.id and x.version = v), v_min))
        and not exists (
        select 1 from public.approvals a where a.entity = 'quote' and a.entity_id = q.id and a.kind = 'quote_margin'
          and a.status = 'approved' and a.details ->> 'version' = v::text) then
        raise exception 'the margin needs the owner''s approval' using errcode = '22023';
      end if;
      if coalesce(v_discount, 0) > 0 and not exists (
        select 1 from public.approvals a where a.entity = 'quote' and a.entity_id = q.id and a.kind = 'quote_discount'
          and a.status = 'approved' and a.details ->> 'version' = v::text) then
        raise exception 'the discount needs the owner''s approval' using errcode = '22023';
      end if;
    end if;
  end loop;
  update public.quotes set status = 'issued', valid_until = coalesce(p_valid_until, valid_until) where id = q.id;
  -- issued again = the client's change request has been answered: his page shows the offer with its buttons
  update public.quotes
  set client_decision = null, client_decided_at = null, client_version = null, client_name = null,
      client_note = null, client_ip = null, client_user_agent = null
  where id = q.id and client_decision = 'changes_requested';
end;
$function$;

revoke all on function public.issue_quote(uuid, date) from public, anon;
grant execute on function public.issue_quote(uuid, date) to authenticated;
