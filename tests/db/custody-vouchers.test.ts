import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Cash sheet piece 3 (Abdulaziz, Dec 2026): numbered custody vouchers CU- for top-ups and returns.
 * Example A (part 1): Ahmed topped up 2,000 from the box on 16/12 (CU-001), returned 500 to the box on 18/12
 * (CU-002); an expense of 350 between them.
 */
let owner: string, finance: string, ahmed: string, saad: string, field: string, org: string, accA: string, accS: string;
const YEAR = new Date().getFullYear();

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500008101");
  finance = await createUser("966500008102");
  ahmed = await createUser("966500008103");
  saad = await createUser("966500008104");
  field = await createUser("966500008105");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org CU') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance'),($1,$3,'field'),($1,$4,'field'),($1,$5,'field')", [org, finance, ahmed, saad, field]);
    accA = (await q<{ id: string }>("insert into public.petty_cash_accounts (organization_id, holder_id, name) values ($1,$2,'عهدة أحمد') returning id", [org, ahmed])).rows[0].id;
    accS = (await q<{ id: string }>("insert into public.petty_cash_accounts (organization_id, holder_id, name) values ($1,$2,'عهدة سعد') returning id", [org, saad])).rows[0].id;
  });
});
afterAll(closePool);

type Row = { id: string; number: string | null; balance_before: string | null };
const entry = (user: string, acc: string, kind: string, amount: number, day: string, extra: { side?: string | null; key?: string; number?: string; before?: number } = {}) =>
  as({ userId: user }, async (q) =>
    (await q<Row>(
      `insert into public.petty_cash_entries (organization_id, account_id, kind, entry_date, amount, description, cash_side, client_key, number, balance_before)
       values ($1,$2,$3,$4::date,$5,'عهدة',$6,$7,$8,$9) returning id, number, balance_before::text`,
      [org, acc, kind, day, amount, kind === "expense" ? null : (extra.side ?? "cash"), extra.key ?? null, extra.number ?? null, extra.before ?? null],
    )).rows[0]);
const num = (n: number) => `CU-${YEAR}-${String(n).padStart(3, "0")}`;
const d = (md: string) => `${YEAR}-${md}`;
const rowOf = (id: string) => asAdmin(async (q) => (await q<Row>("select id, number, balance_before::text from public.petty_cash_entries where id = $1", [id])).rows[0]);

let cu1: Row, cu2: Row, exp: Row;
describe("numbering and the balance before (criteria 1, 2, 5, 6–8)", () => {
  it("a top-up and a return get CU numbers in order; an expense none; the balance before is frozen", async () => {
    cu1 = await entry(finance, accA, "topup", 2000, d("12-16"));
    exp = await entry(ahmed, accA, "expense", 350, d("12-17"));
    cu2 = await entry(finance, accA, "return", 500, d("12-18"));
    expect([cu1.number, exp.number, cu2.number]).toEqual([num(1), null, num(2)]);
    expect([cu1.balance_before, exp.balance_before, cu2.balance_before]).toEqual(["0.00", null, "1650.00"]);
  });
  it("a user's own number / balance are replaced", async () => {
    const r = await entry(finance, accS, "topup", 300, d("12-10"), { number: "CU-1999-999", before: 9999 });
    expect([r.number, r.balance_before]).toEqual([num(3), "0.00"]);
    await as({ userId: owner }, (q) => q("update public.petty_cash_entries set number = 'X' where id = $1", [r.id])).catch(() => null);
    expect((await rowOf(r.id)).number).toBe(num(3));
  });
  it("an expense dated back later never changes a printed voucher (criterion 8)", async () => {
    await entry(ahmed, accA, "expense", 100, d("12-16"));
    expect((await rowOf(cu2.id)).balance_before).toBe("1650.00");
  });
  it("the same key twice finds the voucher made (criterion 5)", async () => {
    const key = "0f0e0d0c-0b0a-4909-8807-060504030201";
    await entry(finance, accS, "topup", 2000, d("12-11"), { key });
    await expectDenied(entry(finance, accS, "topup", 2000, d("12-11"), { key }), /duplicate|unique/);
    const n = (await asAdmin((q) => q<{ c: string }>("select count(*)::text as c from public.petty_cash_entries where client_key = $1", [key]))).rows[0].c;
    expect(n).toBe("1");
  });
});

