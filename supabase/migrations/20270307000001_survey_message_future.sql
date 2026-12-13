-- A survey visit tells the client only while it is still ahead (owner, Dec 2026):
-- a visit dated before today, today without a time, or today at a time already past
-- (a visit recorded after the fact) sends nothing. Riyadh time.
-- A visit moved before its message went out: the old message is never sent
-- (`visit_moved`). The sender checks the time again (`visitPassed()` in flush).
create or replace function private.wa_survey_visit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cl record;
  v_now timestamp := now() at time zone 'Asia/Riyadh';
begin
  if tg_op = 'UPDATE' and (new.visit_date is distinct from old.visit_date or new.visit_time is distinct from old.visit_time) then
    update public.client_messages
      set status = 'failed', last_error = 'visit_moved', claimed_until = null
      where organization_id = new.organization_id and kind = 'survey_booked' and status = 'queued'
        and dedupe_key like 'survey:' || new.id || ':%';
  end if;
  if new.visit_date is null or new.visit_date < v_now::date then
    return null;
  end if;
  if new.visit_date = v_now::date and (new.visit_time is null or new.visit_time <= v_now::time) then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.visit_date is not distinct from old.visit_date and new.visit_time is not distinct from old.visit_time then
    return null;
  end if;
  select c.phone, c.name into cl from public.clients c where c.id = new.client_id;
  perform private.message_to(new.organization_id, null, cl.phone, cl.name, 'survey_booked',
    jsonb_build_object('date', new.visit_date, 'time', new.visit_time),
    'survey:' || new.id || ':' || new.visit_date || ':' || coalesce(new.visit_time::text, ''));
  return null;
end;
$$;
