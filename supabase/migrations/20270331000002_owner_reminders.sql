-- Piece 5د-2 (Abdulaziz's sheet, Dec 2026): reminders of the owner's advances to himself.
-- * with a back-by day: on that day, then 7 and 30 days after; without one: 30 / 60 / 90 days after the advance
-- * to the owner only, while something of it is still owed (the oldest advance repaid first); drawings, deposits
--   and cancelled vouchers never remind
-- * one row per advance and step (dedupe owner_advance:<id>:<n>), the Riyadh day; a job that missed days sends
--   the latest step due, once

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring', 'sub_payment_not_received', 'sub_agreement_signed', 'owner_advance'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in (
  'approval', 'client_note', 'stage_confirmed', 'contract_accepted', 'addendum_accepted', 'payment_received', 'payment_late',
  'doc_expiry', 'approval_reminder', 'maintenance_request', 'project_delay', 'project_over_budget', 'project_losing', 'missed_visit',
  'agreement_review', 'quote_accepted', 'quote_changes_requested', 'quote_rejected', 'commission_due',
  'measurement_approved', 'measurement_objected', 'measurement_waiting', 'measurement_credit', 'commission_overpaid',
  'price_rise', 'price_drop', 'price_stale', 'quote_price_rise', 'quote_opened', 'contract_opened', 'service_request', 'transfer_proof',
  'wa_message', 'quote_needs_vat', 'subcontractor_due', 'subcontractor_payday', 'maintenance_sub_reply', 'sub_backcharge',
  'sub_link_expiring', 'sub_payment_not_received', 'sub_agreement_signed', 'owner_advance'));

create or replace function public.run_owner_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  o record;
  a record;
  u record;
  v_steps date[];
  v_n int;
  v_count int := 0;
begin
  for o in select distinct m.organization_id as org from public.owner_movements m where m.status = 'live' and m.kind = 'advance' loop
    for a in select * from private.owner_advances_due(o.org) loop
      v_steps := case when a.due_on is not null
        then array[a.due_on, a.due_on + 7, a.due_on + 30]
        else array[a.moved_on + 30, a.moved_on + 60, a.moved_on + 90] end;
      v_n := null;
      for i in reverse 3..1 loop
        if v_steps[i] <= v_today then v_n := i; exit; end if;
      end loop;
      if v_n is null then
        continue;
      end if;
      for u in select ms.user_id from public.memberships ms where ms.organization_id = o.org and ms.status = 'active' and ms.role = 'owner' loop
        perform private.notify_member(o.org, u.user_id, 'owner_advance',
          jsonb_build_object('number', a.number, 'amount', a.left_amount, 'moved_on', a.moved_on, 'due_on', a.due_on, 'step', v_n,
                             'days', case when a.due_on is not null then v_today - a.due_on else v_today - a.moved_on end),
          '/reports?tab=owner', 'owner_advance:' || a.id || ':' || v_n);
        v_count := v_count + 1;
      end loop;
    end loop;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.run_owner_reminders() from public, anon, authenticated;
grant execute on function public.run_owner_reminders() to service_role;
