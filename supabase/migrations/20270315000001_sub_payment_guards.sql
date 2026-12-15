-- Paying a subcontractor safely (reviews of Dec 2026, Abdulaziz's sheet, piece 1).
--
-- 1. No payment and no work dated after today (Riyadh): a future voucher moved the bank / box
--    balances and the Qoyod entry's date. Earlier days stay allowed (no lower limit).
-- 2. One dialog = one payment: every payment dialog carries a key (client_key, unique per
--    organization); sending it again after a lost answer finds the payment already made instead
--    of paying twice (a second voucher, Qoyod job and WhatsApp). The proof path keeps doing the same
--    for payments with a transfer proof.

create or replace function private.sub_no_future_day()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- one function for both tables: read the day by name (plpgsql would resolve both fields)
  v_day date := (to_jsonb(new) ->> case tg_table_name when 'subcontractor_payments' then 'paid_on' else 'work_date' end)::date;
begin
  if v_day > (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'future date' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.sub_no_future_day() from public;

create trigger subcontractor_payments_no_future before insert or update of paid_on on public.subcontractor_payments
  for each row execute function private.sub_no_future_day();
create trigger subcontractor_work_no_future before insert or update of work_date on public.subcontractor_work
  for each row execute function private.sub_no_future_day();

alter table public.subcontractor_payments add column client_key uuid;
create unique index subcontractor_payments_client_key on public.subcontractor_payments (organization_id, client_key) where client_key is not null;
