import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Piece 5د-1 (Abdulaziz's sheet, criteria 1–13): the owner's own money in and out of the company — drawings,
 * advances to himself, advances repaid, deposits. Written balances at the end of day −16: bank 85,000.00, box
 * 3,200.00. Movements dated relative to today: −14 drawing 20,000 (bank), −12 advance 2,000 (box), −9 advance
 * 10,000 (bank, due later), −3 repaid 4,000 (bank), −1 deposit 30,000 (bank).
 */
let owner: string, finance: string, field: string, org: string;
const TODAY = "((now() at time zone 'Asia/Riyadh')::date)";

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007801");
  finance = await createUser("966500007802");
  field = await createUser("966500007803");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org OD') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]);
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]);
  });
  await asAdmin((q) =>
    q(`insert into public.finance_settings (organization_id, cash_balance, cash_balance_on, box_balance, box_balance_on)
       values ($1, 85000, ${TODAY} - 16, 3200, ${TODAY} - 16)
       on conflict (organization_id) do update set cash_balance = 85000, cash_balance_on = ${TODAY} - 16, box_balance = 3200, box_balance_on = ${TODAY} - 16`, [org]),
  );
});
afterAll(closePool);

const record = (user: string, kind: string, account: string, amount: number | null, day = TODAY, due: string | null = null, key: string | null = null) =>
  as({ userId: user }, async (q) =>
    (await q<{ n: string }>(`select public.record_owner_movement($1, $2, $3, $4, ${day}, null, null, ${due ?? "null"}, $5) as n`, [org, kind, account, amount, key])).rows[0].n);
const idOf = async (n: string) => (await asAdmin((q) => q<{ id: string }>("select id from public.owner_movements where number = $1", [n]))).rows[0].id;
const cancel = (user: string, id: string, reason: string) => as({ userId: user }, (q) => q("select public.cancel_owner_movement($1, $2)", [id, reason]));
const owed = async () => Number((await asAdmin((q) => q<{ v: string }>("select coalesce(sum(left_amount), 0)::text as v from private.owner_advances_due($1)", [org]))).rows[0].v);
const moves = (user: string) =>
  as({ userId: user }, async (q) =>
    (await q<{ day: string; account: string; amount: string; kind: string; number: string | null }>(`select day::text, account, amount::text, kind, number from public.cash_movements($1, ${TODAY} - 16) where kind = 'owner' order by day`, [org])).rows);
const sum = (rows: { account: string; amount: string }[], account: string) => rows.filter((r) => r.account === account).reduce((a, r) => a + Number(r.amount), 0);

const numbers: Record<string, string> = {};

describe("the owner's movements (criteria 1–7)", () => {
  it("criterion 1: a drawing from the bank, OD- numbered; nothing owed", async () => {
    numbers.d = await record(owner, "drawing", "bank", 20000, `${TODAY} - 14`);
    expect(numbers.d).toMatch(/^OD-\d{4}-001$/);
    expect(sum(await moves(owner), "bank")).toBe(-20000);
    expect(await owed()).toBe(0);
  });
  it("criteria 2–3: two advances, the box then the bank; owed 12,000.00", async () => {
    numbers.a1 = await record(owner, "advance", "cash", 2000, `${TODAY} - 12`);
    numbers.a2 = await record(owner, "advance", "bank", 10000, `${TODAY} - 9`, `${TODAY} + 45`);
    expect(numbers.a2).toMatch(/-003$/);
    const m = await moves(owner);
    expect(sum(m, "cash")).toBe(-2000);
    expect(sum(m, "bank")).toBe(-30000);
    expect(await owed()).toBe(12000);
  });
  it("criteria 4–5: a repayment closes the oldest advance first; more than owed is refused and uses no number", async () => {
    numbers.r = await record(owner, "repay", "bank", 4000, `${TODAY} - 3`);
    expect(await owed()).toBe(8000);
    const left = (await asAdmin((q) => q<{ number: string; left_amount: string }>("select number, left_amount::text from private.owner_advances_due($1) order by moved_on", [org]))).rows;
    expect(left).toEqual([{ number: numbers.a2, left_amount: "8000.00" }]);
    await expectDenied(record(owner, "repay", "bank", 9000), /more than owed:8000.00/);
    numbers.dep = await record(owner, "deposit", "bank", 30000, `${TODAY} - 1`);
    expect(numbers.dep).toMatch(/-005$/);
  });
  it("criteria 6–7: a deposit; the bank moves 85,000 → 89,000, the box 3,200 → 1,200; owed stays 8,000", async () => {
    const m = await moves(owner);
    expect(85000 + sum(m, "bank")).toBe(89000);
    expect(3200 + sum(m, "cash")).toBe(1200);
    expect(await owed()).toBe(8000);
  });
  it("criterion 8: a drawing on the written balance's own day is taken, inside that balance", async () => {
    numbers.on = await record(owner, "drawing", "bank", 1000, `${TODAY} - 16`);
    // cash_movements reads after the balance's day: the bank stays 89,000
    expect(85000 + sum(await moves(owner), "bank")).toBe(89000);
  });
  it("criterion 9: an advance beyond the box is taken (warned on screen only)", async () => {
    numbers.neg = await record(owner, "advance", "cash", 1500);
    expect(3200 + sum(await moves(owner), "cash")).toBe(-300);
    await cancel(owner, await idOf(numbers.neg), "تجربة للرصيد");
  });
  it("criterion 10: refused amounts, days and a short reason", async () => {
    await expectDenied(record(owner, "drawing", "bank", 0), /invalid amount/);
    await expectDenied(record(owner, "drawing", "bank", null), /invalid amount/);
    await expectDenied(record(owner, "drawing", "bank", 100.005), /invalid amount/);
    await expectDenied(record(owner, "drawing", "bank", 100, `${TODAY} + 1`), /future date/);
    await expectDenied(record(owner, "advance", "bank", 100, TODAY, `${TODAY} - 1`), /invalid due date/);
    await expectDenied(record(owner, "drawing", "bank", 100, TODAY, `${TODAY} + 5`), /invalid due date/);
    await expectDenied(record(owner, "gift", "bank", 100), /invalid kind/);
    await expectDenied(record(owner, "drawing", "safe", 100), /invalid account/);
    await expectDenied(cancel(owner, await idOf(numbers.dep), "لا"), /reason required/);
  });
  it("the same dialog sent again finds its movement; the key with another amount is refused", async () => {
    const key = "7a1d0a6e-0a52-4c46-b6f4-1b1a1c2d3e4f";
    const n = await record(owner, "deposit", "cash", 50, TODAY, null, key);
    expect(await record(owner, "deposit", "cash", 50, TODAY, null, key)).toBe(n);
    await expectDenied(record(owner, "deposit", "cash", 60, TODAY, null, key), /key changed/);
    await cancel(owner, await idOf(n), "تجربة المفتاح");
  });
});

