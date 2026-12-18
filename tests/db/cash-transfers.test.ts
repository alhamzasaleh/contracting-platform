import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Cash sheet, piece 1 (Abdulaziz, Dec 2026): «سند تحويل داخلي» TR- between the bank and the box, example A.
 * Written balances at the end of day −3: bank 80,000.00, box 3,000.00. −2: TR-001 5,000 drawn from the bank
 * into the box; 0: TR-002 4,000 deposited from the box into the bank. The total never moves.
 */
let owner: string, finance: string, viewer: string, field: string, org: string;
const TODAY = "((now() at time zone 'Asia/Riyadh')::date)";

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007901");
  finance = await createUser("966500007902");
  viewer = await createUser("966500007903");
  field = await createUser("966500007904");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org TR') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]);
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]);
  });
  await asAdmin((q) =>
    q(`insert into public.finance_settings (organization_id, cash_balance, cash_balance_on, box_balance, box_balance_on)
       values ($1, 80000, ${TODAY} - 3, 3000, ${TODAY} - 3)
       on conflict (organization_id) do update set cash_balance = 80000, cash_balance_on = ${TODAY} - 3, box_balance = 3000, box_balance_on = ${TODAY} - 3`, [org]),
  );
});
afterAll(closePool);

const record = (user: string, dir: string, amount: number | null, day = TODAY, reason: string | null = "سحب للمصاريف", key: string | null = null, ref: string | null = null) =>
  as({ userId: user }, async (q) =>
    (await q<{ n: string }>(`select public.record_cash_transfer($1, $2, $3, ${day}, $4, $5, $6) as n`, [org, dir, amount, reason, ref, key])).rows[0].n);
const idOf = async (n: string) => (await asAdmin((q) => q<{ id: string }>("select id from public.cash_transfers where number = $1", [n]))).rows[0].id;
const cancel = (user: string, id: string, reason: string) => as({ userId: user }, (q) => q("select public.cancel_cash_transfer($1, $2)", [id, reason]));
const moves = (user: string) =>
  as({ userId: user }, async (q) =>
    (await q<{ day: string; account: string; amount: string; kind: string; number: string | null }>(`select day::text, account, amount::text, kind, number from public.cash_movements($1, ${TODAY} - 3) where kind = 'transfer' order by day, account`, [org])).rows);
const balances = async (user = finance) => {
  const m = await moves(user);
  const sum = (a: string) => m.filter((r) => r.account === a).reduce((s, r) => s + Number(r.amount), 0);
  return { bank: 80000 + sum("bank"), box: 3000 + sum("cash") };
};
const sending = (on: boolean) => asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled, invoice_status) values ($1, $2, 'Approved') on conflict (organization_id) do update set enabled = excluded.enabled", [org, on]));
const jobs = () => asAdmin(async (q) => (await q<{ kind: string; ref: string; amount: string; status: string }>("select kind, ref, amount::text, status from public.qoyod_sync_jobs where organization_id = $1 and kind = 'cash_transfer' order by created_at", [org])).rows);

const numbers: Record<string, string> = {};

