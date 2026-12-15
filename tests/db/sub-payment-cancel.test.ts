import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Cancelling a subcontractor's voucher (Abdulaziz's sheet, piece 1, approved by Saleh, Dec 2026):
 * the owner only, with a reason; the voucher keeps its SP number and leaves every total (his
 * account, the cap, cash movements); Qoyod jobs not sent are withdrawn; a WhatsApp still queued is dropped.
 */
let owner: string, fin: string, org: string, agreement: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007201");
  fin = await createUser("966500007202");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org V') as id")).rows[0].id);
  let contract = "";
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, fin]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو سعد','966511117878','1099999998') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract]);
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = $1", [contract]));
  const sub = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مؤسسة الإتقان','966500009393') returning id", [org])).rows[0].id);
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

  it("cancelling twice is refused", async () => {
    const p = await pay(30);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'مكرر')", [p.id]));
    await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'مكرر')", [p.id])), /not allowed/);
  });
});
