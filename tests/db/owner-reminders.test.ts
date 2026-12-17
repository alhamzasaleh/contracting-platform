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
  it("only the service role runs it", async () => {
    await expect(as({ userId: owner }, (q) => q("select public.run_owner_reminders()"))).rejects.toThrow(/permission denied/);
  });
});
