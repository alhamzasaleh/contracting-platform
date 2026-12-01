-- =============================================================================
-- The success partner's page shows every client who came through him and where each stands
-- (owner, Nov 2026): survey → quote → the client's answer → contract → work (with progress) →
-- handover, each with its date, and his reward — expected from the latest issued quote (a range when
-- it offers options) until the contract is signed, then the reward itself. Never the value of a quote
-- or contract, the project's place, the client's phone or anything of the negotiation's notes.
-- Non-destructive: the page's read function is replaced; his voucher no longer carries the base.
-- =============================================================================

create or replace function public.marketer_portal_view(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.marketer_portal_links;
  m public.marketers;
  o public.organizations;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  l := private.marketer_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  select * into m from public.marketers where id = l.marketer_id;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'phone', o.phone, 'logo_path', o.logo_path, 'brand', o.brand),
    'marketer', jsonb_build_object('number', m.number, 'name', m.name, 'commission_percent', m.commission_percent),
    'expires_at', l.expires_at,
    'deals', coalesce((
      select jsonb_agg(d.deal order by d.since desc)
      from (
        -- one deal per quote of his (the partner on the quote, or on its contract)
        select q.created_at as since, jsonb_build_object(
          'client', cl.name,
          'ref', left(md5(cl.id::text), 10),
          'service', q.service,
          -- no answer long after the offer (or accepted with no contract for 30 days): lost, like quoteOutcome
          'stale', st.stale,
          'since', (coalesce(case when cl.marketer_id = m.id then cl.created_at end, q.created_at) at time zone 'Asia/Riyadh')::date,
          'survey', (select jsonb_build_object('date', coalesce(s.visit_date, (s.created_at at time zone 'Asia/Riyadh')::date),
                                               'done', coalesce(s.visit_date, (s.created_at at time zone 'Asia/Riyadh')::date) <= v_today or q.status <> 'draft' or c.id is not null)
                     from public.surveys s where s.id = q.survey_id),
          -- the offer as the client has it: only once issued (a version being revised isn't shown)
          'offer', case when q.status in ('issued', 'accepted', 'rejected', 'expired') or c.id is not null then jsonb_build_object(
                     'date', (select (v.created_at at time zone 'Asia/Riyadh')::date from public.quote_versions v where v.quote_id = q.id and v.version = q.current_version),
                     'status', q.status, 'decision', q.client_decision,
                     'decided_at', (q.client_decided_at at time zone 'Asia/Riyadh')::date)
                   else case when q.status in ('draft', 'pending_approval') and q.current_version > 0
                                  and (q.client_decision is not null or exists (select 1 from public.client_portal_links pl where pl.quote_id = q.id))
                             then jsonb_build_object('status', 'revising') end end,
          'contract', case when c.id is not null then jsonb_build_object(
                     'number', c.number, 'status', c.status,
                     'accepted_at', (c.accepted_at at time zone 'Asia/Riyadh')::date) end,
          'work', case when c.status = 'accepted' then jsonb_build_object(
                     'started_at', (select (min(x.at) at time zone 'Asia/Riyadh')::date from (
                                      select min(u.created_at) as at from public.progress_updates u where u.contract_id = c.id
                                      union all select min(sv.checked_in_at) from public.site_visits sv where sv.contract_id = c.id) x),
                     'progress', (select round(avg(case when st.status = 'confirmed' then 100 else st.progress end))::int from public.project_stages st where st.contract_id = c.id)) end,
          'handover_at', case when c.status = 'accepted' then (private.handover_at(c.id) at time zone 'Asia/Riyadh')::date end,
          'reward', case
                     when k.id is not null then jsonb_build_object(
                       'kind', 'contract', 'amount', k.amount, 'paid_amount', k.paid_amount, 'status', k.status,
                       'vouchers', coalesce((select jsonb_agg(jsonb_build_object('number', pv.number, 'paid_on', pv.paid_on, 'amount', pv.amount) order by pv.paid_on)
                                             from public.commission_payments pv where pv.commission_id = k.id), '[]'::jsonb))
                     when (c.id is null and q.status in ('issued', 'accepted') and not st.stale)
                          or c.status in ('draft', 'sent') then (
                       -- expected from the latest issued offer (or the contract being signed): each offered option, else its version
                       select case when count(*) > 0 then jsonb_build_object('kind', 'expected', 'min', min(qc.commission_amount), 'max', max(qc.commission_amount)) end
                       from public.quote_version_costs qc
                       join public.quote_versions qv on qv.id = qc.quote_version_id
                       where qv.quote_id = q.id and qc.marketer_id = m.id
                         and qv.version in (select coalesce((opt ->> 'version')::int, coalesce(c.quote_version, q.current_version))
                                            from jsonb_array_elements(coalesce(
                                              case when c.id is not null then c.options
                                                   when q.client_decision = 'accepted' and q.client_version is not null then jsonb_build_array(jsonb_build_object('version', q.client_version))
                                                   else q.options end,
                                              jsonb_build_array(jsonb_build_object('version', coalesce(c.quote_version, q.current_version))))) opt))
                   end)
        as deal
        from public.quotes q
        join public.clients cl on cl.id = q.client_id
        -- the contract made from it; a cancelled one hands the offer back to the client (contract_cancelled_link), so it isn't read
        left join lateral (select * from public.contracts c0 where c0.quote_id = q.id and c0.status <> 'cancelled'
                           order by c0.created_at desc limit 1) c on true
        left join public.marketer_commissions k on k.contract_id = c.id and k.marketer_id = m.id
        cross join lateral (select coalesce(c.id is null and q.status = 'issued' and (
                     (q.client_decision is distinct from 'accepted' and coalesce(q.valid_until, (q.updated_at at time zone 'Asia/Riyadh')::date) < v_today - 30)
                     or (q.client_decision = 'accepted' and (q.client_decided_at at time zone 'Asia/Riyadh')::date < v_today - 30)), false) as stale) st
        where q.organization_id = m.organization_id
          and (case when c.id is not null then c.marketer_id = m.id else q.marketer_id = m.id end)
        union all
        -- his clients with nothing priced for them yet: their latest survey, if any
        select cl.created_at, jsonb_build_object(
          'client', cl.name,
          'ref', left(md5(cl.id::text), 10),
          'since', (cl.created_at at time zone 'Asia/Riyadh')::date,
          'survey', (select jsonb_build_object('date', coalesce(s.visit_date, (s.created_at at time zone 'Asia/Riyadh')::date),
                                               'done', coalesce(s.visit_date, (s.created_at at time zone 'Asia/Riyadh')::date) <= v_today)
                     from public.surveys s where s.client_id = cl.id order by s.created_at desc limit 1))
        from public.clients cl
        where cl.organization_id = m.organization_id and cl.marketer_id = m.id
          and not exists (select 1 from public.quotes q2 where q2.client_id = cl.id and q2.current_version > 0)
      ) d), '[]'::jsonb));
