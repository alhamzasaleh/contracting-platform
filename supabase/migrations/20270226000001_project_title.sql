-- «اسم المشروع» (owner, Dec 2026: «I wrote the project's name — مجلس السهلي — why isn't it on the quote?").
-- The name is typed once, as the survey's title. Every quote built on the survey carries it in
-- quotes.title, following the survey while no contract has been sent from the quote; once a
-- contract is sent / accepted the name is frozen with it. The contract, the client page and every
-- document read the project name from its quote.

-- a new quote takes its survey's title (when none was given)
create or replace function private.quote_title_from_survey()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(btrim(new.title), '') = '' and new.survey_id is not null then
    select nullif(btrim(s.title), '') into new.title from public.surveys s where s.id = new.survey_id;
  end if;
  return new;
end;
$$;
revoke all on function private.quote_title_from_survey() from public, anon, authenticated;
drop trigger if exists quotes_title_from_survey on public.quotes;
create trigger quotes_title_from_survey before insert on public.quotes
  for each row execute function private.quote_title_from_survey();

-- the survey's title renamed: its quotes follow, unless the client accepted the offer on his page or a
-- contract was sent / accepted from them (the name he agreed to stays)
create or replace function private.survey_title_to_quotes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.quote_title', 'on', true);
  update public.quotes q set title = nullif(btrim(new.title), '')
  where q.survey_id = new.id
    and q.title is distinct from nullif(btrim(new.title), '')
    and q.client_decision is distinct from 'accepted'
    and not exists (select 1 from public.contracts c where c.quote_id = q.id and c.status in ('sent', 'accepted'));
  perform set_config('app.quote_title', '', true);
  return null;
end;
$$;
revoke all on function private.survey_title_to_quotes() from public, anon, authenticated;
drop trigger if exists surveys_title_to_quotes on public.surveys;
create trigger surveys_title_to_quotes after update of title on public.surveys
  for each row when (old.title is distinct from new.title) execute function private.survey_title_to_quotes();

-- users never write the name: it comes from the survey only (invoker — current_user is the caller)
create or replace function private.guard_quote_title()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') and new.title is distinct from old.title
     and coalesce(current_setting('app.quote_title', true), '') <> 'on' then
    new.title := old.title;
  end if;
  return new;
end;
$$;
drop trigger if exists quotes_guard_title on public.quotes;
create trigger quotes_guard_title before update of title on public.quotes
  for each row execute function private.guard_quote_title();

-- quotes made before: their survey's title
update public.quotes q set title = nullif(btrim(s.title), '')
from public.surveys s
where s.id = q.survey_id and coalesce(btrim(q.title), '') = '' and coalesce(btrim(s.title), '') <> '';

-- the contract keeps the project's name too (project pages, lists and documents read contracts,
-- not quotes): taken from its quote when made, following it while the contract is a draft; set
-- only by the database
alter table public.contracts add column if not exists title text check (char_length(title) <= 160);

create or replace function private.contract_title()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    select q.title into new.title from public.quotes q where q.id = new.quote_id;
  elsif new.title is distinct from old.title and coalesce(current_setting('app.contract_title', true), '') <> 'on' then
    new.title := old.title;
  end if;
  return new;
end;
$$;
revoke all on function private.contract_title() from public, anon, authenticated;
drop trigger if exists contracts_title on public.contracts;
create trigger contracts_title before insert or update on public.contracts
  for each row execute function private.contract_title();

create or replace function private.quote_title_to_contracts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.contract_title', 'on', true);
  update public.contracts set title = new.title where quote_id = new.id and status = 'draft' and title is distinct from new.title;
  perform set_config('app.contract_title', '', true);
  return null;
end;
$$;
revoke all on function private.quote_title_to_contracts() from public, anon, authenticated;
drop trigger if exists quotes_title_to_contracts on public.quotes;
create trigger quotes_title_to_contracts after update of title on public.quotes
  for each row when (old.title is distinct from new.title) execute function private.quote_title_to_contracts();

select set_config('app.contract_title', 'on', true);
update public.contracts c set title = q.title from public.quotes q where q.id = c.quote_id and c.title is distinct from q.title;
select set_config('app.contract_title', '', true);

-- the project's name for a token-checked client page: its quote's title
create or replace function private.portal_project_title(p_number text, p_token text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when c.id is not null then c.title else q.title end
  from private.portal_link(p_number, p_token) l
  left join public.contracts c on c.id = l.contract_id
  left join public.quotes q on q.id = coalesce(c.quote_id, l.quote_id)
  where l.id is not null
$$;
revoke all on function private.portal_project_title(text, text) from public, anon, authenticated;

-- the client page's view carries the project's name (every client-page document reads it)
alter function public.portal_view(text, text) rename to portal_view_core;
alter function public.portal_view_core(text, text) set schema private;
revoke all on function private.portal_view_core(text, text) from public, anon, authenticated, service_role;

create function public.portal_view(p_number text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_out jsonb := private.portal_view_core(p_number, p_token);
begin
  if v_out is null then return null; end if;
  return v_out || jsonb_build_object('project', private.portal_project_title(p_number, p_token));
end;
$$;
revoke all on function public.portal_view(text, text) from public, anon, authenticated;
grant execute on function public.portal_view(text, text) to service_role;
