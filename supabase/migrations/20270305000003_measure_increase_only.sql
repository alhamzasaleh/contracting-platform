-- Measurement settlement, owner (Dec 2026): «اذا صارت الامتار اقل من المتفق عليه ما نرجع اي مبلغ للعميل وما يبين له
-- ان الامتار اقل … لكن اذا كانت زايده نحصل قيمة الامتار الاضافيه بالدفعه النهائيه».
-- Each work type on its own: a line above the contract is charged (settlement payment, as before); a line below it
-- stays at the contract's m² — nothing taken off, nothing paid back, and the client sees the contract's m² for it.
-- A sheet with nothing above the contract is approved internally (never sent to the client).
-- Sheets signed before keep what they did (their credit notes / refunds stay as they are).

-- 1) the difference counts only m² above the contract (the real difference stays on the line for us)
create or replace function private.measurement_fill()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.contracts;
  b jsonb;
  l jsonb;
  w jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
  v_type text;
  v_measured numeric;
  v_agreed numeric;
  v_price numeric;
  v_sum numeric := 0;
  v_disc numeric;
  v_vat numeric;
begin
  -- nothing to recompute once sent (only the database moves it on)
  if tg_op = 'UPDATE' and old.status not in ('draft', 'objected') then
    return new;
  end if;

  -- lock the contract: two sheets saved at once can't both take the same work type
  select * into c from public.contracts where id = new.contract_id for update;
  if c.id is null or c.organization_id <> new.organization_id then
    raise exception 'invalid contract' using errcode = '22023';
  end if;
  if c.status <> 'accepted' then
    raise exception 'the contract isn''t accepted' using errcode = '22023';
  end if;
  b := private.contract_measure_basis(c.id);
  if b is null or b ->> 'method' = 'lump' then
    raise exception 'lump sum contract' using errcode = '22023';
  end if;
  if jsonb_array_length(new.lines) > 20 then
    raise exception 'invalid measurement' using errcode = '22023';
  end if;
  for l in select * from jsonb_array_elements(new.lines) loop
    v_type := l ->> 'work_type';
    begin
      v_measured := (l ->> 'measured_area')::numeric;
    exception when others then
      raise exception 'invalid measurement' using errcode = '22023';
    end;
    if v_type is null or v_measured is null or v_measured < 0 or v_measured > 1000000 or v_type = any (v_seen) then
      raise exception 'invalid measurement' using errcode = '22023';
    end if;
    select x into w from jsonb_array_elements(b -> 'work_types') x where x ->> 'workType' = v_type limit 1;
    if w is null then
      raise exception 'work type not in the contract' using errcode = '22023';
    end if;
    if exists (select 1 from public.contract_measurements m, jsonb_array_elements(m.lines) ml
               where m.contract_id = new.contract_id and m.id <> new.id and ml ->> 'work_type' = v_type) then
      raise exception 'work type already measured' using errcode = '23505';
    end if;
    v_seen := v_seen || v_type;
    v_measured := round(v_measured, 2);
    v_agreed := round(coalesce((w ->> 'area')::numeric, 0), 2);
    v_price := coalesce((w ->> 'pricePerM2')::numeric, 0);
    v_lines := v_lines || jsonb_build_object('work_type', v_type, 'measured_area', v_measured, 'agreed_area', v_agreed,
      'price_per_m2', v_price, 'diff_area', v_measured - v_agreed, 'diff_amount', round(greatest(v_measured - v_agreed, 0) * v_price, 2));
    v_sum := v_sum + round(greatest(v_measured - v_agreed, 0) * v_price, 2);
  end loop;
  v_disc := least(100, greatest(0, coalesce((b ->> 'discount_percent')::numeric, 0)));
  v_vat := greatest(0, coalesce((b ->> 'vat_percent')::numeric, 0));
  new.lines := v_lines;
  new.diff_subtotal := round(v_sum * (1 - v_disc / 100), 2);
  new.diff_vat := round(new.diff_subtotal * v_vat / 100, 2);
  new.diff_total := new.diff_subtotal + new.diff_vat;
  if exists (select 1 from unnest(new.photos) p where p !~ ('^' || new.organization_id || '/' || new.contract_id || '/measure/[0-9a-f-]{36}\.jpg$')) then
    raise exception 'invalid photo' using errcode = '22023';
  end if;
  return new;
