import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Cancelling a subcontractor's voucher (Abdulaziz's sheet, piece 1, approved by Saleh, Dec 2026):
 * the owner only, with a reason; the voucher keeps its SP number and leaves every total (his
 * account, the cap, cash movements); Qoyod jobs not sent are withdrawn; a WhatsApp still queued is dropped.
 */
let stranger: string, owner: string, fin: string, field: string, scoped: string, org: string, agreement: string, sub: string, subNumber: string, otherSub: string, otherVoid: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const svc = <T extends Record<string, unknown>>(sql: string, params: unknown[]) => as("service_role", (q) => q<T>(sql, params));

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007201");
  fin = await createUser("966500007202");
  field = await createUser("966500007203");
  scoped = await createUser("966500007204");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org V') as id")).rows[0].id);
  stranger = await createUser("966500007299");
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  await as({ userId: stranger }, (q) => q("select public.create_organization('Org W')"));
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  let contract = "";
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance'),($1,$3,'field'),($1,$4,'finance')", [org, fin, field, scoped]);
    await q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, scoped]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو سعد','966511117878','1099999998') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract]);
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = $1", [contract]));
  sub = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مؤسسة الإتقان','966500009393') returning id", [org])).rows[0].id);
  subNumber = await as({ userId: owner }, async (q) => (await q<{ n: string }>("select number as n from public.subcontractors where id = $1", [sub])).rows[0].n);
  otherSub = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'ورشة ثانية','966500009494') returning id", [org])).rows[0].id);
  // the other subcontractor on the same project, with a cancelled voucher of his own
  const otherAgreement = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'دهان','per_m2',10,100,'weekly',false) returning id", [org, otherSub, contract])).rows[0].id);
  const op = await as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method) values ($1,$2,90,'cash') returning id", [org, otherAgreement])).rows[0].id);
  otherVoid = await as({ userId: owner }, async (q) => (await q<{ n: string }>("select public.cancel_sub_payment($1, 'سند لورشة ثانية') as n", [op])).rows[0].n);
  agreement = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب أسقف','per_m2',15,400,'weekly',false) returning id", [org, sub, contract])).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, quantity_m2, amount) values ($1,$2,280,0)", [org, agreement]));
});
afterAll(closePool);