end;
$$;
revoke all on function public.marketer_portal_view(text, text) from public, anon, authenticated;
grant execute on function public.marketer_portal_view(text, text) to service_role;

-- His voucher: the reward and his percentage, never the contract's value.
create or replace function public.marketer_portal_voucher(p_number text, p_token text, p_voucher text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.marketer_portal_links;
  v public.commission_payments;
  o public.organizations;
begin
  l := private.marketer_link(p_number, p_token);
  if l.id is null or p_voucher is null or char_length(p_voucher) > 30 then
    return null;
  end if;
  select * into v from public.commission_payments x where x.number = p_voucher and x.marketer_id = l.marketer_id and x.organization_id = l.organization_id;
  if v.id is null then
    return null;
  end if;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'cr_number', o.cr_number, 'vat_number', o.vat_number, 'phone', o.phone,
                              'city', o.city, 'address', o.address, 'signatory_name', o.signatory_name, 'signatory_title', o.signatory_title, 'logo_path', o.logo_path, 'brand', o.brand),
    'voucher', jsonb_build_object('number', v.number, 'paid_on', v.paid_on, 'amount', v.amount, 'paid_before', v.paid_before, 'method', v.method, 'reference', v.reference, 'note', v.note),
    'marketer', (select jsonb_build_object('number', mk.number, 'name', mk.name, 'iban', mk.iban) from public.marketers mk where mk.id = v.marketer_id),
    'contract', (select jsonb_build_object('number', c.number, 'client', cl.name, 'percent', coalesce(v.percent, k.percent))
                 from public.contracts c join public.clients cl on cl.id = c.client_id join public.marketer_commissions k on k.id = v.commission_id
                 where c.id = v.contract_id));
end;
$$;
revoke all on function public.marketer_portal_voucher(text, text, text) from public, anon, authenticated;
grant execute on function public.marketer_portal_voucher(text, text, text) to service_role;
