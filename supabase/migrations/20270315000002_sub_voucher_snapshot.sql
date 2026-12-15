-- A subcontractor's payment voucher says where his account on that project stood when it was paid
-- (Abdulaziz's sheet, piece 1, Dec 2026): work done to date, paid before this voucher, and what is left
-- to him after it. Fixed by the database when the voucher is recorded; never written by users.

alter table public.subcontractor_payments
  add column earned_then numeric(14,2),
  add column paid_before numeric(14,2);

create or replace function private.sub_payment_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.earned_then := old.earned_then;
    -- only cancelling an earlier voucher corrects «paid before» (public.cancel_sub_payment)
    if coalesce(current_setting('app.sub_void', true), '') <> 'on' then
      new.paid_before := old.paid_before;
    end if;
    return new;
  end if;
  -- the entry time is the database's own: it orders «paid before» and the cancellation's correction (Munira)
  new.created_at := now();
  -- the agreement row is already locked by subcontractor_payments_cap (fires first: names in order)
  perform 1 from public.subcontractor_agreements where id = new.agreement_id for update;
  -- «حتى تاريخه» = the voucher's own date (owner, 15 Dec 2026): work dated up to its day, vouchers
  -- dated before it (same day: those entered before it). A voucher dated back never counts what came after.
  new.earned_then := (select coalesce(sum(w.amount), 0) from public.subcontractor_work w
                      where w.agreement_id = new.agreement_id and w.work_date <= new.paid_on);
  new.paid_before := (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p
                      where p.agreement_id = new.agreement_id and p.paid_on <= new.paid_on);
  return new;
end;
$$;
revoke all on function private.sub_payment_snapshot() from public;
grant execute on function private.sub_payment_snapshot() to authenticated, service_role;

-- vouchers recorded before: by their own date, as far as was entered when each was recorded
update public.subcontractor_payments p set
  earned_then = (select coalesce(sum(w.amount), 0) from public.subcontractor_work w
                 where w.agreement_id = p.agreement_id and w.work_date <= p.paid_on and w.created_at <= p.created_at),
  paid_before = (select coalesce(sum(q.amount), 0) from public.subcontractor_payments q
                 where q.agreement_id = p.agreement_id and q.paid_on <= p.paid_on and (q.created_at, q.id) < (p.created_at, p.id))
where p.earned_then is null;

create trigger subcontractor_payments_snapshot before insert or update of earned_then, paid_before on public.subcontractor_payments
  for each row execute function private.sub_payment_snapshot();



-- his own copy of the voucher carries the same three lines
create or replace function public.subcontractor_portal_voucher(p_number text, p_token text, p_voucher text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  p public.subcontractor_payments;
  g public.subcontractor_agreements;
  o public.organizations;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null or p_voucher is null or char_length(p_voucher) > 30 then
    return null;
  end if;
  select x.* into p from public.subcontractor_payments x join public.subcontractor_agreements a on a.id = x.agreement_id
  where x.number = p_voucher and x.organization_id = l.organization_id and a.subcontractor_id = l.subcontractor_id;
  if p.id is null then
    return null;
  end if;
  select * into g from public.subcontractor_agreements where id = p.agreement_id;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'cr_number', o.cr_number, 'vat_number', o.vat_number, 'phone', o.phone,
                              'city', o.city, 'address', o.address, 'signatory_name', o.signatory_name, 'signatory_title', o.signatory_title, 'logo_path', o.logo_path, 'brand', o.brand),
    'voucher', jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'reference', p.reference, 'note', p.note,
                                  'earned_then', p.earned_then, 'paid_before', p.paid_before),
    'subcontractor', (select jsonb_build_object('number', s.number, 'name', s.name, 'iban', s.iban) from public.subcontractors s where s.id = g.subcontractor_id),
    'agreement', (select jsonb_build_object('contract', c.number, 'client', cl.name, 'title', c.title, 'scope', g.scope)
                  from public.contracts c join public.clients cl on cl.id = c.client_id where c.id = g.contract_id));
end;
$$;
revoke all on function public.subcontractor_portal_voucher(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_voucher(text, text, text) to service_role;
