-- Piece 4و (Abdulaziz's sheet, Dec 2026; Saleh: «موافق»). Also: what is left of a payment fallen due is
-- counted over all his agreements, oldest first (Munira's rejection, Abdulaziz's decision). When a payment of a subcontractor's stages
-- agreement falls due (the advance at the client's acceptance, a stage's payment when the client receives
-- it), he is told on WhatsApp — what is left of it to pay him (an advance he had covers it first; nothing
-- left → nothing sent, as finance's notice) and its payday (piece 4d). Template `lcp_sub_due`, no link
-- (his page's token is never stored), not in a client's conversation (contract_id null). The sender drops
-- one whose payday passed while it waited for the sending hours (`payday_passed`).

alter table public.client_messages drop constraint if exists client_messages_kind_check;
alter table public.client_messages add constraint client_messages_kind_check check (kind in (
  'receipt', 'maintenance_done', 'maintenance_received', 'maintenance_closed', 'maintenance_rejected',
  'payment_request', 'payment_late', 'transfer_rejected', 'stage_done', 'stage_final', 'measurement', 'addendum',
  'survey_booked', 'request_declined', 'partner_paid', 'sub_paid',
  'maintenance_update', 'stage_received', 'handover_done', 'warranty_ending', 'credit_due', 'refund_paid',
  'quote_pending', 'contract_pending', 'partner_reward_due', 'sub_agreement', 'salary_paid', 'document_expiry',
  'stage_update', 'sub_due'));

create or replace function private.mark_sub_due(p_due uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.subcontractor_dues;
  v_work uuid;
  v_number text;
  v_sub record;
  v_left numeric;
begin
  select * into d from public.subcontractor_dues where id = p_due for update;
  if d.id is null or d.due_at is not null then
    return;
  end if;
  perform set_config('app.sub_due', 'on', true);
  insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount, note, auto)
  values (d.organization_id, d.agreement_id, (now() at time zone 'Asia/Riyadh')::date, d.percent, d.amount,
          'الدفعة ' || d.seq || ' · ' || case when d.event = 'signing' then 'عند الموافقة على العرض' else 'عند استلام العميل مرحلة ' || d.stage end, true)
  returning id into v_work;
  perform set_config('app.sub_due', '', true);
  update public.subcontractor_dues set due_at = now(), work_id = v_work where id = d.id;
  -- what is left to pay him of it: his payments cover his work oldest first over ALL his agreements
  -- (piece 4d's rule; Munira / Abdulaziz, Dec 2026) — this line is the newest, so it is covered last:
  -- an advance on another project covers it, an older debt elsewhere is paid before it
  select least(d.amount, greatest(
           (select coalesce(sum(w.amount), 0) from public.subcontractor_work w join public.subcontractor_agreements a on a.id = w.agreement_id
             where a.subcontractor_id = (select g.subcontractor_id from public.subcontractor_agreements g where g.id = d.agreement_id))
         - (select coalesce(sum(p.amount), 0) from public.subcontractor_payments p join public.subcontractor_agreements a on a.id = p.agreement_id
             where a.subcontractor_id = (select g.subcontractor_id from public.subcontractor_agreements g where g.id = d.agreement_id)), 0))
  into v_left;
  if v_left <= 0.005 then
    return;
  end if;
  select c.number into v_number from public.contracts c where c.id = d.contract_id;
  select s.name, s.number, s.phone, s.is_active into v_sub from public.subcontractor_agreements a join public.subcontractors s on s.id = a.subcontractor_id where a.id = d.agreement_id;
  -- paid on the first payday after today (piece 4d): «يُصرف الخميس …»
  perform private.notify(d.organization_id, 'finance.manage', 'subcontractor_due',
    jsonb_build_object('number', v_number, 'name', v_sub.name, 'amount', round(v_left, 2), 'seq', d.seq, 'stage', d.stage,
                       'payday', private.next_payday((now() at time zone 'Asia/Riyadh')::date, private.org_sub_payday(d.organization_id))),
    '/purchases/subcontractors?s=' || v_sub.number, 'sub_due:' || d.id, d.contract_id, 'costs.view');
  -- piece 4و: he is told too, on WhatsApp (automatic sending on, a number WhatsApp reaches — message_to
  -- checks both), with what is left of it and its payday; never our numbers (the project is read when sent)
  if v_sub.is_active then
    perform private.message_to(d.organization_id, null, v_sub.phone, v_sub.name, 'sub_due',
      jsonb_build_object('amount', round(v_left, 2), 'event', d.event, 'stage', d.stage, 'project', v_number,
                         'payday', private.next_payday((now() at time zone 'Asia/Riyadh')::date, private.org_sub_payday(d.organization_id))),
      'sub_due_wa:' || d.id);
  end if;
end;
$$;

-- His page says when he is paid (piece 4و): the payday weekday, and each work line's recording day
-- (a line's due day = the later of its date and the day it was recorded — piece 4d's rule).
create or replace function public.subcontractor_portal_view(p_number text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.subcontractor_portal_links;
  s public.subcontractors;
  o public.organizations;
begin
  l := private.subcontractor_link(p_number, p_token);
  if l.id is null then
    return null;
  end if;
  select * into s from public.subcontractors where id = l.subcontractor_id;
  select * into o from public.organizations where id = l.organization_id;
  return jsonb_build_object(
    'org', jsonb_build_object('id', o.id, 'name', o.name, 'legal_name', o.legal_name, 'phone', o.phone, 'logo_path', o.logo_path, 'brand', o.brand),
    -- his VAT registration (the day it took effect; estimated = our guess until his certificate)
    'subcontractor', jsonb_build_object('number', s.number, 'name', s.name, 'vat_number', s.vat_number, 'vat_since', s.vat_since, 'vat_since_estimated', s.vat_since_estimated),
    'vat_rate', coalesce((select ps.vat_percent from public.pricing_settings ps where ps.organization_id = o.id), 15),
    -- what his tax invoice to us must name (our own public details)
    'buyer', jsonb_build_object('name', o.name, 'legal_name', o.legal_name, 'vat_number', o.vat_number, 'cr_number', o.cr_number, 'address', o.address, 'city', o.city),
    'expires_at', l.expires_at,
    -- piece 4و: the weekday he is paid on (his page: «موعد الصرف: كل خميس» + the next payday)
    'payday', private.org_sub_payday(o.id),
    'agreements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'contract', c.number, 'client', cl.name, 'title', c.title, 'city', coalesce(c.site_city, cl.city), 'district', coalesce(c.site_district, cl.district),
        'scope', g.scope, 'basis', g.basis, 'rate', g.rate, 'quantity_m2', g.quantity_m2, 'schedule', g.schedule, 'status', g.status, 'created_at', g.created_at,
        'price_includes_vat', g.price_includes_vat, 'vat_review', g.vat_review,
        -- his warranty follows the project's (piece 4c): the contract's months, from the final handover
        -- to the client's own end; none on a contract without a warranty or cancelled
        'warranty', case when c.warranty_months > 0 and c.status <> 'cancelled' then jsonb_build_object(
          'months', c.warranty_months,
          'handover_on', (private.handover_at(c.id) at time zone 'Asia/Riyadh')::date,
          'ends_on', private.warranty_end(c.id)) end,
        'work', coalesce((select jsonb_agg(jsonb_build_object('work_date', w.work_date, 'quantity_m2', w.quantity_m2, 'percent', w.percent, 'amount', w.amount, 'net', coalesce(w.net, w.amount), 'vat', coalesce(w.vat, 0),
                                                        'recorded', (w.created_at at time zone 'Asia/Riyadh')::date) order by w.work_date, w.created_at)
                          from public.subcontractor_work w where w.agreement_id = g.id), '[]'::jsonb),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method, 'proof', p.proof_path is not null,
                                                 'vat', p.vat, 'taxable', p.taxable, 'invoice_number', p.invoice_number, 'invoice_date', p.invoice_date,
                                                 'estimated', p.vat > 0 and p.invoice_number is null) order by p.paid_on, p.created_at)
                              from public.subcontractor_payments p where p.agreement_id = g.id), '[]'::jsonb),
        'dues', coalesce((select jsonb_agg(jsonb_build_object('seq', d.seq, 'percent', d.percent, 'amount', d.amount, 'event', d.event, 'stage', d.stage, 'due_at', d.due_at) order by d.seq)
                          from public.subcontractor_dues d where d.agreement_id = g.id), '[]'::jsonb))
        order by g.created_at desc)
      from public.subcontractor_agreements g
      join public.contracts c on c.id = g.contract_id
      join public.clients cl on cl.id = c.client_id
      where g.subcontractor_id = s.id), '[]'::jsonb));
