import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, resetDatabase } from "./db";

/*
 * Piece 5د-3 (Abdulaziz's sheet, criteria 20–21): the owner's movements go into the Qoyod queue HELD — nothing while
 * sending is off; once on, every live movement is queued (om:<id>) and never claimed, even with «Approved»;
 * «send earlier from a date» covers them; cancelling withdraws the job.
 */
let owner: string, org: string;
const TODAY = "((now() at time zone 'Asia/Riyadh')::date)";

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500008001");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org OD Q') as id")).rows[0].id);
});
afterAll(closePool);

const sending = (on: boolean) => asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled, invoice_status) values ($1, $2, 'Approved') on conflict (organization_id) do update set enabled = excluded.enabled, invoice_status = 'Approved'", [org, on]));
const record = (kind: string, amount: number, day = TODAY) =>
  as({ userId: owner }, async (q) => (await q<{ n: string }>(`select public.record_owner_movement($1, $2, 'bank', $3, ${day}, null, null, null, null) as n`, [org, kind, amount])).rows[0].n);
const idOf = async (n: string) => (await asAdmin((q) => q<{ id: string }>("select id from public.owner_movements where number = $1", [n]))).rows[0].id;
const jobs = () => asAdmin(async (q) => (await q<{ kind: string; ref: string; amount: string; status: string }>("select kind, ref, amount::text, status from public.qoyod_sync_jobs where organization_id = $1 and kind = 'owner_movement' order by created_at", [org])).rows);

describe("the owner's movements in Qoyod: held", () => {
  it("criterion 20: nothing is queued while sending is off", async () => {
    await sending(false);
    await record("drawing", 20000, `${TODAY} - 10`);
    expect(await jobs()).toHaveLength(0);
  });
  it("criterion 21: queued once on, never claimed even with «Approved»; cancelling withdraws it; backfill covers the earlier one", async () => {
    await sending(true);
    const n = await record("deposit", 30000);
    const id = await idOf(n);
    const rows = await jobs();
    expect(rows).toEqual([{ kind: "owner_movement", ref: `om:${id}`, amount: "30000.00", status: "queued" }]);
    const claimed = await as("service_role", (q) => q<{ kind: string }>("select kind from public.qoyod_claim_jobs(50)"));
    expect(claimed.rows.map((r) => r.kind)).not.toContain("owner_movement");
    await as({ userId: owner }, (q) => q("select public.cancel_owner_movement($1, 'انسجّل مرتين')", [id]));
    expect(await jobs()).toHaveLength(0);
    // the drawing recorded while sending was off comes in with «send earlier from a date»
    await as({ userId: owner }, (q) => q(`select public.qoyod_backfill($1, ${TODAY} - 30)`, [org]));
    expect((await jobs()).map((j) => j.amount)).toEqual(["20000.00"]);
  });
  it("a movement whose job was ever claimed can't be cancelled (for the day they are released)", async () => {
    const n = await record("drawing", 500);
    const id = await idOf(n);
    await asAdmin((q) => q("update public.qoyod_sync_jobs set status = 'running' where entity_id = $1", [id]));
    // ever claimed decides, not its status now: back to «queued» it still can't be withdrawn (Munira)
    await asAdmin((q) => q("update public.qoyod_sync_jobs set status = 'queued' where entity_id = $1", [id]));
    await expect(as({ userId: owner }, (q) => q("select public.cancel_owner_movement($1, 'تجربة الإلغاء')", [id]))).rejects.toThrow(/sent to qoyod/);
  });
  it("Munira, round 1: a member with settings.manage but not the owner never reads the owner's jobs from the queue", async () => {
    const admin = await createUser("966500008002");
    await asAdmin((q) => q(`insert into public.memberships (organization_id, user_id, role, permission_overrides) values ($1,$2,'finance', '{"grant":["settings.manage"],"deny":[]}'::jsonb)`, [org, admin]));
    await record("deposit", 1234);
    expect((await jobs()).length).toBeGreaterThan(0);
    const seen = await as({ userId: admin }, (q) => q("select amount from public.qoyod_sync_jobs where kind = 'owner_movement'"));
    expect(seen.rows).toHaveLength(0);
    const counted = await as({ userId: admin }, (q) => q<{ n: string }>("select count(*)::text as n from public.qoyod_sync_jobs where entity_type = 'owner_movement' or ref like 'om:%'"));
    expect(counted.rows[0].n).toBe("0");
    // the owner still sees them
    const mine = await as({ userId: owner }, (q) => q("select 1 from public.qoyod_sync_jobs where kind = 'owner_movement'"));
    expect(mine.rows.length).toBeGreaterThan(0);
  });
});
