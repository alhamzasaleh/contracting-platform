import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Cash sheet, piece 2 (Abdulaziz, Dec 2026): a staff member's custody is no longer inside the box. A top-up / return
 * says where its cash came from or went to (`cash_side`: bank | cash); an expense leaves the holder's custody only.
 * Example A: bank 80,000 and box 3,000 (no custody) written for day −3; TR-001 5,000 to the box (−2), CU top-up of
 * 2,000 to Ahmed from the box (−2), a 350 expense (−1), 500 returned to the box (0), TR-002 4,000 into the bank (0)
 * → bank 79,000, box 2,500, Ahmed 1,150, total 82,650.
 */
let owner: string, finance: string, ahmed: string, org: string, acc: string;
const TODAY = "((now() at time zone 'Asia/Riyadh')::date)";

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007951");
  finance = await createUser("966500007952");
  ahmed = await createUser("966500007953");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org CU') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]);
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'supervisor')", [org, ahmed]);
    acc = (await q<{ id: string }>("insert into public.petty_cash_accounts (organization_id, holder_id, name) values ($1,$2,'عهدة أحمد') returning id", [org, ahmed])).rows[0].id;
  });
  await asAdmin((q) =>
    q(`insert into public.finance_settings (organization_id, cash_balance, cash_balance_on, box_balance, box_balance_on)
       values ($1, 80000, ${TODAY} - 3, 3000, ${TODAY} - 3)
       on conflict (organization_id) do update set cash_balance = 80000, cash_balance_on = ${TODAY} - 3, box_balance = 3000, box_balance_on = ${TODAY} - 3`, [org]),
  );
});
afterAll(closePool);

const entry = (user: string, kind: string, amount: number, day: string, side: string | null, desc = "عهدة") =>
  as({ userId: user }, async (q) =>
    (await q<{ id: string }>(`insert into public.petty_cash_entries (organization_id, account_id, kind, entry_date, amount, description, cash_side) values ($1,$2,$3,${day},$4,$5,$6) returning id`, [org, acc, kind, amount, desc, side])).rows[0].id);
const transfer = (dir: string, amount: number, day: string) =>
  as({ userId: finance }, (q) => q(`select public.record_cash_transfer($1, $2, $3, ${day}, 'تحويل', null, null)`, [org, dir, amount]));
const sums = () =>
  as({ userId: finance }, async (q) => {
    const rows = (await q<{ account: string; amount: string }>(`select account, amount::text from public.cash_movements($1, ${TODAY} - 3)`, [org])).rows;
    const s = (a: string) => rows.filter((r) => r.account === a).reduce((t, r) => t + Number(r.amount), 0);
    return { bank: 80000 + s("bank"), box: 3000 + s("cash") };
  });
const custody = () =>
  as({ userId: finance }, async (q) =>
    Number((await q<{ b: string }>("select coalesce(sum(case when kind = 'topup' then amount else -amount end), 0)::text as b from public.petty_cash_entries where account_id = $1", [acc])).rows[0].b));

describe("example A: the box is the office's cash only", () => {
  it("TR-001 to the box, a 2,000 top-up from the box: bank 75,000, box 6,000, Ahmed 2,000", async () => {
    await transfer("to_cash", 5000, `${TODAY} - 2`);
    await entry(finance, "topup", 2000, `${TODAY} - 2`, "cash");
    expect(await sums()).toEqual({ bank: 75000, box: 6000 });
    expect(await custody()).toBe(2000);
  });
  it("a 350 expense leaves Ahmed's custody only: the box stays 6,000", async () => {
    await entry(ahmed, "expense", 350, `${TODAY} - 1`, null, "رولات");
    expect(await sums()).toEqual({ bank: 75000, box: 6000 });
    expect(await custody()).toBe(1650);
  });
  it("500 returned to the box, TR-002 4,000 into the bank: bank 79,000, box 2,500, Ahmed 1,150 (total 82,650)", async () => {
    await entry(finance, "return", 500, TODAY, "cash");
    await transfer("to_bank", 4000, TODAY);
    const s = await sums();
    expect(s).toEqual({ bank: 79000, box: 2500 });
    expect(await custody()).toBe(1150);
    expect(s.bank + s.box + (await custody())).toBe(82650);
  });
  it("criterion 2: a top-up from the bank moves the bank, never the box", async () => {
    const id = await entry(finance, "topup", 100, TODAY, "bank");
    expect(await sums()).toEqual({ bank: 78900, box: 2500 });
  });
});

describe("the side of a top-up / return", () => {
  it("an expense has none; a top-up sent without one (an older screen) is from the bank, as it always was", async () => {
    await expectDenied(entry(ahmed, "expense", 10, TODAY, "cash"), /check|violates/);
    const id = await entry(finance, "topup", 10, TODAY, null);
    expect((await asAdmin((q) => q<{ s: string }>("select cash_side as s from public.petty_cash_entries where id = $1", [id]))).rows[0].s).toBe("bank");
    await expectDenied(entry(finance, "topup", 10, TODAY, "custody"), /check|violates/);
  });
});