end;
$$;


-- 4d review (Munira): the payday notice only to members who can open the list it links.
create or replace function public.run_sub_payday()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  o record;
  m record;
  v_today date := (now() at time zone 'Asia/Riyadh')::date;
  v_wd int;
  v_count int;
  v_total numeric;
  v_late numeric;
  v_n int := 0;
begin
  for o in select g.id from public.organizations g loop
    v_wd := private.org_sub_payday(o.id);
    if extract(dow from v_today)::int <> v_wd then
      continue;
    end if;
    select count(*) filter (where x.due > 0.005), coalesce(sum(x.due), 0), coalesce(sum(x.late), 0)
    into v_count, v_total, v_late
    from public.subcontractors s
    cross join lateral private.sub_pay_due(s.id, v_wd, v_today) x
    where s.organization_id = o.id;
    if v_total <= 0.005 then
      continue;
    end if;
    for m in
      select ms.user_id from public.memberships ms
      where ms.organization_id = o.id and ms.status = 'active'
        and (ms.role = 'owner' or ms.project_scope = 'all')
        and 'finance.manage' = any (private.member_permissions(o.id, ms.user_id))
        and 'costs.view' = any (private.member_permissions(o.id, ms.user_id))
        -- the list it links needs purchases.view too (Munira, 4d review)
        and 'purchases.view' = any (private.member_permissions(o.id, ms.user_id))
    loop
      perform private.notify_member(o.id, m.user_id, 'subcontractor_payday',
        jsonb_build_object('count', v_count, 'amount', round(v_total, 2), 'late', round(v_late, 2), 'day', v_today),
        '/projects/subcontractors?view=owed', 'sub_payday:' || v_today);
      v_n := v_n + 1;
    end loop;
  end loop;
  return v_n;
end;
$$;
