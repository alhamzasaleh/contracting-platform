-- Piece 4هـ-3 (Abdulaziz's sheet, Saleh's decision «أ», Dec 2026), stage A: deducting a repair cost from a
-- VAT-registered subcontractor issues OUR tax invoice to him — the repair cost (net) + VAT at the company rate,
-- taken off his balance whole (600.00 → 90.00 → 690.00); the project's cost goes down by the net only.
--   * taxed when the company and the subcontractor both have a VAT number; his address is then required
--     (a tax invoice to a company names the buyer's address) — refused before anything is written.
--   * the invoice is issued when the deduction is approved (the owner's own at once), from the same INV- series
--     as the clients' (`invoices.party = 'subcontractor'`, `backcharge_id`), seller and buyer snapshotted, no bank
--     account (settled by offset); a pending / rejected one issues nothing and uses no number.
--   * his tax standing changed between recording and approving (registered, his address emptied, the rate):
--     approval refused — cancel it and record it again.
--   * cancelled after approval (the owner): a credit note from the CN- series for the whole invoice, which stays.
--   * the client never sees them: every client-page reader of invoices / credit notes reads party 'client';
--     nothing to WhatsApp, nothing to Qoyod (not linked; the accountant confirms the entry first).

-- his address and city on his card (the buyer of a tax invoice)
alter table public.subcontractors
  add column if not exists address text check (address is null or char_length(btrim(address)) between 4 and 300),
  add column if not exists city text check (city is null or char_length(btrim(city)) between 1 and 80);

-- the deduction's split: net (the repair cost charged), VAT, amount = net + VAT (what leaves his balance)
alter table public.subcontractor_backcharges
  add column if not exists net numeric(14, 2),
  add column if not exists vat numeric(14, 2) not null default 0 check (vat >= 0),
  add column if not exists vat_percent numeric(5, 2) not null default 0 check (vat_percent between 0 and 100),
  -- its tax standing when recorded: taxed = our invoice on approval, even when a tiny cost's VAT rounds to 0.00 (Munira)
  add column if not exists taxed boolean not null default false;
alter table public.subcontractor_backcharges disable trigger user;
update public.subcontractor_backcharges set net = amount where net is null;
alter table public.subcontractor_backcharges enable trigger user;
alter table public.subcontractor_backcharges alter column net set not null;
alter table public.subcontractor_backcharges add constraint subcontractor_backcharges_split check (net > 0 and abs(net + vat - amount) <= 0.005);

-- invoices and credit notes: to a client (as before) or to a subcontractor for a deduction
alter table public.invoices
  add column if not exists party text not null default 'client' check (party in ('client', 'subcontractor')),
  add column if not exists backcharge_id uuid unique references public.subcontractor_backcharges (id) on delete restrict,
  add column if not exists subcontractor_id uuid references public.subcontractors (id) on delete restrict;
do $$
declare v text;
begin
  -- the old «a payment or an addendum» check: one of the three now
  for v in select conname from pg_constraint where conrelid = 'public.invoices'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) ilike '%payment_id IS NULL%addendum_id IS NULL%' loop
    execute format('alter table public.invoices drop constraint %I', v);
  end loop;
end $$;
alter table public.invoices add constraint invoices_source check (
  num_nonnulls(payment_id, addendum_id, backcharge_id) = 1
  and (party = 'subcontractor') = (backcharge_id is not null)
  and (party = 'subcontractor') = (subcontractor_id is not null));
create index if not exists invoices_subcontractor_idx on public.invoices (subcontractor_id) where subcontractor_id is not null;

alter table public.credit_notes
  add column if not exists party text not null default 'client' check (party in ('client', 'subcontractor')),
  add column if not exists backcharge_id uuid unique references public.subcontractor_backcharges (id) on delete restrict,
  add column if not exists subcontractor_id uuid references public.subcontractors (id) on delete restrict;
alter table public.credit_notes add constraint credit_notes_source check (
  (party = 'subcontractor') = (backcharge_id is not null) and (party = 'subcontractor') = (subcontractor_id is not null)
  and (party = 'client' or (measurement_id is null and payment_id is null)));

alter table public.subcontractor_backcharges
  add column if not exists invoice_id uuid unique references public.invoices (id) on delete restrict,
  add column if not exists credit_note_id uuid unique references public.credit_notes (id) on delete restrict,
  -- their numbers, kept on the deduction: whoever sees it sees them as text (a link only with finance.view, rule 11)
  add column if not exists invoice_number text,
  add column if not exists credit_note_number text;

-- whether a deduction from him carries VAT now: both registered; 'no_address' when it would but his address is missing
create or replace function private.backcharge_tax(p_org uuid, p_sub uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when o.vat_number is null or s.vat_number is null then 'none'
              when nullif(btrim(coalesce(s.address, '')), '') is null then 'no_address'
              else 'taxed' end
  from public.organizations o, public.subcontractors s
  where o.id = p_org and s.id = p_sub and s.organization_id = p_org
$$;
revoke all on function private.backcharge_tax(uuid, uuid) from public;

-- the deduction dialog: whether a deduction from each of these subcontractors would carry VAT, and at which rate
-- (who may record or decide one; nothing else of his is returned)
create or replace function public.backcharge_tax_of(p_org uuid, p_subs uuid[])
returns table (subcontractor_id uuid, tax text, rate numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_permission(p_org, 'costs.view')
     or not (private.has_permission(p_org, 'finance.manage') or private.has_permission(p_org, 'approvals.decide')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select s.id, private.backcharge_tax(p_org, s.id), private.sub_vat_rate(p_org)
    from public.subcontractors s where s.organization_id = p_org and s.id = any (p_subs);
end;
$$;
revoke all on function public.backcharge_tax_of(uuid, uuid[]) from public, anon;
grant execute on function public.backcharge_tax_of(uuid, uuid[]) to authenticated;

-- our tax invoice to him for an approved deduction with VAT (once)
create or replace function private.issue_backcharge_invoice(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.subcontractor_backcharges;
  o public.organizations;
  s public.subcontractors;
  c public.contracts;
  v_client text;
  v_day date := (now() at time zone 'Asia/Riyadh')::date;
  v_inv uuid;
begin
  select * into b from public.subcontractor_backcharges where id = p_id;
  if b.id is null or b.status <> 'approved' or not b.taxed or b.invoice_id is not null then
    return;
  end if;
  select * into o from public.organizations where id = b.organization_id;
  select * into s from public.subcontractors where id = b.subcontractor_id;
  select * into c from public.contracts where id = b.contract_id;
  select cl.name into v_client from public.clients cl where cl.id = c.client_id;
  insert into public.invoices (organization_id, contract_id, backcharge_id, subcontractor_id, party, kind, issue_date, due_date, description,
                               seller, buyer, subtotal, vat_percent, vat, total)
  values (b.organization_id, b.contract_id, b.id, b.subcontractor_id, 'subcontractor', 'tax', v_day, v_day,
          left('تحميل تكلفة إصلاح عيب في أعمالكم خلال فترة الضمان، مشروع «' || coalesce(v_client, '') || coalesce(' · ' || nullif(btrim(c.title), ''), '')
               || '»، بعد اعتذاركم عن الإصلاح', 300),
          jsonb_build_object('name', o.name, 'legal_name', o.legal_name, 'cr_number', o.cr_number, 'vat_number', o.vat_number,
                             'address', o.address, 'city', o.city, 'phone', o.phone),
          jsonb_build_object('name', s.name, 'vat_number', s.vat_number, 'cr_number', s.cr_number, 'address', s.address, 'city', s.city),
          b.net, b.vat_percent, b.vat, b.amount)
  returning id into v_inv;
  update public.subcontractor_backcharges set invoice_id = v_inv, invoice_number = (select i.number from public.invoices i where i.id = v_inv) where id = b.id;
end;
$$;
revoke all on function private.issue_backcharge_invoice(uuid) from public;

-- recording: the split, the address, the cap on the cost before VAT
create or replace function public.record_sub_backcharge(p_request uuid, p_sub uuid, p_amount numeric, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.maintenance_requests;
  s public.subcontractors;
  v_forward uuid;
  v_last text;
  v_agreement uuid;
  v_live numeric;
  v_owner boolean;
  b public.subcontractor_backcharges;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_tax text;
  v_rate numeric := 0;
  v_vat numeric := 0;
begin
  select * into m from public.maintenance_requests where id = p_request for update;
  if m.id is null or not private.has_permission(m.organization_id, 'finance.manage') or not private.has_permission(m.organization_id, 'costs.view')
     or not private.can_access_contract(m.organization_id, m.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or char_length(coalesce(v_note, '')) > 500 then
    raise exception 'invalid backcharge' using errcode = '22023';
  end if;
  if m.status not in ('resolved', 'closed') then
    raise exception 'repair not done' using errcode = '22023';
  end if;
  -- covered by the warranty on a contract with one (the company paid for it)
  if not m.covered or coalesce((select c.warranty_months from public.contracts c where c.id = m.contract_id), 0) <= 0 then
    raise exception 'request not covered' using errcode = '22023';
  end if;
  -- he declined this very request (4هـ-1's record): the proof that he was asked — and it is his LAST word on
  -- it: asked again and accepted / finished, nothing is taken off him (bug-hunter, criterion 7)
  select f.id, f.status into v_forward, v_last from public.maintenance_forwards f
  where f.maintenance_id = m.id and f.subcontractor_id = p_sub
  order by f.created_at desc limit 1;
  if v_forward is null or v_last <> 'declined' then
    raise exception 'he did not decline it' using errcode = '22023';
  end if;
  select * into s from public.subcontractors where id = p_sub and organization_id = m.organization_id;
  -- piece 4هـ-3: both registered → our tax invoice, cost + VAT; his address is needed on it (nothing written without it)
  v_tax := private.backcharge_tax(m.organization_id, p_sub);
  if v_tax = 'no_address' then
    raise exception 'subcontractor address missing' using errcode = '22023';
  end if;
  if v_tax = 'taxed' then
    v_rate := private.sub_vat_rate(m.organization_id);
    v_vat := round(p_amount * v_rate / 100, 2);
  end if;
  -- his agreement on that project: the running one, else his latest there
  select a.id into v_agreement from public.subcontractor_agreements a
  where a.contract_id = m.contract_id and a.subcontractor_id = p_sub
  order by (a.status = 'active') desc, a.created_at desc limit 1;
  if v_agreement is null then
    raise exception 'subcontractor not on this project' using errcode = '22023';
  end if;
  if exists (select 1 from public.subcontractor_backcharges x where x.maintenance_id = m.id and x.subcontractor_id = p_sub and x.status in ('pending', 'approved')) then
    raise exception 'already deducted' using errcode = '22023';
  end if;
  -- never more than the repair cost us: every live deduction on this request together, before VAT
  select coalesce(sum(x.net), 0) into v_live from public.subcontractor_backcharges x where x.maintenance_id = m.id and x.status in ('pending', 'approved');
  if coalesce(m.cost, 0) <= 0 or v_live + p_amount > m.cost + 0.005 then
    raise exception 'more than the repair cost' using errcode = '22023';
  end if;
  v_owner := private.is_owner(m.organization_id);
  insert into public.subcontractor_backcharges (organization_id, subcontractor_id, agreement_id, contract_id, maintenance_id, forward_id, amount, net, vat, vat_percent, taxed, note,
                                                status, decided_at, decided_by, auto, created_by)
  values (m.organization_id, p_sub, v_agreement, m.contract_id, m.id, v_forward, p_amount + v_vat, p_amount, v_vat, v_rate, v_tax = 'taxed', v_note,
          case when v_owner then 'approved' else 'pending' end, case when v_owner then now() end, case when v_owner then auth.uid() end, v_owner, auth.uid())
  returning * into b;
  if not v_owner then
    perform private.backcharge_notify(b);
  else
    perform private.issue_backcharge_invoice(b.id);
  end if;
  return b.id;
end;
$$;

-- deciding: its tax standing re-checked, the invoice issued on approval
create or replace function public.decide_sub_backcharge(p_id uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.subcontractor_backcharges;
  v_tax text;
begin
  select * into b from public.subcontractor_backcharges where id = p_id for update;
  if b.id is null or not private.has_permission(b.organization_id, 'approvals.decide') or not private.has_permission(b.organization_id, 'costs.view')
     or not private.can_access_contract(b.organization_id, b.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if b.status <> 'pending' then
    raise exception 'already decided' using errcode = '22023';
  end if;
  -- approving re-checks what recording checked (Munira): the repair done, covered, and his LAST word on the
  -- request a refusal — reopened and sent to him again, he may have fixed it himself
  if p_approve then
    if not exists (select 1 from public.maintenance_requests m where m.id = b.maintenance_id and m.status in ('resolved', 'closed') and m.covered) then
      raise exception 'repair not done' using errcode = '22023';
    end if;
    if coalesce((select f.status from public.maintenance_forwards f where f.maintenance_id = b.maintenance_id and f.subcontractor_id = b.subcontractor_id
                 order by f.created_at desc limit 1), '') <> 'declined' then
      raise exception 'he did not decline it' using errcode = '22023';
    end if;
  end if;
  -- its amounts were worked out on his tax standing then: changed since (registered, his address emptied, the
  -- rate) → refused, cancel it and record it again (piece 4هـ-3, rule 4)
  if p_approve then
    v_tax := private.backcharge_tax(b.organization_id, b.subcontractor_id);
    if (v_tax <> 'none') <> b.taxed or v_tax = 'no_address'
       or (b.taxed and private.sub_vat_rate(b.organization_id) <> b.vat_percent) then
      raise exception 'tax status changed' using errcode = '22023';
    end if;
  end if;
  update public.subcontractor_backcharges
  set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now(), decided_by = auth.uid()
  where id = b.id;
  if p_approve then
    perform private.issue_backcharge_invoice(b.id);
  end if;
end;
$$;

-- cancelling after approval: a credit note on its invoice
create or replace function public.cancel_sub_backcharge(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.subcontractor_backcharges;
  i public.invoices;
  v_cn uuid;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into b from public.subcontractor_backcharges where id = p_id for update;
  if b.id is null or not private.can_access_contract(b.organization_id, b.contract_id)
     or not (case b.status when 'approved' then private.is_owner(b.organization_id)
                           when 'pending' then private.has_permission(b.organization_id, 'finance.manage') and private.has_permission(b.organization_id, 'costs.view')
                           else false end) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 300 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  -- its invoice stays; a credit note for all of it (piece 4هـ-3, rule 7 — never partial)
  if b.invoice_id is not null then
    select * into i from public.invoices where id = b.invoice_id;
    insert into public.credit_notes (organization_id, contract_id, invoice_id, backcharge_id, subcontractor_id, party, kind, issue_date, description,
                                     seller, buyer, subtotal, vat_percent, vat, total)
    values (i.organization_id, i.contract_id, i.id, b.id, b.subcontractor_id, 'subcontractor', i.kind, (now() at time zone 'Asia/Riyadh')::date,
            left('إلغاء تحميل تكلفة الإصلاح: ' || v_reason, 300), i.seller, i.buyer, i.subtotal, i.vat_percent, i.vat, i.total)
    returning id into v_cn;
  end if;
  -- an approved one cancelled: the vouchers that counted it count it no more, so «left after» stays his
  -- statement's (Munira) — as cancelling a voucher lowers paid_before of the later ones. Only ITS share comes off
  -- each voucher (its offsets on that agreement by the voucher's day, and what of it was still with us on its own
  -- agreement), taken before its offsets go: recounting from today's offsets would drop offsets settled again
  -- since (Munira, round 2)
  if b.status = 'approved' then
    perform set_config('app.sub_taken', 'on', true);
    update public.subcontractor_payments p
    set taken_then = greatest(0, p.taken_then - least(b.amount,
          coalesce((select sum(o.amount) from public.subcontractor_payments o
                    where o.backcharge_id = b.id and o.method = 'offset' and o.agreement_id = p.agreement_id and o.paid_on <= p.paid_on), 0)
          + case when b.agreement_id = p.agreement_id
                 then greatest(0, b.amount - coalesce((select sum(o.amount) from public.subcontractor_payments o where o.backcharge_id = b.id and o.method = 'offset'), 0))
                 else 0 end))
    where p.agreement_id in (select a.id from public.subcontractor_agreements a where a.subcontractor_id = b.subcontractor_id)
      and p.method <> 'offset' and p.taken_then > 0
      and b.decided_at <= p.created_at and (b.decided_at at time zone 'Asia/Riyadh')::date <= p.paid_on;
    perform set_config('app.sub_taken', 'off', true);
  end if;
  update public.subcontractor_backcharges
  set status = 'cancelled', cancel_reason = v_reason, cancelled_at = now(), cancelled_by = auth.uid(), credit_note_id = coalesce(v_cn, credit_note_id),
      credit_note_number = coalesce((select n.number from public.credit_notes n where n.id = v_cn), credit_note_number)
  where id = b.id;
end;
$$;

-- the repair cost never under what was charged for it, before VAT
create or replace function private.maintenance_cost_backcharged()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.cost is distinct from old.cost or new.covered is distinct from old.covered then
    if exists (select 1 from public.subcontractor_backcharges b where b.maintenance_id = new.id and b.status in ('pending', 'approved'))
       and (not new.covered or coalesce(new.cost, 0) + 0.005 < (select sum(b.net) from public.subcontractor_backcharges b where b.maintenance_id = new.id and b.status in ('pending', 'approved'))) then
      raise exception 'cost below the deduction' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

-- the project's cost lowered by the net only
create or replace function private.project_actuals(p_contract uuid)
returns table (materials numeric, subcontractors numeric, labour numeric, maintenance numeric, commission numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(m.quantity * m.unit_cost) from public.inventory_movements m where m.contract_id = p_contract), 0)
    + coalesce((select sum(l.amount * case when not coalesce(p.vat_in_cost, false) or p.subtotal = 0 then 1 else p.total / p.subtotal end)
                from public.purchases p
                join public.purchase_lines l on l.purchase_id = p.id and l.kind = 'expense'
                where p.contract_id = p_contract and p.status = 'recorded'), 0)
    + coalesce((select sum(e.amount) from public.petty_cash_entries e where e.contract_id = p_contract and e.kind = 'expense'), 0)
    - private.contract_vat_recovered(p_contract),
    coalesce((select sum(w.net + case when o.vat_since is not null and (o.vat_since at time zone 'Asia/Riyadh')::date <= w.work_date then 0 else w.vat end)
              from public.subcontractor_work w
              join public.subcontractor_agreements g on g.id = w.agreement_id
              join public.organizations o on o.id = g.organization_id
              where g.contract_id = p_contract), 0)
    -- a repair cost taken back from the subcontractor who declined it (piece 4هـ-2)
    -- before VAT (piece 4هـ-3): the VAT on our invoice to him is output VAT, neither income nor cost
    - coalesce((select sum(b.net) from public.subcontractor_backcharges b where b.contract_id = p_contract and b.status = 'approved'), 0),
    private.project_labour(p_contract),
    coalesce((select sum(r.cost) from public.maintenance_requests r where r.contract_id = p_contract and r.covered), 0),
    coalesce((select sum(k.amount) from public.commission_payments k where k.contract_id = p_contract), 0)
$$;

-- his registration dated back over a deduction taken without VAT (one with VAT is right)
create or replace function private.sub_vat_since_backcharge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.vat_number is not null and new.vat_since is not null
     and (tg_op = 'INSERT' or old.vat_number is null or new.vat_since is distinct from old.vat_since)
     and exists (select 1 from public.subcontractor_backcharges b
                 join public.organizations o on o.id = b.organization_id
                 where b.subcontractor_id = new.id and b.status = 'approved' and b.vat = 0
                   -- taken without VAT while the company was registered (4هـ-3: one with VAT was right)
                   and o.vat_since is not null and o.vat_since <= b.decided_at
                   and (b.decided_at at time zone 'Asia/Riyadh')::date >= new.vat_since) then
    raise exception 'vat date has backcharges' using errcode = '22023';
  end if;
  return new;
end;
$$;

create or replace function private.document_bank()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_issued text[] := case tg_table_name when 'contracts' then array['sent', 'accepted'] else array['sent', 'accepted'] end;
  -- an addendum «rejected» was refused at the internal approval: never sent, still a draft
  v_draft text[] := case tg_table_name when 'contracts' then array['draft'] else array['draft', 'pending_approval', 'approved', 'rejected'] end;
begin
  if tg_table_name = 'invoices' then
    -- a subcontractor's invoice is settled by offset: no account on it (piece 4هـ-3)
    new.bank := case when new.party = 'subcontractor' then null when tg_op = 'INSERT' then private.org_bank(new.organization_id) else old.bank end;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.bank := case when new.status = any (v_issued) then private.org_bank(new.organization_id) end;
  elsif new.status = any (v_draft) then
    -- back to a draft: it follows the company's account again until sent
    new.bank := null;
  elsif old.status = any (v_draft) and new.status = any (v_issued) then
    new.bank := private.org_bank(new.organization_id);
  else
    new.bank := old.bank;
  end if;
  return new;
end $$;

-- the client page lists the client's invoices and credit notes only
create or replace function public.portal_invoice_docs(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'kind', i.kind, 'issue_date', i.issue_date, 'due_date', i.due_date,
      'description', i.description, 'seller', i.seller, 'buyer', i.buyer, 'subtotal', i.subtotal, 'vat_percent', i.vat_percent, 'vat', i.vat,
      'total', i.total, 'created_at', i.created_at,
      'paid', case when p.status = 'paid' or a.payment_status = 'paid'
                   then greatest(i.total - coalesce((select sum(n.total) from public.credit_notes n where n.invoice_id = i.id), 0), coalesce(p.paid_amount, a.paid_amount, 0))
                   else coalesce(p.paid_amount, a.paid_amount, 0) end,
      'official', case when i.payment_id is not null then 'p' || p.seq else a.number end,
      'payment', case when p.id is not null then jsonb_build_object('seq', p.seq, 'label', p.label, 'due_event', p.due_event, 'kind', p.kind,
                   'count', (select count(*) from public.contract_payments x where x.contract_id = p.contract_id and x.kind <> 'measurement')) end,
      'has_official', exists (select 1 from public.qoyod_sync_jobs j where j.entity_id = coalesce(i.payment_id, i.addendum_id) and j.kind = 'invoice' and j.status = 'done' and j.qoyod_id is not null))
      order by i.issue_date, i.number)
    from public.invoices i
    left join public.contract_payments p on p.id = i.payment_id
    left join public.addenda a on a.id = i.addendum_id
    -- the client's only, never our invoice to a subcontractor on his project (piece 4هـ-3)
    where i.contract_id = v_link.contract_id and i.party = 'client'), '[]'::jsonb);
end;
$$;

create or replace function public.portal_credit_notes(p_number text, p_token text)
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
  if v_link.id is null or v_link.contract_id is null then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'number', n.number, 'kind', n.kind, 'issue_date', n.issue_date, 'description', n.description, 'seller', n.seller, 'buyer', n.buyer,
      'subtotal', n.subtotal, 'vat_percent', n.vat_percent, 'vat', n.vat, 'total', n.total, 'created_at', n.created_at,
      'invoice', (select i.number from public.invoices i where i.id = n.invoice_id)) order by n.created_at)
    from public.credit_notes n where n.contract_id = v_link.contract_id and n.party = 'client'), '[]'::jsonb);
end;
$$;

create or replace function public.portal_doc_banks(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_link public.client_portal_links;
  c public.contracts;
begin
  v_link := private.portal_link(p_number, p_token);
  if v_link.id is null or v_link.contract_id is null then
    return null;
  end if;
  select * into c from public.contracts where id = v_link.contract_id and status in ('sent', 'accepted');
  if c.id is null then
    return null;
  end if;
  return jsonb_build_object(
    'contract', c.bank,
    'addenda', (select coalesce(jsonb_object_agg(a.number, a.bank), '{}'::jsonb) from public.addenda a where a.contract_id = c.id and a.bank is not null),
    'invoices', (select coalesce(jsonb_object_agg(i.number, i.bank), '{}'::jsonb) from public.invoices i where i.contract_id = c.id and i.party = 'client' and i.bank is not null));
end $$;

-- Qoyod: our invoices / credit notes to subcontractors aren't linked yet (the accountant confirms the entry first)
create or replace function public.qoyod_backfill(p_org uuid, p_from date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before int;
  v_after int;
begin
  if not private.has_permission(p_org, 'settings.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_from > current_date then
    raise exception 'invalid date' using errcode = '22023';
  end if;
  select count(*) into v_before from public.qoyod_sync_jobs where organization_id = p_org;
  update public.qoyod_settings set sync_from = p_from where organization_id = p_org;

  perform private.qoyod_enqueue(p.organization_id, 'invoice', 'contract_payment', p.id, 'cp:' || p.id)
  from public.contract_payments p
  where p.organization_id = p_org and p.status in ('requested', 'paid') and coalesce(p.requested_at, p.paid_at, p.created_at) >= p_from;
  perform private.qoyod_enqueue(p.organization_id, 'invoice_payment', 'contract_payment', p.id, 'cp:' || p.id || ':' || p.paid_amount, p.paid_amount)
  from public.contract_payments p
  where p.organization_id = p_org and coalesce(p.paid_amount, 0) > 0 and coalesce(p.paid_at, p.created_at) >= p_from;

  perform private.qoyod_enqueue(a.organization_id, 'invoice', 'addendum', a.id, 'ad:' || a.id)
  from public.addenda a
  where a.organization_id = p_org and a.status = 'accepted' and coalesce(a.accepted_at, a.created_at) >= p_from;
  perform private.qoyod_enqueue(a.organization_id, 'invoice_payment', 'addendum', a.id, 'ad:' || a.id || ':' || a.paid_amount, a.paid_amount)
  from public.addenda a
  where a.organization_id = p_org and coalesce(a.paid_amount, 0) > 0 and coalesce(a.paid_at::timestamptz, a.created_at) >= p_from;

  perform private.qoyod_enqueue(p.organization_id, 'bill', 'purchase', p.id, 'po:' || p.id)
  from public.purchases p
  where p.organization_id = p_org and p.status = 'recorded' and p.total > 0 and coalesce(p.invoice_date::timestamptz, p.recorded_at, p.created_at) >= p_from;
  perform private.qoyod_enqueue(p.organization_id, 'bill_payment', 'purchase', p.id, 'pp:' || p.id, p.total)
  from public.purchases p
  where p.organization_id = p_org and p.status = 'recorded' and p.total > 0 and p.paid_on is not null and p.paid_on >= p_from;

  perform private.qoyod_enqueue(s.organization_id, 'bill', 'subcontractor_payment', s.id, 'sb:' || s.id)
  from public.subcontractor_payments s where s.organization_id = p_org and s.paid_on >= p_from;
  perform private.qoyod_enqueue(s.organization_id, 'bill_payment', 'subcontractor_payment', s.id, 'sp:' || s.id, s.amount)
  from public.subcontractor_payments s where s.organization_id = p_org and s.paid_on >= p_from;

  perform private.qoyod_enqueue(k.organization_id, 'bill', 'commission_payment', k.id, 'mk:' || k.id)
  from public.commission_payments k where k.organization_id = p_org and k.paid_on >= p_from;
  perform private.qoyod_enqueue(k.organization_id, 'bill_payment', 'commission_payment', k.id, 'mkp:' || k.id, k.amount)
  from public.commission_payments k where k.organization_id = p_org and k.paid_on >= p_from;

  -- credit notes (a signed measurement reduced what was invoiced) and their allocation to an unpaid invoice
  perform private.qoyod_enqueue(n.organization_id, 'credit_note', 'credit_note', n.id, 'cn:' || n.id)
  from public.credit_notes n where n.organization_id = p_org and n.party = 'client' and n.issue_date >= p_from;
  perform private.qoyod_enqueue(n.organization_id, 'credit_allocation', 'credit_note', n.id, 'cna:' || n.id, n.total)
  from public.credit_notes n where n.organization_id = p_org and n.party = 'client' and n.payment_id is not null and n.issue_date >= p_from;

  -- a subcontractor's receipt (money he gave back) and his credit note: queued held (piece 5ج-3)
  perform private.qoyod_enqueue(r.organization_id, 'sub_refund', 'subcontractor_receipt', r.id, 'sr:' || r.id, r.amount)
  from public.subcontractor_receipts r where r.organization_id = p_org and r.status = 'live' and r.received_on >= p_from;
  perform private.qoyod_enqueue(n.organization_id, 'sub_credit_note', 'subcontractor_credit_note', n.id, 'scn:' || n.id, n.net + n.vat)
  from public.subcontractor_credit_notes n where n.organization_id = p_org and n.removed_at is null and n.note_date >= p_from;

  -- the owner's own money in and out (piece 5د-3): queued held
  perform private.qoyod_enqueue(o.organization_id, 'owner_movement', 'owner_movement', o.id, 'om:' || o.id, o.amount)
  from public.owner_movements o where o.organization_id = p_org and o.status = 'live' and o.moved_on >= p_from;

  perform private.qoyod_enqueue_petty(p_org, p_from);

  select count(*) into v_after from public.qoyod_sync_jobs where organization_id = p_org;
  return v_after - v_before;
end;
$function$;

create or replace function public.subcontractor_portal_backcharges(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  return coalesce((
    -- which request it was for, in the words he was sent (his declined forward — Sara: else he calls to ask);
    -- never our MR number nor who repaired it
    select jsonb_agg(jsonb_build_object('id', b.id, 'agreement_id', b.agreement_id, 'amount', b.amount, 'status', b.status,
                                        -- piece 4هـ-3: its split and our documents (invoice, then the credit note that cancelled it)
                                        'net', b.net, 'vat', b.vat,
                                        'invoice', b.invoice_number, 'credit_doc', b.credit_note_number,
                                        'on', (b.decided_at at time zone 'Asia/Riyadh')::date, 'at', b.decided_at,
                                        'cancelled_on', (b.cancelled_at at time zone 'Asia/Riyadh')::date,
                                        'forward_id', f.id, 'about', left(f.body, 80))
                     order by b.decided_at)
    from public.subcontractor_backcharges b
    left join lateral (select x.id, x.body from public.maintenance_forwards x
                       where x.maintenance_id = b.maintenance_id and x.subcontractor_id = b.subcontractor_id and x.status = 'declined'
                       order by x.created_at desc limit 1) f on true
    where b.subcontractor_id = l.subcontractor_id and (b.status = 'approved' or (b.status = 'cancelled' and b.decided_at is not null))
  ), '[]'::jsonb);
end;
$$;

-- our invoice / credit note to him, opened through his own link (piece 4هـ-3, criterion 21): only his, never a
-- client's document, never our request number or who repaired
create or replace function public.subcontractor_portal_invoice(p_number text, p_token text, p_doc text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  o public.organizations;
  v jsonb;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null or p_doc is null or p_doc !~ '^(INV|CN)-[0-9]{4}-[0-9]{3,6}$' then
    return null;
  end if;
  if p_doc like 'INV-%' then
    select jsonb_build_object('doc', 'invoice', 'number', i.number, 'kind', i.kind, 'issue_date', i.issue_date, 'due_date', i.due_date, 'description', i.description,
                              'seller', i.seller, 'buyer', i.buyer, 'subtotal', i.subtotal, 'vat_percent', i.vat_percent, 'vat', i.vat, 'total', i.total,
                              'created_at', i.created_at, 'contract', c.number, 'title', c.title,
                              'credit_note', (select n.number from public.credit_notes n where n.invoice_id = i.id and n.party = 'subcontractor' limit 1),
                              'credited', coalesce((select sum(n.total) from public.credit_notes n where n.invoice_id = i.id and n.party = 'subcontractor'), 0))
      into v
    from public.invoices i
    join public.contracts c on c.id = i.contract_id
    where i.organization_id = l.organization_id and i.number = p_doc and i.party = 'subcontractor' and i.subcontractor_id = l.subcontractor_id;
  else
    select jsonb_build_object('doc', 'credit_note', 'number', n.number, 'kind', n.kind, 'issue_date', n.issue_date, 'due_date', n.issue_date, 'description', n.description,
                              'seller', n.seller, 'buyer', n.buyer, 'subtotal', n.subtotal, 'vat_percent', n.vat_percent, 'vat', n.vat, 'total', n.total,
                              'created_at', n.created_at, 'contract', c.number, 'title', c.title, 'invoice', (select i.number from public.invoices i where i.id = n.invoice_id))
      into v
    from public.credit_notes n
    join public.contracts c on c.id = n.contract_id
    where n.organization_id = l.organization_id and n.number = p_doc and n.party = 'subcontractor' and n.subcontractor_id = l.subcontractor_id;
  end if;
  if v is null then
    return null;
  end if;
  -- the page's logo and colours (the document itself carries the seller as issued)
  select * into o from public.organizations where id = l.organization_id;
  return v || jsonb_build_object('org', jsonb_build_object('id', o.id, 'logo_path', o.logo_path, 'brand', o.brand));
end;
$$;
revoke all on function public.subcontractor_portal_invoice(text, text, text) from public, anon, authenticated;
grant execute on function public.subcontractor_portal_invoice(text, text, text) to service_role;

-- the buyer's address / city / unified number go on our tax invoice: written with costs.view or finance.manage only,
-- like his VAT number (Munira)
create or replace function private.guard_payee_numbers()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null
     or private.has_permission(new.organization_id, 'costs.view')
     or private.has_permission(new.organization_id, 'finance.manage') then
    return new;
  end if;
  if tg_table_name = 'subcontractors' then
    if (tg_op = 'INSERT' and (new.iban is not null or new.vat_number is not null or new.vat_since is not null or new.address is not null or new.cr_number is not null))
       or (tg_op = 'UPDATE' and (new.iban is distinct from old.iban or new.vat_number is distinct from old.vat_number or new.vat_since is distinct from old.vat_since or new.vat_since_estimated is distinct from old.vat_since_estimated
                               -- printed on our tax invoice to him (4هـ-3, Munira): the buyer's address and unified number
                               or new.address is distinct from old.address or new.city is distinct from old.city or new.cr_number is distinct from old.cr_number)) then
      raise exception 'payee numbers need costs.view' using errcode = '42501';
    end if;
  elsif tg_op = 'UPDATE' and old.vat_number is not null and new.vat_number is distinct from old.vat_number then
    raise exception 'payee numbers need costs.view' using errcode = '42501';
  end if;
  return new;
end;
$$;
