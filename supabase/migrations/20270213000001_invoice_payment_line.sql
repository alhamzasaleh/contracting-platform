-- =============================================================================
-- The invoice's line names the payment it bills as the contract's schedule does (owner, Dec 2026):
-- «الدفعة 1 من 4» + its name + when it is due. The client page's invoices now carry the payment's
-- place in the schedule, name, due event and kind (never its id). Non-destructive: the function is replaced.
-- =============================================================================

create or replace function public.portal_invoice_docs(p_number text, p_token text)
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
    select jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'kind', i.kind, 'issue_date', i.issue_date, 'due_date', i.due_date,
      'description', i.description, 'seller', i.seller, 'buyer', i.buyer, 'subtotal', i.subtotal, 'vat_percent', i.vat_percent, 'vat', i.vat,
      'total', i.total, 'created_at', i.created_at,
      'paid', case when p.status = 'paid' or a.payment_status = 'paid'
                   then greatest(i.total - coalesce((select sum(n.total) from public.credit_notes n where n.invoice_id = i.id), 0), coalesce(p.paid_amount, a.paid_amount, 0))
                   else coalesce(p.paid_amount, a.paid_amount, 0) end,
      'official', case when i.payment_id is not null then 'p' || p.seq else a.number end,
      'payment', case when p.id is not null then jsonb_build_object('seq', p.seq, 'label', p.label, 'due_event', p.due_event, 'kind', p.kind,
                   'count', (select count(*) from public.contract_payments x where x.contract_id = p.contract_id and x.kind <> 'measurement')) end,
      'has_official', exists (select 1 from public.qoyod_sync_jobs j where j.entity_id = coalesce(i.payment_id, i.addendum_id) and j.kind = 'invoice' and j.status = 'done' and j.qoyod_id is not null))
      order by i.issue_date, i.number)
    from public.invoices i
    left join public.contract_payments p on p.id = i.payment_id
    left join public.addenda a on a.id = i.addendum_id
    where i.contract_id = v_link.contract_id), '[]'::jsonb);
end;
$$;
revoke all on function public.portal_invoice_docs(text, text) from public, anon, authenticated;
grant execute on function public.portal_invoice_docs(text, text) to service_role;