describe("Qoyod (criterion 15, custody part)", () => {
  it("a top-up / return from the box sends nothing; from the bank its pct: journal as before", async () => {
    await asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled, invoice_status) values ($1, true, 'Approved') on conflict (organization_id) do update set enabled = true", [org]));
    const fromBox = await entry(finance, "topup", 300, TODAY, "cash");
    const fromBank = await entry(finance, "topup", 200, TODAY, "bank");
    const refs = (await asAdmin((q) => q<{ ref: string }>("select ref from public.qoyod_sync_jobs where organization_id = $1 and kind = 'transfer' and entity_type = 'petty_cash'", [org]))).rows.map((r) => r.ref);
    expect(refs).toContain(`pct:${fromBank}`);
    expect(refs).not.toContain(`pct:${fromBox}`);
    // «send earlier from a date» queues no box-side move either
    await asAdmin((q) => q("delete from public.qoyod_sync_jobs where organization_id = $1", [org]));
    await asAdmin((q) => q("select private.qoyod_enqueue_petty($1, null)", [org]));
    const again = (await asAdmin((q) => q<{ ref: string }>("select ref from public.qoyod_sync_jobs where organization_id = $1 and kind = 'transfer' and entity_type = 'petty_cash'", [org]))).rows.map((r) => r.ref);
    expect(again).toContain(`pct:${fromBank}`);
    expect(again).not.toContain(`pct:${fromBox}`);
    await asAdmin(async (q) => {
      await q("delete from public.qoyod_sync_jobs where organization_id = $1", [org]);
      await q("update public.qoyod_settings set enabled = false where organization_id = $1", [org]);
    });
  });
});

describe("example B: the move (nobody's number changes)", () => {
  it("custody counted inside the last box figure is kept apart: box 4,200 − 1,200 = 3,000, Ahmed 1,600, total 83,600", async () => {
    // its own organization: the ledger can't be deleted from (no edits, no deletes)
    const owner2 = await createUser("966500007954");
    await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
    org = await as({ userId: owner2 }, async (q) => (await q<{ id: string }>("select public.create_organization('Org CU B') as id")).rows[0].id);
    await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
    await as({ userId: owner2 }, async (q) => {
      await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]);
      acc = (await q<{ id: string }>("insert into public.petty_cash_accounts (organization_id, holder_id, name) values ($1,$2,'عهدة أحمد') returning id", [org, owner2])).rows[0].id;
    });
    await asAdmin(async (q) => {
      await q(`insert into public.finance_settings (organization_id, cash_balance, cash_balance_on, box_balance, box_balance_on) values ($1, 80000, ${TODAY} - 8, 4200, ${TODAY} - 8)`, [org]);
      // before the piece: 3,000 topped up and 1,800 spent by day −8 (all from the bank, as entries were then)
      await q(`insert into public.petty_cash_entries (organization_id, account_id, kind, entry_date, amount, description, cash_side) values ($1,$2,'topup',${TODAY} - 12,3000,'قديم','bank'), ($1,$2,'expense',${TODAY} - 9,1800,'قديم',null), ($1,$2,'topup',${TODAY} - 6,1000,'بعد','bank'), ($1,$2,'expense',${TODAY} - 4,600,'بعد',null)`, [org, acc]);
      await q("select private.custody_split_backfill()");
    });
    const st = (await asAdmin((q) => q<{ c: string }>("select box_custody::text as c from public.finance_settings where organization_id = $1", [org]))).rows[0];
    expect(Number(st.c)).toBe(1200);
    const rows = (await as({ userId: finance }, (q) => q<{ account: string; amount: string }>(`select account, amount::text from public.cash_movements($1, ${TODAY} - 8)`, [org]))).rows;
    const s = (a: string) => rows.filter((r) => r.account === a).reduce((t, r) => t + Number(r.amount), 0);
    const bank = 80000 + s("bank");
    const box = 4200 - 1200 + s("cash");
    expect({ bank, box }).toEqual({ bank: 79000, box: 3000 });
    expect(await custody()).toBe(1600);
    expect(bank + box + (await custody())).toBe(83600);
  });
  it("writing a new box figure clears it; a user can't set it", async () => {
    await as({ userId: finance }, (q) => q("update public.finance_settings set box_custody = 999 where organization_id = $1", [org]));
    expect(Number((await asAdmin((q) => q<{ c: string }>("select box_custody::text as c from public.finance_settings where organization_id = $1", [org]))).rows[0].c)).toBe(1200);
    await as({ userId: finance }, (q) => q(`update public.finance_settings set box_balance = 3000, box_balance_on = ${TODAY} where organization_id = $1`, [org]));
    expect((await asAdmin((q) => q<{ c: string | null }>("select box_custody::text as c from public.finance_settings where organization_id = $1", [org]))).rows[0].c).toBeNull();
  });
});
