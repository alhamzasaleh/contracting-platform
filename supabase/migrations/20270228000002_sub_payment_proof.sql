-- The bank's transfer proof on a payment to a subcontractor (owner, Dec 2026: «اثبات الحوالة لدفعات
-- المقاولين الباطن»). Optional, a transfer only. The server uploads the file to the private bucket
-- transfer-proofs at <org>/<contract>/sub-<uuid>.<ext> — the bucket's policies (finance.view + project
-- access) apply to it as to the client's receipts — then the payment row names it. This trigger accepts
-- only a file of that agreement's project that exists in the bucket and isn't used by anything else.
-- Non-destructive: two nullable columns.

alter table public.subcontractor_payments
  add column if not exists proof_path text,
  add column if not exists proof_type text check (proof_type in ('image/jpeg', 'image/png', 'application/pdf'));
alter table public.subcontractor_payments drop constraint if exists subcontractor_payments_proof_pair;
alter table public.subcontractor_payments add constraint subcontractor_payments_proof_pair check ((proof_path is null) = (proof_type is null));
create unique index if not exists subcontractor_payments_proof_once on public.subcontractor_payments (proof_path) where proof_path is not null;

create or replace function private.check_sub_payment_proof()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract uuid;
  v_ext text;
begin
  if new.proof_path is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.proof_path is not distinct from old.proof_path then
    return new;
  end if;
  select contract_id into v_contract from public.subcontractor_agreements where id = new.agreement_id and organization_id = new.organization_id;
  v_ext := case new.proof_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'application/pdf' then 'pdf' end;
  if v_contract is null or v_ext is null or new.method is distinct from 'transfer'
     or new.proof_path !~ ('^' || new.organization_id::text || '/' || v_contract::text || '/sub-[0-9a-f-]{36}\.' || v_ext || '$')
     or not exists (select 1 from storage.objects o where o.bucket_id = 'transfer-proofs' and o.name = new.proof_path)
     or exists (select 1 from public.transfer_proofs t where t.file_path = new.proof_path)
     or exists (select 1 from public.subcontractor_payments p where p.proof_path = new.proof_path and p.id <> new.id) then
    raise exception 'invalid proof file' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.check_sub_payment_proof() from public, anon, authenticated;

drop trigger if exists subcontractor_payments_proof on public.subcontractor_payments;
create trigger subcontractor_payments_proof before insert or update of proof_path, proof_type on public.subcontractor_payments
  for each row execute function private.check_sub_payment_proof();

-- An agreement with payments or recorded work stays on its project: the proofs of its payments live
-- in that project's folder (the storage scope follows the folder), and money already paid / earned
-- must never move between projects silently. Runs first ("a_") so the refusal names itself.
create or replace function private.guard_agreement_contract()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.contract_id is distinct from old.contract_id
     and (exists (select 1 from public.subcontractor_payments p where p.agreement_id = old.id)
          or exists (select 1 from public.subcontractor_work w where w.agreement_id = old.id)) then
    raise exception 'agreement has records' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.guard_agreement_contract() from public, anon, authenticated;

drop trigger if exists a_subcontractor_agreements_contract on public.subcontractor_agreements;
create trigger a_subcontractor_agreements_contract before update of contract_id on public.subcontractor_agreements
  for each row execute function private.guard_agreement_contract();
