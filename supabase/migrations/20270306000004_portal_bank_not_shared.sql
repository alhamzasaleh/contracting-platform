-- The view-only link («رابط لغير العميل») hid the transfer card on screen only: portal_bank still sent the
-- IBAN and the client's transfer receipts (amounts, references, reasons) to that browser. Now it returns null.
create or replace function public.portal_bank(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  o public.organizations;
  c public.contracts;
  v_due jsonb;
  v_proofs jsonb;
begin
  v_link := private.portal_link(p_number, p_token);
  -- a view-only link (someone other than the client) never gets the bank card nor the client's transfers (منيرة, Dec 2026)
  if v_link.id is null or v_link.contract_id is null or v_link.single then
    return null;
  end if;
  select * into c from public.contracts where id = v_link.contract_id and status in ('sent', 'accepted');
  if c.id is null then
    return null;
  end if;
  select * into o from public.organizations where id = c.organization_id;
  if o.bank_iban is null then
    return null;
  end if;
  -- the payment's parts (number, due moment, own name) so the page writes the line in its own language
  select coalesce(jsonb_agg(jsonb_build_object('label', d.label, 'amount', d.left_amount, 'kind', d.kind, 'target', d.target,
           'seq', p.seq, 'due_event', p.due_event, 'name', p.label) order by d.ord, d.seq), '[]'::jsonb)
    into v_due
    from private.transfer_due(c.id) d
    left join public.contract_payments p on p.id = d.payment_id;
  -- each receipt names its payment (also once paid and no longer due)
  select coalesce(jsonb_agg(jsonb_build_object(
           'target', coalesce(t.payment_id::text, 'ad:' || t.addendum_id::text), 'amount', t.amount, 'date', t.transfer_date,
           'reference', t.reference, 'status', t.status, 'reason', t.reject_reason, 'recorded', t.recorded, 'created_at', t.created_at,
           'label', coalesce(case when p.id is not null then private.payment_label(p) end, a.title), 'kind', case when t.addendum_id is not null then 'addendum' else coalesce(p.kind, 'schedule') end,
           'seq', p.seq, 'due_event', p.due_event, 'name', p.label)
           order by t.created_at desc), '[]'::jsonb)
    into v_proofs
    from (select * from public.transfer_proofs where contract_id = c.id and not by_staff order by created_at desc limit 20) t
    left join public.contract_payments p on p.id = t.payment_id
    left join public.addenda a on a.id = t.addendum_id;
  return jsonb_build_object('bank_name', o.bank_name, 'account_name', o.bank_account_name, 'iban', o.bank_iban, 'due', v_due, 'proofs', v_proofs);
end $$;
revoke all on function public.portal_bank(text, text) from public, anon, authenticated;
grant execute on function public.portal_bank(text, text) to service_role;
