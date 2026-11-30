-- =============================================================================
-- Each document keeps the bank account it was issued with (owner, Nov 2026). A contract and an
-- additional-works addendum take the company's account when they are sent to the client (a draft
-- follows the current one); an invoice takes it when it is issued. A later change of the company's
-- account never changes a document already issued. The client page's «حساب التحويل» card keeps
-- saying where to transfer today (the current account).
-- Non-destructive: one jsonb column on three tables, filled for documents already issued with the
-- account the company has now (it was entered today; nothing earlier showed one).
-- =============================================================================

alter table public.contracts add column if not exists bank jsonb check (bank is null or jsonb_typeof(bank) = 'object');
alter table public.addenda add column if not exists bank jsonb check (bank is null or jsonb_typeof(bank) = 'object');
alter table public.invoices add column if not exists bank jsonb check (bank is null or jsonb_typeof(bank) = 'object');

-- the company's account now, as a document keeps it (null without one)
create or replace function private.org_bank(p_org uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when o.bank_iban is null then null
              else jsonb_build_object('bank_name', o.bank_name, 'account_name', o.bank_account_name, 'iban', o.bank_iban) end
    from public.organizations o where o.id = p_org
$$;
revoke all on function private.org_bank(uuid) from public, anon, authenticated;

-- Written only here: whatever a user sends for `bank` is replaced.
create or replace function private.document_bank()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_issued text[] := case tg_table_name when 'contracts' then array['sent', 'accepted'] else array['sent', 'accepted'] end;
  -- an addendum «rejected» was refused at the internal approval: never sent, still a draft
  v_draft text[] := case tg_table_name when 'contracts' then array['draft'] else array['draft', 'pending_approval', 'approved', 'rejected'] end;
begin
  if tg_table_name = 'invoices' then
    new.bank := case when tg_op = 'INSERT' then private.org_bank(new.organization_id) else old.bank end;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.bank := case when new.status = any (v_issued) then private.org_bank(new.organization_id) end;
  elsif new.status = any (v_draft) then
    -- back to a draft: it follows the company's account again until sent
    new.bank := null;
  elsif old.status = any (v_draft) and new.status = any (v_issued) then
    new.bank := private.org_bank(new.organization_id);
  else
    new.bank := old.bank;
  end if;
  return new;
end $$;
revoke all on function private.document_bank() from public, anon, authenticated;

-- documents already issued: the account the company has now (entered today, before any other)
alter table public.contracts disable trigger user;
-- a cancelled contract only if it had been sent (it has a client-page link)
update public.contracts c set bank = private.org_bank(c.organization_id)
 where c.bank is null and (c.status in ('sent', 'accepted')
       or (c.status = 'cancelled' and exists (select 1 from public.client_portal_links l where l.contract_id = c.id)));
alter table public.contracts enable trigger user;
alter table public.addenda disable trigger user;
update public.addenda set bank = private.org_bank(organization_id) where status in ('sent', 'accepted') and bank is null;
alter table public.addenda enable trigger user;
alter table public.invoices disable trigger user;
update public.invoices set bank = private.org_bank(organization_id) where bank is null;
alter table public.invoices enable trigger user;

create trigger contracts_bank before insert or update on public.contracts for each row execute function private.document_bank();
create trigger addenda_bank before insert or update on public.addenda for each row execute function private.document_bank();
create trigger invoices_bank before insert or update on public.invoices for each row execute function private.document_bank();

-- The client page's documents (the contract text, each addendum, each invoice) read their own account.
create or replace function public.portal_doc_banks(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  c public.contracts;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null or v_link.contract_id is null then
    return null;
  end if;
  select * into c from public.contracts where id = v_link.contract_id and status in ('sent', 'accepted');
  if c.id is null then
    return null;
  end if;
  return jsonb_build_object(
    'contract', c.bank,
    'addenda', (select coalesce(jsonb_object_agg(a.number, a.bank), '{}'::jsonb) from public.addenda a where a.contract_id = c.id and a.bank is not null),
    'invoices', (select coalesce(jsonb_object_agg(i.number, i.bank), '{}'::jsonb) from public.invoices i where i.contract_id = c.id and i.bank is not null));
end $$;
revoke all on function public.portal_doc_banks(text, text) from public, anon, authenticated;
grant execute on function public.portal_doc_banks(text, text) to service_role;
