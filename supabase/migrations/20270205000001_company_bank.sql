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

-- the three go together: an IBAN without its bank / holder (or the reverse) is never kept
alter table public.organizations add constraint organizations_bank_complete
  check ((bank_name is null) = (bank_iban is null) and (bank_account_name is null) = (bank_iban is null));

-- written like the other company details (settings.manage through the organizations update policy)
grant update (bank_name, bank_account_name, bank_iban) on public.organizations to authenticated;

-- The client page reads the account (contract links only — the quote stage never shows it) and what
-- is left to transfer: each payment asked for (requested) and each accepted additional work asked for,
-- less what was already received (a partial payment stays «requested»).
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
  select coalesce(jsonb_agg(jsonb_build_object('label', x.label, 'amount', x.left_amount, 'kind', x.kind) order by x.ord, x.seq), '[]'::jsonb)
    into v_due
    from (
      select 0 as ord, p.seq, p.label, round(p.amount - coalesce(p.paid_amount, 0), 2) as left_amount, coalesce(p.kind, 'schedule') as kind
        from public.contract_payments p
       where p.contract_id = c.id and p.status = 'requested'
      union all
      select 1, row_number() over (order by a.number)::int, a.title, round(a.total - coalesce(a.paid_amount, 0), 2), 'addendum'
        from public.addenda a
       where a.contract_id = c.id and a.status = 'accepted' and a.payment_status = 'requested'
    ) x
   where x.left_amount > 0;
  return jsonb_build_object('bank_name', o.bank_name, 'account_name', o.bank_account_name, 'iban', o.bank_iban, 'due', v_due);
end $$;
revoke all on function public.portal_bank(text, text) from public, anon, authenticated;
grant execute on function public.portal_bank(text, text) to service_role;
