-- The client page writes each receipt voucher's payment in the page's language (Dec 2026, Sara): the
-- receipt's stored label is Arabic, composed by the database. Same rows and checks as before, plus the
-- payment's parts (seq, when it falls due, its own name, kind) and an additional work's title.
create or replace function public.portal_receipts(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('number', r.number, 'label', r.label, 'amount', r.amount, 'paid_on', r.paid_on,
      'method', r.method, 'reference', r.reference, 'created_at', r.created_at,
      'kind', case when r.addendum_id is not null then 'addendum' when p.kind = 'measurement' then 'measurement' else 'schedule' end,
      'seq', p.seq, 'due_event', p.due_event, 'name', p.label, 'title', a.title) order by r.created_at, r.number)
    from public.client_receipts r
    left join public.contract_payments p on p.id = r.payment_id
    left join public.addenda a on a.id = r.addendum_id
    where r.contract_id = v_link.contract_id), '[]'::jsonb);
end;
$$;
revoke all on function public.portal_receipts(text, text) from public, anon, authenticated;
grant execute on function public.portal_receipts(text, text) to service_role;
