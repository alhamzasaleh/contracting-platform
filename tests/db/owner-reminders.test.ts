import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, resetDatabase } from "./db";

/*
 * Piece 5د-2 (Abdulaziz's sheet, criteria 15–18): reminders of the owner's advances to himself — with a
 * back-by day on it, then 7 and 30 days after; without one 30 / 60 / 90 days after the advance; the owner only,
 * while something of it is owed; drawings, deposits and cancelled vouchers never remind.
 */
let owner: string, finance: string, org: string;
const TODAY = "((now() at time zone 'Asia/Riyadh')::date)";

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007901");
  finance = await createUser("966500007902");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org OR') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]));
});
afterAll(closePool);

const record = (kind: string, amount: number, day: string, due: string | null = null) =>
  as({ userId: owner }, async (q) =>
    (await q<{ n: string }>(`select public.record_owner_movement($1, $2, 'bank', $3, ${day}, null, null, ${due ?? "null"}, null) as n`, [org, kind, amount])).rows[0].n);
const run = () => as("service_role", async (q) => Number((await q<{ n: number }>("select public.run_owner_reminders() as n")).rows[0].n));
const bell = (user: string) =>
  asAdmin(async (q) => (await q<{ dedupe_key: string; params: Record<string, unknown>; link: string }>("select dedupe_key, params, link from public.notifications where user_id = $1 and kind = 'owner_advance' order by created_at, dedupe_key", [user])).rows);
const clear = () => asAdmin((q) => q("delete from public.notifications where kind = 'owner_advance'"));
const cancel = async (n: string) => {
  const id = (await asAdmin((q) => q<{ id: string }>("select id from public.owner_movements where number = $1", [n]))).rows[0].id;
  await as({ userId: owner }, (q) => q("select public.cancel_owner_movement($1, 'تجربة الإلغاء')", [id]));
};

