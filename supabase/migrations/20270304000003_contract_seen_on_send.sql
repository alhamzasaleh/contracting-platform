-- «The client opened it» counts from the contract being sent (review, Dec 2026). The contract takes over the
-- quote's open link, whose first_seen_at already holds the day the client opened the QUOTE — the project file
-- then said «فتحه العميل» for a contract he never opened. Entering «sent» (from draft, or inserted as sent)
-- clears the stamp on the contract's live client links; portal_seen stamps it again on the next real open.
-- Nothing is deleted; view-only links (single) are left as they are.
create or replace function private.contract_seen_on_send()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'sent' and (tg_op = 'INSERT' or old.status is distinct from 'sent') then
    update public.client_portal_links
       set first_seen_at = null
     where contract_id = new.id and not single and revoked_at is null and first_seen_at is not null;
  end if;
  return null;
end;
$$;
revoke all on function private.contract_seen_on_send() from public, anon, authenticated;

drop trigger if exists contracts_seen_on_send on public.contracts;
create trigger contracts_seen_on_send
  after insert or update of status on public.contracts
  for each row execute function private.contract_seen_on_send();
