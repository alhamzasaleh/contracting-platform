-- =============================================================================
-- The company's legal name in English (owner, Nov 2026): Meta's business verification looks for the
-- legal name as submitted («Last Coat Establishment») on the website. Kept in Settings → Company
-- (settings.manage, same policy as the other company fields) and shown in the public site's footer
-- next to the Arabic legal name. Non-destructive: one nullable column + site_profile returns it.
-- =============================================================================

alter table public.organizations
  add column if not exists legal_name_en text check (legal_name_en is null or char_length(legal_name_en) between 2 and 200);

grant update (legal_name_en) on public.organizations to authenticated;

-- the owner's organization (single org, named Last Coat): the name he submitted to Meta
update public.organizations
set legal_name_en = 'Last Coat Establishment'
where legal_name_en is null and (name ilike '%last coat%' or name like '%لاست كوت%' or legal_name like '%لاست كوت%');

create or replace function public.site_profile()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when (select count(*) from public.organizations) = 1 then (
    select jsonb_build_object(
      'id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'legal_name_en', o.legal_name_en, 'cr_number', o.cr_number, 'vat_number', o.vat_number,
      'whatsapp', o.whatsapp, 'phone', o.phone, 'email', o.email, 'city', o.city,
      'services', coalesce((select jsonb_agg(jsonb_build_object('code', s.code, 'name_ar', s.name_ar, 'name_en', s.name_en) order by s.sort_order nulls last, s.code)
                            from public.services s where s.organization_id = o.id and s.is_active and s.show_on_site), '[]'::jsonb))
    from public.organizations o limit 1) end
$$;
revoke all on function public.site_profile() from public, anon, authenticated;
grant execute on function public.site_profile() to service_role;
