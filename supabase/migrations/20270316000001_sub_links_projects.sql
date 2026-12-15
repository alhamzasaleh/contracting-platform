-- Subcontractors move under «المشاريع» (owner, Dec 2026: «هل من الطبيعي ان مقاولين الباطن في قسم
-- المشتريات والمخزون؟!» → «اضفه في المشاريع»; Abdulaziz's sheet, piece 3). Their list is
-- /projects/subcontractors and each one has his own page /projects/subcontractors/<SC-…>.
--
-- The functions that notify about a subcontractor build their link in several places
-- (sub_due, sub_overpaid, sub_stage_moved, agreement_review, sub_adjusted — through private.notify and
-- private.member_link). Instead of redefining each of them, one rule rewrites the link of a NEW
-- notification on its way in: «/purchases/subcontractors?s=SC-…» → his page, «/purchases/subcontractors»
-- → the list. Notifications already stored keep their old link; the old address redirects in the app.
-- Nothing else changes: the same recipients, permissions and dedupe keys.

create or replace function private.notification_sub_link()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sc text;
begin
  if new.link is null or new.link not like '/purchases/subcontractors%' then
    return new;
  end if;
  v_sc := substring(new.link from '^/purchases/subcontractors\?s=(SC-[0-9]{4}-[0-9]{3,6})(#.*)?$');
  if v_sc is not null then
    new.link := '/projects/subcontractors/' || v_sc;
  elsif new.link ~ '^/purchases/subcontractors(\?.*)?(#.*)?$' then
    new.link := '/projects/subcontractors';
  end if;
  return new;
end;
$$;
revoke all on function private.notification_sub_link() from public, anon, authenticated;

drop trigger if exists notifications_sub_link on public.notifications;
create trigger notifications_sub_link
  before insert on public.notifications
  for each row execute function private.notification_sub_link();