describe("recording (criteria 1, 4–6)", () => {
  it("criterion 1: 5,000 drawn from the bank into the box: TR- numbered, bank 75,000, box 8,000, total 83,000", async () => {
    numbers.out = await record(finance, "to_cash", 5000, `${TODAY} - 2`, "سحب كاش للمصاريف", null, "إيصال 88123");
    expect(numbers.out).toMatch(/^TR-\d{4}-001$/);
    expect(await balances()).toEqual({ bank: 75000, box: 8000 });
    const m = await moves(finance);
    expect(m.map((r) => [r.account, r.amount, r.number])).toEqual([["bank", "-5000.00", numbers.out], ["cash", "5000.00", numbers.out]]);
  });
  it("a deposit from the box into the bank: bank 79,000, box 4,000; the total never moves", async () => {
    numbers.in = await record(finance, "to_bank", 4000, TODAY, "إيداع الكاش الزائد");
    expect(numbers.in).toMatch(/-002$/);
    const b = await balances();
    expect(b).toEqual({ bank: 79000, box: 4000 });
    expect(b.bank + b.box).toBe(83000);
  });
  it("criterion 4: dated on the written balances' own day: kept, inside those balances (nothing moves)", async () => {
    numbers.on = await record(finance, "to_bank", 1000, `${TODAY} - 3`, "إيداع قديم");
    expect(await balances()).toEqual({ bank: 79000, box: 4000 });
  });
  it("criterion 6: more than the box holds is taken (warned on screen only): the box goes below zero", async () => {
    numbers.neg = await record(finance, "to_bank", 9000, TODAY, "تجربة السالب");
    expect((await balances()).box).toBe(-5000);
    await cancel(owner, await idOf(numbers.neg), "تجربة للرصيد");
    expect(await balances()).toEqual({ bank: 79000, box: 4000 });
  });
  it("criterion 5: refused amounts, days, ways and reasons (no number used)", async () => {
    await expectDenied(record(finance, "to_cash", 0), /invalid amount/);
    await expectDenied(record(finance, "to_cash", -10), /invalid amount/);
    await expectDenied(record(finance, "to_cash", null), /invalid amount/);
    await expectDenied(record(finance, "to_cash", 10.005), /invalid amount/);
    await expectDenied(record(finance, "to_cash", 100, `${TODAY} + 1`), /future date/);
    await expectDenied(record(finance, "sideways", 100), /invalid direction/);
    await expectDenied(record(finance, "to_cash", 100, TODAY, "لا"), /reason required/);
    await expectDenied(record(finance, "to_cash", 100, TODAY, null), /reason required/);
    await expectDenied(record(finance, "to_cash", 100, TODAY, "سبب", null, "x".repeat(81)), /invalid text/);
    const next = await record(finance, "to_cash", 1, TODAY, "تجربة الرقم");
    expect(next).toMatch(/-005$/);
    await cancel(owner, await idOf(next), "تجربة الرقم");
  });
  it("the same dialog sent again finds its voucher; the key with another amount is refused", async () => {
    const key = "8b2e1b7f-1b63-4d57-a705-2c2b2d3e4f50";
    const n = await record(finance, "to_cash", 50, TODAY, "مفتاح", key);
    expect(await record(finance, "to_cash", 50, TODAY, "مفتاح", key)).toBe(n);
    await expectDenied(record(finance, "to_cash", 60, TODAY, "مفتاح", key), /key changed/);
    await cancel(owner, await idOf(n), "تجربة المفتاح");
  });
});

describe("cancelling (criterion 7)", () => {
  it("the owner cancels TR-002 «انكتب مرتين»: bank 75,000, box 8,000; finance can't; twice is refused", async () => {
    await expectDenied(cancel(finance, await idOf(numbers.in), "انكتب مرتين"), /not allowed/);
    await expectDenied(cancel(owner, await idOf(numbers.in), "لا"), /reason required/);
    await cancel(owner, await idOf(numbers.in), "انكتب مرتين");
    const row = (await asAdmin((q) => q<{ status: string; cancel_reason: string; by: boolean }>("select status, cancel_reason, cancelled_by = $2 as by from public.cash_transfers where number = $1", [numbers.in, owner]))).rows[0];
    expect(row).toEqual({ status: "cancelled", cancel_reason: "انكتب مرتين", by: true });
    expect(await balances()).toEqual({ bank: 75000, box: 8000 });
    await expectDenied(cancel(owner, await idOf(numbers.in), "مرة ثانية"), /already cancelled/);
  });
  it("the voucher keeps the company's account when recorded (Sara: the printed voucher names it)", async () => {
    await asAdmin((q) => q("update public.organizations set bank_name = 'مصرف الراجحي', bank_account_name = 'مؤسسة لاست كوت', bank_iban = 'SA0380000000608010167519' where id = $1", [org]));
    const n = await record(finance, "to_cash", 10, TODAY, "سحب للمصاريف", "7c1f6c2e-3a1b-4f55-9d2e-1b0a5c9e0f11");
    await asAdmin((q) => q("update public.organizations set bank_iban = null, bank_name = null, bank_account_name = null where id = $1", [org]));
    const row = (await as({ userId: finance }, (q) => q<{ bank: { iban: string; bank_name: string } }>("select bank from public.cash_transfers where number = $1", [n]))).rows[0];
    expect(row.bank).toMatchObject({ iban: "SA0380000000608010167519", bank_name: "مصرف الراجحي" });
    await cancel(owner, await idOf(n), "تجربة للحساب");
  });
  it("a number is never reused", async () => {
    const n = await record(finance, "to_cash", 10, TODAY, "رقم جديد");
    expect(Number(n.slice(-3))).toBeGreaterThan(6);
    const all = (await asAdmin((q) => q<{ number: string }>("select number from public.cash_transfers where organization_id = $1", [org]))).rows.map((r) => r.number);
    expect(new Set(all).size).toBe(all.length);
    await cancel(owner, await idOf(n), "تجربة الرقم");
  });
});