const pay = (amount: number) =>
  as({ userId: fin }, async (q) =>
    (await q<{ id: string; number: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method) values ($1,$2,$3,'cash') returning id, number", [org, agreement, amount])).rows[0]);
const paidTotal = () =>
  as({ userId: fin }, async (q) => Number((await q<{ s: string }>("select coalesce(sum(amount),0) as s from public.subcontractor_payments where agreement_id = $1", [agreement])).rows[0].s));

describe("cancelling a voucher", () => {
  it("only the owner, and only with a reason of 3 letters or more", async () => {
    const p = await pay(1800);
    await expectDenied(as({ userId: fin }, (q) => q("select public.cancel_sub_payment($1, 'خطأ في المبلغ')", [p.id])), /not allowed/);
    await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'لا')", [p.id])), /reason required/);
  });

  it("the voucher keeps its number, leaves his account and the cash movements, and stays readable as cancelled", async () => {
    const p = await pay(500);
    const before = await paidTotal();
    const n = await as({ userId: owner }, async (q) => (await q<{ n: string }>("select public.cancel_sub_payment($1, 'سند مكرر') as n", [p.id])).rows[0].n);
    expect(n).toBe(p.number);
    expect(await paidTotal()).toBe(before - 500);
    const v = await as({ userId: fin }, async (q) => (await q<{ number: string; reason: string; cancelled_by: string }>("select number, reason, cancelled_by from public.subcontractor_payments_void where id = $1", [p.id])).rows);
    expect(v).toEqual([{ number: p.number, reason: "سند مكرر", cancelled_by: owner }]);
    const moves = await as({ userId: fin }, async (q) => (await q<{ number: string | null }>("select number from public.cash_movements($1, '2000-01-01')", [org])).rows);
    expect(moves.map((m) => m.number)).not.toContain(p.number);
    // the next voucher never takes its number
    const next = await pay(100);
    expect(next.number).not.toBe(p.number);
  });

  it("Qoyod jobs not sent are withdrawn; the queued WhatsApp is dropped", async () => {
    await asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled) values ($1, true) on conflict (organization_id) do update set enabled = true", [org]));
    await as({ userId: owner }, (q) => q("update public.subcontractors set phone = '966500009393' where organization_id = $1", [org]));
    await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
    const p = await pay(50);
    const jobs = await asAdmin(async (q) => (await q<{ n: number }>("select count(*)::int as n from public.qoyod_sync_jobs where entity_id = $1", [p.id])).rows[0].n);
    expect(jobs).toBeGreaterThan(0);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'ما انصرف')", [p.id]));
    expect(await asAdmin(async (q) => (await q<{ n: number }>("select count(*)::int as n from public.qoyod_sync_jobs where entity_id = $1", [p.id])).rows[0].n)).toBe(0);
    const msg = await asAdmin(async (q) => (await q<{ status: string }>("select status from public.client_messages where dedupe_key = $1", ["sp:" + p.id])).rows);
    expect(msg.length).toBeGreaterThan(0);
    expect(msg.every((m) => m.status === "failed")).toBe(true);
  });

  it("a voucher that may have reached Qoyod isn't cancelled (its reversal isn't built): sent, claimed, or failed there", async () => {
    for (const set of ["status = 'done', qoyod_id = 77", "status = 'queued', attempts = 1", "status = 'running'", "status = 'failed', last_error = 'http 500'"]) {
      const p = await pay(60);
      // the worker's own path: claimed (running stamps first_claimed_at), then where it ended
      await asAdmin((q) => q("update public.qoyod_sync_jobs set status = 'running' where entity_id = $1 and kind = 'bill'", [p.id]));
      await asAdmin((q) => q(`update public.qoyod_sync_jobs set ${set} where entity_id = $1 and kind = 'bill'`, [p.id]));
      await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'مكرر')", [p.id])), /sent to qoyod/);
    }
  });

  it("a job stopped before reaching Qoyod (missing:…) is withdrawn with the voucher", async () => {
    const p = await pay(70);
    await asAdmin((q) => q("update public.qoyod_sync_jobs set status = 'running' where entity_id = $1", [p.id]));
    await asAdmin((q) => q("update public.qoyod_sync_jobs set status = 'failed', last_error = 'missing:bank_account' where entity_id = $1", [p.id]));
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'ما انصرف')", [p.id]));
  });

  it("cancelling twice says it was cancelled already (a page opened before)", async () => {
    const p = await pay(30);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'مكرر')", [p.id]));
    await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'مكرر')", [p.id])), /already cancelled/);
  });

  it("the vouchers after a cancelled one no longer count it as paid before them (Munira)", async () => {
    const a = await pay(110);
    const b = await pay(120);
    const before = await as({ userId: fin }, async (q) => Number((await q<{ v: string }>("select paid_before as v from public.subcontractor_payments where id = $1", [b.id])).rows[0].v));
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'مكرر بالخطأ')", [a.id]));
    const after = await as({ userId: fin }, async (q) => Number((await q<{ v: string }>("select paid_before as v from public.subcontractor_payments where id = $1", [b.id])).rows[0].v));
    expect(after).toBe(before - 110);
  });

  it("cancelling a voucher dated back lowers only the vouchers that counted it: dated on or after it AND entered after it (Munira)", async () => {
    const day = (offset: number) => as({ userId: owner }, async (q) => (await q<{ d: string }>("select (((now() at time zone 'Asia/Riyadh')::date) + $1::int)::text as d", [offset])).rows[0].d);
    const at = (amount: number, d: string) =>
      as({ userId: fin }, async (q) =>
        (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,$4,'cash') returning id", [org, agreement, d, amount])).rows[0]);
    const pb = (id: string) => as({ userId: fin }, async (q) => Number((await q<{ v: string }>("select paid_before as v from public.subcontractor_payments where id = $1", [id])).rows[0].v));
    // entered first, dated today: it never counted the one dated back entered after it
    const early = await at(25, await day(0));
    const back = await at(70, await day(-5));
    // entered after it, dated today: counts it
    const late = await at(35, await day(0));
    const [e0, l0] = [await pb(early.id), await pb(late.id)];
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'تاريخ غلط')", [back.id]));
    expect(await pb(early.id)).toBe(e0);
    expect(await pb(late.id)).toBe(l0 - 70);
  });
});

