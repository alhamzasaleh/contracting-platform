-- Piece 4a (Abdulaziz's sheet, Dec 2026): the subcontractor's phone is his contact for WhatsApp — his
-- agreement, «paid», his page link all go to it, and `private.message_to` drops a number with a leading 0.
-- The app saved only 05… as 9665…, so 00966…, +966 05…, 5… and landlines were kept as typed.
-- Non-destructive: no column change.
--   * Signed-in users can't add a subcontractor without a phone, empty a saved one, or write a number
--     WhatsApp can't reach (the client's rule); the same for an external team's contact phone, which
--     follows its subcontractor's. Rows the database makes or syncs by itself (an external team, a
--     labour rate, a read quote) may stay without one.
--   * Stored numbers in a clear form become 9665… (or the international number without 00); anything
--     else stays as it is and the screens say WhatsApp can't reach it.

-- the client's rule in SQL: any Saudi mobile form → 9665…, 00… international; anything unclear unchanged
create or replace function private.norm_phone(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare d text;
begin
  if p is null then return null; end if;
  d := regexp_replace(p, '\D', '', 'g');
  if d like '00%' then d := substr(d, 3); end if;
  if d like '9660%' then d := '966' || substr(d, 5); end if;
  if d ~ '^05\d{8}$' then d := '966' || substr(d, 2);
  elsif d ~ '^5\d{8}$' then d := '966' || d;
  end if;
  return case when d ~ '^[1-9]\d{7,14}$' then d else p end;
end;
$$;
revoke all on function private.norm_phone(text) from public;

-- invoker: it checks who is writing (a definer would always run as the owner)
create or replace function private.sub_phone_rule()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' then return new; end if;
  if new.phone is null then
    if tg_op = 'INSERT' or old.phone is not null then
      raise exception 'subcontractor phone required' using errcode = '23502';
    end if;
  elsif (tg_op = 'INSERT' or new.phone is distinct from old.phone) and (new.phone !~ '^[1-9][0-9]{7,14}$' or new.phone like '9660%') then
    raise exception 'subcontractor phone invalid' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists subcontractors_phone_rule on public.subcontractors;
create trigger subcontractors_phone_rule before insert or update of phone on public.subcontractors
  for each row execute function private.sub_phone_rule();

create or replace function private.team_phone_rule()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user <> 'authenticated' then return new; end if;
  -- a new external team (or one switched to external) becomes a subcontractor (team_to_subcontractor): his phone is asked here (Munira)
  if new.kind = 'external' and new.subcontractor_id is null and new.contact_phone is null
     and (tg_op = 'INSERT' or old.kind is distinct from 'external') then
    raise exception 'subcontractor phone required' using errcode = '23502';
  end if;
  -- a subcontractor's team: emptying it would empty his contact phone through the sync
  if new.contact_phone is null and tg_op = 'UPDATE' and old.contact_phone is not null and new.subcontractor_id is not null then
    raise exception 'subcontractor phone required' using errcode = '23502';
  end if;
  if new.contact_phone is not null and (tg_op = 'INSERT' or new.contact_phone is distinct from old.contact_phone)
     and (new.contact_phone !~ '^[1-9][0-9]{7,14}$' or new.contact_phone like '9660%') then
    raise exception 'team phone invalid' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists teams_phone_rule on public.teams;
create trigger teams_phone_rule before insert or update of contact_phone, kind on public.teams
  for each row execute function private.team_phone_rule();

-- stored numbers in a clear form. A team linked to a subcontractor follows him (the sync copies his
-- phone to it); writing its phone would copy the team's phone AND name back onto him (Munira), so only
-- teams with no subcontractor are cleaned here.
create or replace function private.normalize_contact_phones()
returns void
language sql
set search_path = ''
as $$
  update public.subcontractors set phone = private.norm_phone(phone)
  where phone is not null and private.norm_phone(phone) <> phone;
  update public.teams set contact_phone = private.norm_phone(contact_phone)
  where subcontractor_id is null and contact_phone is not null and private.norm_phone(contact_phone) <> contact_phone;
$$;
revoke all on function private.normalize_contact_phones() from public;

select private.normalize_contact_phones();