end;
$$;


-- 2) sending: nothing above the contract → approved internally; else the client gets the sheet with every line
--    below the contract shown at the contract's m²
create or replace function public.send_measurement(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.contract_measurements;
  v_lines jsonb;
begin
  select * into m from public.contract_measurements where id = p_id for update;
  if m.id is null or not private.has_permission(m.organization_id, 'projects.manage')
     or not (private.has_permission(m.organization_id, 'quotes.view') or private.has_permission(m.organization_id, 'finance.view'))
     or not private.can_access_contract(m.organization_id, m.contract_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if m.status not in ('draft', 'objected') then
    raise exception 'already sent' using errcode = '22023';
  end if;
  if jsonb_array_length(m.lines) = 0 then
    raise exception 'empty measurement' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contracts c where c.id = m.contract_id and c.status = 'accepted') then
    raise exception 'the contract isn''t accepted' using errcode = '22023';
  end if;
  if m.diff_total <= 0 then
    update public.contract_measurements
    set status = 'approved', sent_at = now(), sent_by = auth.uid(), sent_snapshot = null,
        client_decided_at = null, client_name = null, client_note = null, client_ip = null, client_user_agent = null, client_signature = null
    where id = m.id;
    -- no money moves; per-m² subcontractor agreements are still flagged when the real m² differ
    perform private.apply_measurement(m.id);
    return;
  end if;
  select coalesce(jsonb_agg(case when (l ->> 'diff_area')::numeric < 0
           then l || jsonb_build_object('measured_area', l -> 'agreed_area', 'diff_area', 0, 'diff_amount', 0) else l end), '[]'::jsonb)
  into v_lines from jsonb_array_elements(m.lines) l;
  update public.contract_measurements
  set status = 'sent', sent_at = now(), sent_by = auth.uid(),
      client_decided_at = null, client_name = null, client_note = null, client_ip = null, client_user_agent = null, client_signature = null,
      sent_snapshot = jsonb_build_object('lines', v_lines, 'notes', m.notes, 'photos', to_jsonb(m.photos),
                                         'diff_subtotal', m.diff_subtotal, 'diff_vat', m.diff_vat, 'diff_total', m.diff_total)
  where id = m.id;
end;
$$;
revoke all on function public.send_measurement(uuid) from public, anon;
grant execute on function public.send_measurement(uuid) to authenticated;

-- 3) the client page never lists a sheet approved internally (approved without his answer)
create or replace function public.portal_measurements(p_number text, p_token text)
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
      'id', m.id, 'number', m.number, 'status', m.status,
      -- what was sent to the client (a correction after his comment shows once it is sent again)
      'lines', coalesce(m.sent_snapshot -> 'lines', m.lines), 'notes', coalesce(m.sent_snapshot ->> 'notes', m.notes),
      'photos', coalesce(m.sent_snapshot -> 'photos', to_jsonb(m.photos)),
      'diff_subtotal', coalesce((m.sent_snapshot ->> 'diff_subtotal')::numeric, m.diff_subtotal),
      'diff_vat', coalesce((m.sent_snapshot ->> 'diff_vat')::numeric, m.diff_vat),
      'diff_total', coalesce((m.sent_snapshot ->> 'diff_total')::numeric, m.diff_total),
      'sent_at', m.sent_at, 'client_decided_at', m.client_decided_at, 'client_name', m.client_name, 'client_note', m.client_note,
      'client_signature', case when m.status = 'approved' then m.client_signature end,
      'credit_amount', m.credit_amount, 'refunded_at', m.refunded_at) order by m.sent_at)
    from public.contract_measurements m
    where m.contract_id = v_link.contract_id and m.status in ('sent', 'approved', 'objected')
      and not (m.status = 'approved' and m.client_decided_at is null)), '[]'::jsonb);
end;
$$;

