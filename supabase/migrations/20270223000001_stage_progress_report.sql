-- A progress report is not a handover (owner, Dec 2026: a 50 % report sent with «إرسال للعميل»
-- handed the stage over — the client was told «انتهينا من المرحلة، أكّد الاستلام»).
--
-- * Handing a stage over (awaiting_client) needs it at 100 %: a signed-in user can't send an
--   unfinished stage, nor lower a sent stage's progress.
-- * A report on an unfinished stage = `report` + `report_sent_at` (stamped by the database clock):
--   the client's page shows it, and the client gets «تحديث على مراحل العمل» (kind stage_update,
--   at most one message per stage per Riyadh day) — no deadline, nothing to confirm.

alter table public.project_stages add column if not exists report_sent_at timestamptz;

create or replace function private.stage_report_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.status = 'awaiting_client' and new.progress < 100 then
      raise exception 'stage not complete' using errcode = '22023';
    end if;
    -- a handover is never pulled back by a user (only the client's answer / a resync move it on)
    if old.status = 'awaiting_client' and new.status in ('pending', 'in_progress') then
      raise exception 'stage sent' using errcode = '22023';
    end if;
    if new.report_sent_at is distinct from old.report_sent_at then
      -- only a report on a stage still under way; the database's clock, never a typed time
      if new.report_sent_at is null or new.status not in ('pending', 'in_progress') then
        new.report_sent_at := old.report_sent_at;
      else
        new.report_sent_at := now();
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists project_stages_report_guard on public.project_stages;
create trigger project_stages_report_guard before update on public.project_stages
  for each row execute function private.stage_report_guard();

alter table public.client_messages drop constraint if exists client_messages_kind_check;
alter table public.client_messages add constraint client_messages_kind_check check (kind in (
  'receipt', 'maintenance_done', 'maintenance_received', 'maintenance_closed', 'maintenance_rejected',
  'payment_request', 'payment_late', 'transfer_rejected', 'stage_done', 'stage_final', 'measurement', 'addendum',
  'survey_booked', 'request_declined', 'partner_paid', 'sub_paid',
  'maintenance_update', 'stage_received', 'handover_done', 'warranty_ending', 'credit_due', 'refund_paid',
  'quote_pending', 'contract_pending', 'partner_reward_due', 'sub_agreement', 'salary_paid', 'document_expiry',
  'stage_update'));

create or replace function private.wa_stage_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.report_sent_at is not null and new.report_sent_at is distinct from old.report_sent_at
     and new.status in ('pending', 'in_progress') then
    perform private.message_client(new.contract_id, 'stage_update', jsonb_build_object('stage', new.name),
      'stage_update:' || new.id || ':' || to_char(new.report_sent_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD'));
  end if;
  return null;
end;
$$;
revoke all on function private.wa_stage_report() from public, anon, authenticated;
drop trigger if exists project_stages_wa_report on public.project_stages;
create trigger project_stages_wa_report after update of report_sent_at on public.project_stages
  for each row execute function private.wa_stage_report();

-- the client's page shows a stage's report once it was sent: handed over, or a progress report
create or replace function public.portal_execution(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
begin
  if not private.portal_token_ok(p_token) or p_number is null or char_length(p_number) > 30 then
    return null;
  end if;
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null then
    return null;
  end if;
  return jsonb_build_object(
    'stages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'seq', s.seq, 'name', s.name, 'status', s.status, 'progress', s.progress, 'is_final', s.is_final,
        'report', case when s.status in ('awaiting_client', 'confirmed') or s.report_sent_at is not null then s.report end,
        'sent_at', s.sent_at, 'deemed_at', s.deemed_at, 'confirmed_at', s.confirmed_at, 'confirmed_name', s.confirmed_name,
        'photos', coalesce((select jsonb_agg(ph order by ph) from (
            select unnest(u.photos) as ph from public.progress_updates u
            where u.stage_id = s.id and u.visible_to_client order by u.created_at desc limit 4) x), '[]'::jsonb)
      ) order by s.seq)
      from public.project_stages s where s.contract_id = v_link.contract_id), '[]'::jsonb),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'photos', n.photos, 'status', n.status, 'reply', n.reply,
                                          'stage_id', n.stage_id, 'created_at', n.created_at) order by n.created_at desc)
      from public.client_notes n where n.contract_id = v_link.contract_id), '[]'::jsonb),
    'org_id', (select organization_id from public.contracts where id = v_link.contract_id),
    'contract_id', v_link.contract_id
  );
end;
$$;