describe("cancelling (criterion 11)", () => {
  it("an advance a repayment relies on can't be cancelled; the deposit can; the repayment brings the advance back", async () => {
    await expectDenied(cancel(owner, await idOf(numbers.a2), "غلط"), new RegExp(`cancel the repayment first:${numbers.r}`));
    await cancel(owner, await idOf(numbers.dep), "انسجّل مرتين");
    const row = (await asAdmin((q) => q<{ status: string; cancel_reason: string }>("select status, cancel_reason from public.owner_movements where number = $1", [numbers.dep]))).rows[0];
    expect(row).toEqual({ status: "cancelled", cancel_reason: "انسجّل مرتين" });
    expect(85000 + sum(await moves(owner), "bank")).toBe(59000);
    await expectDenied(cancel(owner, await idOf(numbers.dep), "مرة ثانية"), /already cancelled/);
    await cancel(owner, await idOf(numbers.r), "غلط");
    expect(await owed()).toBe(12000);
    expect(85000 + sum(await moves(owner), "bank")).toBe(55000);
  });
  it("a number is never reused", async () => {
    const n = await record(owner, "deposit", "bank", 10);
    const seq = Number(n.slice(-3));
    expect(seq).toBeGreaterThan(5);
    const all = (await asAdmin((q) => q<{ number: string }>("select number from public.owner_movements where organization_id = $1", [org]))).rows.map((r) => r.number);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("who sees it (criterion 12)", () => {
  it("finance: no rows, both functions refused; the bank line with its amount and day, no number", async () => {
    expect((await as({ userId: finance }, (q) => q("select id from public.owner_movements"))).rowCount).toBe(0);
    await expectDenied(record(finance, "drawing", "bank", 100), /not allowed/);
    await expectDenied(cancel(finance, await idOf(numbers.d), "غلط غلط"), /not allowed/);
    const seen = await moves(finance);
    const own = await moves(owner);
    expect(seen.map((r) => [r.day, r.account, r.amount])).toEqual(own.map((r) => [r.day, r.account, r.amount]));
    expect(seen.every((r) => r.number === null)).toBe(true);
    expect(own.every((r) => r.number?.startsWith("OD-"))).toBe(true);
    await expectDenied(as({ userId: owner }, (q) => q("update public.owner_movements set amount = 1 where number = $1", [numbers.d])), /permission denied/);
  });
  it("the field supervisor: nothing, not even the line", async () => {
    expect((await as({ userId: field }, (q) => q("select id from public.owner_movements"))).rowCount).toBe(0);
    await expectDenied(as({ userId: field }, (q) => q(`select * from public.cash_movements($1, ${TODAY} - 16)`, [org])), /not allowed/);
  });
  it("the audit log: the owner's rows only", async () => {
    const count = (u: string) => as({ userId: u }, async (q) => Number((await q<{ n: string }>("select count(*)::text as n from public.audit_log where table_name = 'owner_movements'")).rows[0].n));
    expect(await count(owner)).toBeGreaterThan(0);
    // finance with audit.view still sees none
    await asAdmin((q) => q("update public.memberships set permission_overrides = $3::jsonb where user_id = $1 and organization_id = $2", [finance, org, JSON.stringify({ grant: ["audit.view"] })]));
    expect(await count(finance)).toBe(0);
  });
});

describe("what it never touches (criterion 13)", () => {
  it("no project's actual cost, no purchase VAT", async () => {
    const vat = (await asAdmin((q) => q<{ subs: string; purchases: string }>(`select subs::text, purchases::text from private.input_vat_parts($1, date_trunc('quarter', ${TODAY})::date)`, [org]))).rows[0];
    expect(Number(vat.subs) + Number(vat.purchases)).toBe(0);
  });
});

describe("Munira, round 1", () => {
  it("a repayment dated before the oldest advance still owed is refused", async () => {
    const owedNow = await owed();
    if (owedNow <= 0) await record(owner, "advance", "bank", 500, `${TODAY} - 2`);
    await expect(record(owner, "repay", "bank", 100, `${TODAY} - 300`)).rejects.toThrow(/repay before advance/);
  });
});

