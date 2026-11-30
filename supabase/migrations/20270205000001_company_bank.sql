-- =============================================================================
-- The company's bank account (owner, Nov 2026): one account, in the company's own name, for clients
-- to transfer to. Shown in the contract's payments clause, on the client page next to the payments
-- asked for, and on invoices — never on the quote, never in the WhatsApp texts.
-- Non-destructive: three nullable columns, one check function, one read function.
-- =============================================================================

-- A Saudi IBAN: SA + 22 digits, check digits valid (ISO 13616 mod 97).
create or replace function private.iban_ok(p text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
  r int := 0;
  ch text;
begin
  if p is null then
    return true;
  end if;
  if p !~ '^SA[0-9]{22}$' then
    return false;
  end if;
  -- move the first four characters to the end; S = 28, A = 10
  v := substr(p, 5) || '2810' || substr(p, 3, 2);
  foreach ch in array regexp_split_to_array(v, '') loop
    r := (r * 10 + ch::int) % 97;
  end loop;
  return r = 1;
end $$;

alter table public.organizations
  add column if not exists bank_name text check (bank_name is null or char_length(bank_name) between 2 and 80),
  add column if not exists bank_account_name text check (bank_account_name is null or char_length(bank_account_name) between 2 and 120),
  add column if not exists bank_iban text check (private.iban_ok(bank_iban));

-- written like the other company details (settings.manage through the organizations update policy)
grant update (bank_name, bank_account_name, bank_iban) on public.organizations to authenticated;

-- The client page reads the account (contract links only — the quote stage never shows it).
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
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null or v_link.contract_id is null then
    return null;
  end if;
  select org.* into o from public.organizations org
    join public.contracts c on c.organization_id = org.id
   where c.id = v_link.contract_id and c.status in ('sent', 'accepted');
  if o.id is null or o.bank_iban is null then
    return null;
  end if;
  return jsonb_build_object('bank_name', o.bank_name, 'account_name', o.bank_account_name, 'iban', o.bank_iban);
end $$;
revoke all on function public.portal_bank(text, text) from public, anon, authenticated;
grant execute on function public.portal_bank(text, text) to service_role;