describe("the owner's advances remind him", () => {
  it("criterion 15: a back-by day today → one reminder to the owner only, never twice; 7 days after → step 2", async () => {
    const n = await record("advance", 10000, `${TODAY} - 40`, TODAY);
    await run();
    await run();
    const rows = await bell(owner);
    expect(rows).toHaveLength(1);
    expect(rows[0].dedupe_key).toMatch(/^owner_advance:.+:1$/);
    expect(rows[0].params).toMatchObject({ number: n, amount: 10000, step: 1, days: 0 });
    expect(rows[0].link).toBe("/reports?tab=owner");
    expect(await bell(finance)).toHaveLength(0);
    await cancel(n);
    await clear();
    // a back-by day 7 days ago: the second step (the first one missed is never sent late)
    await record("advance", 5000, `${TODAY} - 20`, `${TODAY} - 7`);
    await run();
    expect((await bell(owner)).map((r) => r.params.step)).toEqual([2]);
  });
  it("criterion 16: without a back-by day, 30 / 60 / 90 days after; not before", async () => {
    await asAdmin((q) => q("update public.owner_movements set status = 'cancelled', cancel_reason = 'تنظيف' where organization_id = $1", [org]));
    await clear();
    await record("advance", 2000, `${TODAY} - 29`);
    await run();
    expect(await bell(owner)).toHaveLength(0);
    await record("advance", 3000, `${TODAY} - 61`);
    await run();
    expect((await bell(owner)).map((r) => [r.params.amount, r.params.step])).toEqual([[3000, 2]]);
  });
  it("criteria 17–18: a repaid advance (the oldest first) never reminds; drawings, deposits and cancelled vouchers neither", async () => {
    await asAdmin((q) => q("update public.owner_movements set status = 'cancelled', cancel_reason = 'تنظيف' where organization_id = $1", [org]));
    await clear();
    await record("advance", 2000, `${TODAY} - 95`);
    await record("advance", 10000, `${TODAY} - 92`);
    await record("repay", 4000, `${TODAY} - 1`);
    await record("drawing", 20000, `${TODAY} - 100`);
    await record("deposit", 30000, `${TODAY} - 100`);
    const gone = await record("advance", 700, `${TODAY} - 90`);
    await cancel(gone);
    await run();
    // the 2,000 advance is repaid; the 10,000 one has 8,000 left (step 3, 90 days)
    expect((await bell(owner)).map((r) => [r.params.amount, r.params.step])).toEqual([[8000, 3]]);
  });
  it("criterion 15: the third step is 30 days after the back-by day exactly (29 → still step 2)", async () => {
    await asAdmin((q) => q("update public.owner_movements set status = 'cancelled', cancel_reason = 'تنظيف' where organization_id = $1", [org]));
    await clear();
    await record("advance", 4000, `${TODAY} - 60`, `${TODAY} - 29`);
    await run();
    expect((await bell(owner)).map((r) => [r.params.step, r.params.days])).toEqual([[2, 29]]);
    await asAdmin((q) => q("update public.owner_movements set status = 'cancelled', cancel_reason = 'تنظيف' where organization_id = $1", [org]));
    await clear();
    await record("advance", 4000, `${TODAY} - 60`, `${TODAY} - 30`);
    await run();
    expect((await bell(owner)).map((r) => [r.params.step, r.params.days])).toEqual([[3, 30]]);
  });
  it("criterion 16: the day boundaries without a back-by day — 30, 59, 60, 89, 90", async () => {
    for (const [ago, step] of [[30, 1], [59, 1], [60, 2], [89, 2], [90, 3]] as const) {
      await asAdmin((q) => q("update public.owner_movements set status = 'cancelled', cancel_reason = 'تنظيف' where organization_id = $1", [org]));
      await clear();
      await record("advance", 1000, `${TODAY} - ${ago}`);
      await run();
      expect((await bell(owner)).map((r) => [r.params.step, r.params.days]), `${ago} days`).toEqual([[step, ago]]);
    }
  });
  it("each step is its own reminder: step 1 stays, step 2 comes as a second one", async () => {
    await asAdmin((q) => q("update public.owner_movements set status = 'cancelled', cancel_reason = 'تنظيف' where organization_id = $1", [org]));
    await clear();
    const n = await record("advance", 6000, `${TODAY} - 40`);
    await run();
    // 30 more days pass: the same advance is now 70 days old
    await asAdmin((q) => q("update public.owner_movements set moved_on = moved_on - 30 where number = $1 and organization_id = $2", [n, org]));
    await run();
    await run();
    expect((await bell(owner)).map((r) => r.params.step)).toEqual([1, 2]);
  });
  it("every active owner, never a suspended one", async () => {
    await asAdmin((q) => q("update public.owner_movements set status = 'cancelled', cancel_reason = 'تنظيف' where organization_id = $1", [org]));
    await clear();
    const second = await createUser("966500007903");
    await asAdmin((q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'owner')", [org, second]));
    await record("advance", 1500, `${TODAY} - 35`);
    await run();
    expect(await bell(owner)).toHaveLength(1);
    expect(await bell(second)).toHaveLength(1);
    await asAdmin((q) => q("update public.memberships set status = 'suspended' where organization_id = $1 and user_id = $2", [org, second]));
    await record("advance", 2500, `${TODAY} - 65`);
    await run();
    expect((await bell(owner)).map((r) => r.params.amount)).toEqual([1500, 2500]);
    expect((await bell(second)).map((r) => r.params.amount)).toEqual([1500]);
    await asAdmin((q) => q("delete from public.memberships where organization_id = $1 and user_id = $2", [org, second]));
  });
  it("today is the Riyadh day, never the server's", async () => {
    const def = (await asAdmin((q) => q<{ d: string }>("select pg_get_functiondef('public.run_owner_reminders()'::regprocedure) as d"))).rows[0].d;
    expect(def).toMatch(/Asia\/Riyadh/);
    expect(def).not.toMatch(/current_date/i);
  });
  it("only the service role runs it", async () => {
    await expect(as({ userId: owner }, (q) => q("select public.run_owner_reminders()"))).rejects.toThrow(/permission denied/);
  });
});
