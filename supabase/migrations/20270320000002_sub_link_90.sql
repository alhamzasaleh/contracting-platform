-- Piece 4b (Abdulaziz's sheet, Dec 2026): the subcontractor's page link is valid 90 days (it was 365) —
-- to the end of the 90th day, Riyadh — and every movement on his account extends the live link to 90
-- days from that moment, so it lives while there is work and dies by itself 90 days after the last.
--   * Movements: an agreement, recorded work (by hand, automatic, a stage payment fallen due), a payment
--     voucher, a cancelled voucher — counted by the database clock, never the date typed on them.
--   * Never shortens a link; an expired or revoked link never comes back (a new link is issued instead);
--     opening his page extends nothing (a leaked link would live for ever).
--   * Links issued before: brought to 90 days from this migration, never lengthened.
-- Non-destructive: no column change.

-- the end of the 90th day from `at` (Riyadh) = Riyadh midnight of day 91
create or replace function private.sub_link_end(p_at timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select (((p_at at time zone 'Asia/Riyadh')::date + 91)::timestamp at time zone 'Asia/Riyadh')
$$;
revoke all on function private.sub_link_end(timestamptz) from public;

-- a link issued before: at most 90 days from now
create or replace function private.sub_link_cap(p_expires timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select least(p_expires, private.sub_link_end(now()))
$$;
revoke all on function private.sub_link_cap(timestamptz) from public;

create or replace function public.issue_subcontractor_link(p_sub uuid, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.subcontractors;
  v_id uuid;
begin
  select * into s from public.subcontractors where id = p_sub for update;
  if s.id is null or not private.has_permission(s.organization_id, 'purchases.manage') or not private.has_permission(s.organization_id, 'costs.view') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- his page shows every project he works on: only someone who can see all of them may issue it
  if exists (select 1 from public.subcontractor_agreements g where g.subcontractor_id = s.id
             and not private.can_access_contract(g.organization_id, g.contract_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid link' using errcode = '22023';
  end if;
  if not s.is_active then
    raise exception 'subcontractor inactive' using errcode = '22023';
  end if;
  insert into public.subcontractor_portal_links (organization_id, subcontractor_id, token_hash, expires_at)
  values (s.organization_id, s.id, p_token_hash, private.sub_link_end(now()))
  returning id into v_id;
  update public.subcontractor_portal_links set revoked_at = now() where subcontractor_id = s.id and revoked_at is null and id <> v_id;
  return v_id;
end;
$$;
revoke all on function public.issue_subcontractor_link(uuid, text) from public, anon;
grant execute on function public.issue_subcontractor_link(uuid, text) to authenticated;

-- a movement on his account: his live links run 90 days from now (never shorter)
create or replace function private.extend_sub_link(p_sub uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.subcontractor_portal_links
  set expires_at = private.sub_link_end(now())
  where subcontractor_id = p_sub and revoked_at is null and expires_at > now()
    and expires_at < private.sub_link_end(now())
$$;
revoke all on function private.extend_sub_link(uuid) from public;

create or replace function private.sub_link_on_movement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'subcontractor_agreements' then
    perform private.extend_sub_link(new.subcontractor_id);
  else
    perform private.extend_sub_link((select g.subcontractor_id from public.subcontractor_agreements g where g.id = new.agreement_id));
  end if;
  return null;
end;
$$;
revoke all on function private.sub_link_on_movement() from public;

drop trigger if exists subcontractor_agreements_zz_link on public.subcontractor_agreements;
create trigger subcontractor_agreements_zz_link after insert on public.subcontractor_agreements
  for each row execute function private.sub_link_on_movement();
drop trigger if exists subcontractor_work_zz_link on public.subcontractor_work;
create trigger subcontractor_work_zz_link after insert on public.subcontractor_work
  for each row execute function private.sub_link_on_movement();
drop trigger if exists subcontractor_payments_zz_link on public.subcontractor_payments;
create trigger subcontractor_payments_zz_link after insert on public.subcontractor_payments
  for each row execute function private.sub_link_on_movement();
drop trigger if exists subcontractor_payments_void_zz_link on public.subcontractor_payments_void;
create trigger subcontractor_payments_void_zz_link after insert on public.subcontractor_payments_void
  for each row execute function private.sub_link_on_movement();

-- links issued before (365 days): 90 days from now at most
update public.subcontractor_portal_links set expires_at = private.sub_link_cap(expires_at)
where revoked_at is null and expires_at > private.sub_link_end(now());
