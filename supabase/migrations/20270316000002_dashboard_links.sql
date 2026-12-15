-- =============================================================================
-- The staff home moved to /dashboard; "/" is always the public site (Saleh, Dec 2026). A notification
-- whose link is the bare address (an approval whose item was deleted — private.approval_target falls back
-- to '/' — and older reminders) opens the dashboard instead. Non-destructive: only links equal to "/".
-- =============================================================================
create or replace function private.notification_home_link()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.link ~ '^/([?#].*)?$' then
    new.link := '/dashboard';
  end if;
  return new;
end;
$$;
revoke all on function private.notification_home_link() from public, anon, authenticated;

drop trigger if exists notifications_home_link on public.notifications;
create trigger notifications_home_link
  before insert on public.notifications
  for each row execute function private.notification_home_link();

update public.notifications set link = '/dashboard' where link ~ '^/([?#].*)?$';
