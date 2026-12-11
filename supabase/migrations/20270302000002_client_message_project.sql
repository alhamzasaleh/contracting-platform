-- Automatic WhatsApp names the project, never our numbering (owner, Dec 2026: «clients don't know our
-- numbers»). The database queues messages with our numbers only (contract / quote / project); the
-- sender asks this function, when it sends, for the project the message is about: its own name
-- (`title`, from the survey's «اسم المشروع»), its work (`service`) and the client's name (for a
-- success partner's / subcontractor's message, who deal with several clients).
-- Read at send time, so a project renamed before the message goes out is sent with its new name.

create or replace function public.client_message_project(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  m record;
  r jsonb;
  v_no text;
begin
  select x.organization_id, x.contract_id, x.params into m from public.client_messages x where x.id = p_id;
  if m.organization_id is null then
    return null;
  end if;
  -- the contract: the message's own, else the number it names (partner / subcontractor messages)
  v_no := coalesce(m.params ->> 'contract', m.params ->> 'project');
  select jsonb_build_object('title', nullif(btrim(c.title), ''), 'service', c.service, 'client', cl.name) into r
  from public.contracts c join public.clients cl on cl.id = c.client_id
  where c.organization_id = m.organization_id
    and (c.id = m.contract_id or (m.contract_id is null and v_no like 'C-%' and c.number = v_no))
  limit 1;
  if r is not null then
    return r;
  end if;
  -- a quote (the «no answer yet» reminder names the quote's number)
  v_no := m.params ->> 'number';
  if v_no like 'Q-%' then
    select jsonb_build_object('title', nullif(btrim(q.title), ''), 'service', q.service, 'client', cl.name) into r
    from public.quotes q join public.clients cl on cl.id = q.client_id
    where q.organization_id = m.organization_id and q.number = v_no;
  end if;
  return r;
end;
$$;
revoke all on function public.client_message_project(uuid) from public, anon, authenticated;
grant execute on function public.client_message_project(uuid) to service_role;