describe("who sees it", () => {
  it("finance.view reads the vouchers and their numbers in the movements; no user writes", async () => {
    expect((await as({ userId: viewer }, (q) => q("select id from public.cash_transfers"))).rowCount).toBe(0);
    expect((await as({ userId: finance }, (q) => q("select id from public.cash_transfers"))).rowCount).toBeGreaterThan(0);
    expect((await as({ userId: owner }, (q) => q("select id from public.cash_transfers"))).rowCount).toBeGreaterThan(0);
    expect((await moves(finance)).every((r) => r.number?.startsWith("TR-"))).toBe(true);
    await expectDenied(as({ userId: finance }, (q) => q("update public.cash_transfers set amount = 1 where number = $1", [numbers.out])), /permission denied/);
    await expectDenied(as({ userId: finance }, (q) => q("delete from public.cash_transfers where number = $1", [numbers.out])), /permission denied/);
    await expectDenied(as({ userId: finance }, (q) => q("insert into public.cash_transfers (organization_id, number, direction, amount, moved_on, reason) values ($1, 'TR-2099-001', 'to_cash', 1, current_date, 'xxx')", [org])), /permission denied/);
  });
  it("another organization's owner reads none, records none in it, cancels none of it (Munira)", async () => {
    const other = await createUser("966500007905");
    await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
    await as({ userId: other }, (q) => q("select public.create_organization('Org TR 2')"));
    await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
    expect((await as({ userId: other }, (q) => q("select id from public.cash_transfers"))).rowCount).toBe(0);
    await expectDenied(record(other, "to_cash", 100), /not allowed/);
    await expectDenied(cancel(other, await idOf(numbers.out), "ليس سندي"), /not allowed/);
    await expectDenied(as({ userId: other }, (q) => q("select * from public.cash_movements($1, current_date - 30)", [org])), /not allowed/);
  });
  it("without finance.manage nobody records (viewer, field)", async () => {
    await expectDenied(record(viewer, "to_cash", 100), /not allowed/);
    await expectDenied(record(field, "to_cash", 100), /not allowed/);
    await expectDenied(cancel(field, await idOf(numbers.out), "غلط غلط"), /not allowed/);
  });
  it("the audit log: with finance.view and audit.view", async () => {
    const count = (u: string) => as({ userId: u }, async (q) => Number((await q<{ n: string }>("select count(*)::text as n from public.audit_log where table_name = 'cash_transfers'")).rows[0].n));
    expect(await count(owner)).toBeGreaterThan(0);
  });
});

describe("Qoyod: queued held (criterion 15)", () => {
  it("while sending is off nothing is queued; once on, a new voucher queues tr:<id> and is never claimed", async () => {
    expect(await jobs()).toEqual([]);
    await sending(true);
    const n = await record(finance, "to_cash", 700, TODAY, "سحب للعهد");
    const id = await idOf(n);
    expect(await jobs()).toEqual([{ kind: "cash_transfer", ref: `tr:${id}`, amount: "700.00", status: "queued" }]);
    const claimed = await asAdmin((q) => q("select id from public.qoyod_claim_jobs(50) where kind = 'cash_transfer'"));
    expect(claimed.rowCount).toBe(0);
    numbers.q = n;
  });
  it("cancelling withdraws its job; one ever claimed refuses the cancellation", async () => {
    await cancel(owner, await idOf(numbers.q), "غلط في المبلغ");
    expect(await jobs()).toEqual([]);
    const n = await record(finance, "to_bank", 300, TODAY, "إيداع");
    const id = await idOf(n);
    // claimed once (stamped by the database), then back to «queued»: ever claimed decides
    await asAdmin((q) => q("update public.qoyod_sync_jobs set status = 'running' where entity_id = $1", [id]));
    await asAdmin((q) => q("update public.qoyod_sync_jobs set status = 'queued' where entity_id = $1", [id]));
    await expectDenied(cancel(owner, id, "غلط في المبلغ"), /sent to qoyod/);
  });
  it("«send earlier from a date» queues live vouchers once (cancelled ones never)", async () => {
    await asAdmin((q) => q("delete from public.qoyod_sync_jobs where organization_id = $1 and kind = 'cash_transfer'", [org]));
    await as({ userId: owner }, (q) => q(`select public.qoyod_backfill($1, ${TODAY} - 30)`, [org]));
    const live = (await asAdmin((q) => q<{ n: string }>("select count(*)::text as n from public.cash_transfers where organization_id = $1 and status = 'live'", [org]))).rows[0].n;
    expect((await jobs()).length).toBe(Number(live));
    await as({ userId: owner }, (q) => q(`select public.qoyod_backfill($1, ${TODAY} - 30)`, [org]));
    expect((await jobs()).length).toBe(Number(live));
    await sending(false);
  });
});

describe("what it never touches", () => {
  it("no project cost, no purchase VAT", async () => {
    const vat = (await asAdmin((q) => q<{ subs: string; purchases: string }>(`select subs::text, purchases::text from private.input_vat_parts($1, date_trunc('quarter', ${TODAY})::date)`, [org]))).rows[0];
    expect(Number(vat.subs) + Number(vat.purchases)).toBe(0);
  });
});