describe("an agreement keeps its project once it has a cancelled voucher (bug-hunter)", () => {
  it("moving it to another project is refused", async () => {
    const g = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) select organization_id, subcontractor_id, contract_id, 'نقل', 'lump', 500, null, 'weekly', false from public.subcontractor_agreements where id = $1 returning id", [agreement])).rows[0].id);
    const p = await as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method) values ($1,$2,10,'cash') returning id", [org, g])).rows[0].id);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'على مشروع غلط')", [p]));
    // the guard (a before-update trigger) refuses before any check of the target project
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set contract_id = gen_random_uuid() where id = $1", [g])), /agreement has records/);
  });
});

describe("who reads the cancelled vouchers", () => {
  const count = (user: string) =>
    as({ userId: user }, async (q) => (await q<{ n: number }>("select count(*)::int as n from public.subcontractor_payments_void")).rows[0].n);

  it("finance reads them; the field supervisor (no costs.view, no finance.view) doesn't", async () => {
    expect(await count(fin)).toBeGreaterThan(0);
    expect(await count(field)).toBe(0);
  });

  it("a member limited to other projects reads none of this project's", async () => {
    expect(await count(scoped)).toBe(0);
  });

  it("another organization's owner reads none", async () => {
    expect(await count(stranger)).toBe(0);
  });

  it("his page lists his own cancelled vouchers only, without the owner's internal reason", async () => {
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [sub, hash(tok("v"))]));
    const v = await svc<{ v: { number: string; reason?: string }[] }>("select public.subcontractor_portal_voids($1,$2) as v", [subNumber, tok("v")]);
    expect(v.rows[0].v.length).toBeGreaterThan(0);
    expect(JSON.stringify(v.rows[0].v)).not.toMatch(/ورشة ثانية|reason|مكرر|ما انصرف/);
    // never another subcontractor's voucher, by its number (Munira: the reason alone proved nothing)
    expect(v.rows[0].v.map((x) => x.number)).not.toContain(otherVoid);
  });

  it("the link he holds to a cancelled voucher opens it stamped, with its day and never the reason", async () => {
    const v = await svc<{ v: { number: string }[] }>("select public.subcontractor_portal_voids($1,$2) as v", [subNumber, tok("v")]);
    const number = v.rows[0].v[0].number;
    const doc = await svc<{ d: { voucher: { number: string; cancelled: { on: string } | null; earned_then: unknown }; agreement: { schedule: string } } }>(
      "select public.subcontractor_portal_voucher($1,$2,$3) as d", [subNumber, tok("v"), number]);
    expect(doc.rows[0].d.voucher.number).toBe(number);
    expect(doc.rows[0].d.voucher.cancelled?.on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(doc.rows[0].d.voucher.earned_then).toBeNull();
    expect(doc.rows[0].d.agreement.schedule).toBeTruthy();
    expect(JSON.stringify(doc.rows[0].d)).not.toMatch(/reason|ورشة ثانية|مكرر|ما انصرف/);
    // a wrong token still opens nothing
    const bad = await svc<{ d: unknown }>("select public.subcontractor_portal_voucher($1,$2,$3) as d", [subNumber, tok("zz"), number]);
    expect(bad.rows[0].d).toBeNull();
    // nor his link opening the other subcontractor's cancelled voucher
    const other = await svc<{ d: unknown }>("select public.subcontractor_portal_voucher($1,$2,$3) as d", [subNumber, tok("v"), otherVoid]);
    expect(other.rows[0].d).toBeNull();
  });

  it("«حفظ» again from a dialog whose voucher was cancelled meanwhile records nothing (Munira)", async () => {
    const key = "7d6f1c2a-0b3e-4f5a-9c8d-112233445566";
    const p = await as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method, client_key) values ($1,$2,40,'cash',$3) returning id", [org, agreement, key])).rows[0].id);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'تجربة مفتاح')", [p]));
    await expectDenied(
      as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method, client_key) values ($1,$2,40,'cash',$3)", [org, agreement, key])),
      /payment cancelled/,
    );
  });
});

