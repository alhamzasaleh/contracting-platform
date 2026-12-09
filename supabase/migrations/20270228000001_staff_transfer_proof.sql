-- Staff attach the bank's transfer proof when they record money (owner, Dec 2026: «اضف اني ارفع اثبات
-- الحواله»). One transaction: the money is recorded by the usual function (every rule of it applies),
-- then the file is kept as a confirmed transfer_proofs row (created_by = the staff member), so it shows
-- under its payment with «عرض الإيصال» like the client's own receipts. The file is uploaded first by
-- the server to the private bucket transfer-proofs at <org>/<contract>/<uuid>.<ext>; this function only
-- accepts a path of that contract that exists in the bucket and isn't used by another receipt.

-- A staff-attached proof says so itself (created_by is set null when an account is deleted): it
-- shows as «إثبات الحوالة … سُجّل مع الدفعة» to staff and never among the client's own receipts.
alter table public.transfer_proofs add column if not exists by_staff boolean not null default false;

create or replace function public.record_payment_with_proof(
  p_target text, p_paid_on date, p_amount numeric, p_reference text,
  p_path text, p_type text, p_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment uuid;
  v_addendum uuid;
  v_org uuid;
  v_contract uuid;
  v_ext text;
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_flags text[] := '{}';
  v_res text;
begin
  if p_target ~ '^ad:[0-9a-f-]{36}$' then
    v_addendum := substr(p_target, 4)::uuid;
    select organization_id, contract_id into v_org, v_contract from public.addenda where id = v_addendum;
  elsif p_target ~ '^[0-9a-f-]{36}$' then
    v_payment := p_target::uuid;
    select organization_id, contract_id into v_org, v_contract from public.contract_payments where id = v_payment;
  end if;
  if v_contract is null or auth.uid() is null or not private.is_member(v_org)
     or not private.has_permission(v_org, 'finance.manage')
     or not private.can_access_contract(v_org, v_contract) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_ext := case p_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'application/pdf' then 'pdf' end;
  if v_ext is null or coalesce(p_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_path, '') !~ ('^' || v_org::text || '/' || v_contract::text || '/[0-9a-f-]{36}\.' || v_ext || '$')
     or not exists (select 1 from storage.objects o where o.bucket_id = 'transfer-proofs' and o.name = p_path)
     or exists (select 1 from public.transfer_proofs t where t.file_path = p_path) then
    raise exception 'invalid proof file' using errcode = '22023';
  end if;
  -- the same transfer shown twice: the same file, or its reference on another receipt / recorded money
  if exists (select 1 from public.transfer_proofs t where t.organization_id = v_org and t.file_hash = p_hash and t.status <> 'rejected') then
    v_flags := array_append(v_flags, 'duplicate_file');
  end if;
  if private.ref_key(v_ref) is not null and (
       exists (select 1 from public.transfer_proofs t
                where t.organization_id = v_org and t.status <> 'rejected'
                  and (private.ref_key(t.reference) = private.ref_key(v_ref) or private.ref_key(t.ai ->> 'reference') = private.ref_key(v_ref)))
    or exists (select 1 from public.client_receipts r where r.organization_id = v_org and private.ref_key(r.reference) = private.ref_key(v_ref))) then
    v_flags := array_append(v_flags, 'duplicate_reference');
  end if;
  if v_payment is not null then
    v_res := public.record_client_payment(v_payment, p_paid_on, p_amount, 'transfer', v_ref);
  else
    v_res := public.record_addendum_payment(v_addendum, p_paid_on, p_amount, 'transfer', v_ref);
  end if;
  insert into public.transfer_proofs (organization_id, contract_id, payment_id, addendum_id, amount, transfer_date, reference,
                                      file_path, file_type, file_hash, flags, status, recorded, decided_by, decided_at, created_by, by_staff)
  values (v_org, v_contract, v_payment, v_addendum, p_amount, p_paid_on, v_ref,
          p_path, p_type, p_hash, v_flags, 'confirmed', true, auth.uid(), now(), auth.uid(), true);
  return v_res;
end $$;
revoke all on function public.record_payment_with_proof(text, date, numeric, text, text, text, text) from public, anon;
grant execute on function public.record_payment_with_proof(text, date, numeric, text, text, text, text) to authenticated, service_role;

-- The client's page lists only the receipts he sent himself.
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
  if v_link.id is null or v_link.contract_id is null then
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
  select coalesce(jsonb_agg(jsonb_build_object('label', d.label, 'amount', d.left_amount, 'kind', d.kind, 'target', d.target) order by d.ord, d.seq), '[]'::jsonb)
    into v_due
    from private.transfer_due(c.id) d;
  -- each receipt names its payment (also once paid and no longer due)
  select coalesce(jsonb_agg(jsonb_build_object(
           'target', coalesce(t.payment_id::text, 'ad:' || t.addendum_id::text), 'amount', t.amount, 'date', t.transfer_date,
           'reference', t.reference, 'status', t.status, 'reason', t.reject_reason, 'recorded', t.recorded, 'created_at', t.created_at,
           'label', coalesce(p.label, a.title), 'kind', case when t.addendum_id is not null then 'addendum' else coalesce(p.kind, 'schedule') end)
           order by t.created_at desc), '[]'::jsonb)
    into v_proofs
    from (select * from public.transfer_proofs where contract_id = c.id and not by_staff order by created_at desc limit 20) t
    left join public.contract_payments p on p.id = t.payment_id
    left join public.addenda a on a.id = t.addendum_id;
  return jsonb_build_object('bank_name', o.bank_name, 'account_name', o.bank_account_name, 'iban', o.bank_iban, 'due', v_due, 'proofs', v_proofs);
end $$;
revoke all on function public.portal_bank(text, text) from public, anon, authenticated;
grant execute on function public.portal_bank(text, text) to service_role;