describe("the move numbers old entries by their day, in their day's year (criteria 1, 2)", () => {
  it("Saad 300 dated 15/11 recorded after Ahmed's 1,000 of 20/11 still comes first; balances before by day", async () => {
    const o2 = await asAdmin(async (q) => {
      const o = (await q<{ id: string }>("insert into public.organizations (name) values ('Org CU old') returning id")).rows[0].id;
      await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field'),($1,$3,'field')", [o, ahmed, saad]);
      const a = (await q<{ id: string }>("insert into public.petty_cash_accounts (organization_id, holder_id, name) values ($1,$2,'عهدة أ') returning id", [o, ahmed])).rows[0].id;
      const s = (await q<{ id: string }>("insert into public.petty_cash_accounts (organization_id, holder_id, name) values ($1,$2,'عهدة س') returning id", [o, saad])).rows[0].id;
      const ins = (acc: string, kind: string, amount: number, day: string, at: string) =>
        q<{ id: string }>(`insert into public.petty_cash_entries (organization_id, account_id, kind, entry_date, amount, description, cash_side, created_at)
                           values ($1,$2,$3,$4::date,$5,'x',$6,$7::timestamptz) returning id`, [o, acc, kind, day, amount, kind === "expense" ? null : "bank", at]).then((r) => r.rows[0].id);
      const ids = {
        a1000: await ins(a, "topup", 1000, "2026-11-20", "2026-11-20T09:00:00Z"),
        a240: await ins(a, "expense", 240, "2026-11-21", "2026-11-21T09:00:00Z"),
        a85: await ins(a, "expense", 85, "2026-11-22", "2026-11-22T09:00:00Z"),
        s500: await ins(s, "topup", 500, "2026-11-23", "2026-11-23T09:00:00Z"),
        s300: await ins(s, "topup", 300, "2026-11-15", "2026-11-26T09:00:00Z"),
        aRet: await ins(a, "return", 175, "2026-12-01", "2026-12-01T09:00:00Z"),
      };
      const plan = (await q<{ id: string; year: number; before: string }>("select id, year, before::text from private.custody_backfill_plan($1)", [o])).rows;
      return { plan, ids };
    });
    expect(o2.plan.map((r) => r.id)).toEqual([o2.ids.s300, o2.ids.a1000, o2.ids.s500, o2.ids.aRet]);
    expect(o2.plan.map((r) => Number(r.before))).toEqual([0, 0, 300, 675]);
    expect(o2.plan.every((r) => r.year === 2026)).toBe(true);
  });
});

describe("who sees the vouchers (criteria 12, 13)", () => {
  it("Ahmed sees his own, never Saad's; a field member without custody sees none", async () => {
    const mine = await as({ userId: ahmed }, async (q) => (await q<{ number: string }>("select number from public.petty_cash_entries where organization_id = $1 and number is not null order by number", [org])).rows.map((r) => r.number));
    expect(mine).toEqual([num(1), num(2)]);
    const other = await as({ userId: field }, async (q) => (await q("select 1 from public.petty_cash_entries where organization_id = $1", [org])).rows.length);
    expect(other).toBe(0);
  });
});

describe("cancelling (criteria 14–17)", () => {
  it("only the owner, with a reason of 3 or more letters; an expense has no cancellation", async () => {
    await expectDenied(as({ userId: finance }, (q) => q("select public.cancel_custody_voucher($1, 'غلط بالموظف')", [cu1.id])), /not allowed/);
    await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_custody_voucher($1, 'غل')", [cu1.id])), /reason required/);
    await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_custody_voucher($1, 'مصروف')", [exp.id])), /not a voucher/);
  });
  it("CU-001 cancelled: Ahmed falls to −950 (2,000 − 350 − 100 − 500 → −2,950 + 2,000), CU-002's balance before moves by 2,000, numbers never reused", async () => {
    await as({ userId: owner }, (q) => q("select public.cancel_custody_voucher($1, 'انكتب على الموظف الغلط')", [cu1.id]));
    const bal = await asAdmin(async (q) => Number((await q<{ b: string }>("select coalesce(sum(case when kind='topup' then amount else -amount end),0)::text as b from public.petty_cash_entries where account_id = $1", [accA])).rows[0].b));
    expect(bal).toBe(-950);
    expect((await rowOf(cu2.id)).balance_before).toBe("-350.00");
    const v = await as({ userId: ahmed }, async (q) => (await q<{ number: string; reason: string }>("select number, reason from public.petty_cash_entries_void")).rows);
    expect(v).toEqual([{ number: num(1), reason: "انكتب على الموظف الغلط" }]);
    const next = await entry(finance, accA, "topup", 10, d("12-18"));
    expect(next.number).not.toBe(num(1));
    await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_custody_voucher($1, 'مرة ثانية')", [cu1.id])), /already cancelled/);
  });
  it("its key never records it anew (Munira, TR)", async () => {
    const key = "1a1a1a1a-2b2b-4c3c-8d4d-5e5e5e5e5e5e";
    const r = await entry(finance, accS, "topup", 50, d("12-12"), { key });
    await as({ userId: owner }, (q) => q("select public.cancel_custody_voucher($1, 'تجربة')", [r.id]));
    await expectDenied(entry(finance, accS, "topup", 50, d("12-12"), { key }), /voucher cancelled/);
  });
  it("cash_custody and cash_movements no longer count it; the movement carries the CU number", async () => {
    const c = await as({ userId: finance }, async (q) => (await q<{ account_id: string; balance: string }>("select account_id, balance::text from public.cash_custody($1)", [org])).rows);
    // −950 and the 10 topped up after it
    expect(Number(c.find((r) => r.account_id === accA)!.balance)).toBe(-940);
    const m = await as({ userId: finance }, async (q) => (await q<{ number: string | null; kind: string }>(`select number, kind from public.cash_movements($1, '2000-01-01') where kind like 'petty_%'`, [org])).rows);
    expect(m.map((r) => r.number)).not.toContain(num(1));
    expect(m.map((r) => r.number)).toContain(num(2));
  });
});

describe("Qoyod (criteria 19–21)", () => {
  it("a bank voucher's job never claimed goes with it; one claimed refuses the cancellation; a box one (skipped) goes", async () => {
    await asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled, invoice_status) values ($1, true, 'Approved') on conflict (organization_id) do update set enabled = true", [org]));
    const bank = await entry(finance, accS, "topup", 70, d("12-13"), { side: "bank" });
    await as({ userId: owner }, (q) => q("select public.cancel_custody_voucher($1, 'قبل الإرسال')", [bank.id]));
    const left = (await asAdmin((q) => q("select 1 from public.qoyod_sync_jobs where entity_id = $1", [bank.id]))).rows.length;
    expect(left).toBe(0);
    const sent = await entry(finance, accS, "topup", 80, d("12-13"), { side: "bank" });
    await asAdmin((q) => q("update public.qoyod_sync_jobs set status = 'done', first_claimed_at = now(), qoyod_id = 5 where entity_id = $1", [sent.id]));
    await expectDenied(as({ userId: owner }, (q) => q("select public.cancel_custody_voucher($1, 'بعد الإرسال')", [sent.id])), /sent to qoyod/);
    const box = await entry(finance, accS, "topup", 90, d("12-13"), { side: "cash" });
    await asAdmin((q) => q("update public.qoyod_sync_jobs set status = 'done', first_claimed_at = now(), last_error = 'skipped:box_side' where entity_id = $1", [box.id]));
    await as({ userId: owner }, (q) => q("select public.cancel_custody_voucher($1, 'من الصندوق')", [box.id]));
    expect((await asAdmin((q) => q("select 1 from public.qoyod_sync_jobs where entity_id = $1", [box.id]))).rows.length).toBe(0);
    await asAdmin((q) => q("update public.qoyod_settings set enabled = false where organization_id = $1", [org]));
  });
});
