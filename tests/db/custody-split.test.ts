import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { cashWithCustody, custodyOf, type CashMove } from "@/lib/finance/cash";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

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
    await entry(finance, "topup", 100, TODAY, "bank");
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
  it("every top-up / return keeps its pct: job (the reconciliation counts as before); the worker posts nothing for a box-side one", async () => {
    await asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled, invoice_status) values ($1, true, 'Approved') on conflict (organization_id) do update set enabled = true", [org]));
    const fromBox = await entry(finance, "topup", 300, TODAY, "cash");
    const fromBank = await entry(finance, "topup", 200, TODAY, "bank");
    const jobs = () => asAdmin(async (q) => (await q<{ ref: string; amount: string }>("select ref, amount::text from public.qoyod_sync_jobs where organization_id = $1 and kind = 'transfer' and entity_type = 'petty_cash'", [org])).rows);
    const refs = (await jobs()).map((r) => r.ref);
    expect(refs).toContain(`pct:${fromBank}`);
    expect(refs).toContain(`pct:${fromBox}`);
    // «send earlier from a date» queues both too
    await asAdmin((q) => q("delete from public.qoyod_sync_jobs where organization_id = $1", [org]));
    await asAdmin((q) => q("select private.qoyod_enqueue_petty($1, null)", [org]));
    const again = (await jobs()).map((r) => r.ref);
    expect(again).toContain(`pct:${fromBank}`);
    expect(again).toContain(`pct:${fromBox}`);
    await asAdmin(async (q) => {
      await q("delete from public.qoyod_sync_jobs where organization_id = $1", [org]);
      await q("update public.qoyod_settings set enabled = false where organization_id = $1", [org]);
    });
  });
  it("Munira: choosing a cash account reconciles the whole petty-cash net, box-side moves included (as before the piece)", async () => {
    await asAdmin(async (q) => {
      await q("update public.qoyod_settings set enabled = true, receive_account_id = 1, cash_account_id = null where organization_id = $1", [org]);
      await q("update public.qoyod_settings set cash_account_id = 7 where organization_id = $1", [org]);
    });
    const net = (await asAdmin((q) => q<{ n: string }>(
      "select coalesce(sum(case when kind = 'topup' then amount when kind in ('return','expense') then -amount end), 0)::text as n from public.petty_cash_entries where organization_id = $1", [org]))).rows[0].n;
    const moved = (await asAdmin((q) => q<{ n: string }>(
      "select coalesce(sum(case when to_account_id = 7 then amount when from_account_id = 7 then -amount end), 0)::text as n from public.qoyod_sync_jobs where organization_id = $1 and entity_type = 'petty_cash_opening'", [org]))).rows[0].n;
    expect(Number(moved)).toBe(Number(net));
    await asAdmin(async (q) => {
      await q("delete from public.qoyod_sync_jobs where organization_id = $1", [org]);
      await q("update public.qoyod_settings set enabled = false, cash_account_id = null where organization_id = $1", [org]);
    });
  });
});

const cashCustody = (user: string, o = org) =>
  as({ userId: user }, async (q) => (await q<{ account_id: string; holder: string; balance: string; at_box: string | null }>("select account_id, holder, balance::text, at_box::text from public.cash_custody($1) order by holder", [o])).rows);

describe("public.cash_custody (finance.view, every project)", () => {
  it("each holder's whole ledger; at_box is null while the box figure was written after the split", async () => {
    const rows = await cashCustody(finance);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].balance)).toBe(await custody());
    expect(rows[0].at_box).toBeNull();
  });
  it("refused without finance.view", async () => {
    await expectDenied(cashCustody(ahmed), /not allowed/);
  });
  it("Munira: a finance member limited to some projects still counts an expense charged to a project he can't see", async () => {
    const scoped = await createUser("966500007955");
    const token = "tok_" + randomBytes(24).toString("hex");
    const c = await as({ userId: owner }, async (q) => {
      await q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, scoped]);
      const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل','966511117777','1000000008') returning id", [org])).rows[0].id;
      const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
      await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, quote]);
      await q("select public.issue_quote($1, null)", [quote]);
      const k = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'sent') returning id, number", [org, quote, client])).rows[0];
      await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'دفعة',100,1000,'custom')", [org, k.id]);
      await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '60 days')", [org, k.id, createHash("sha256").update(token, "utf8").digest("hex")]);
      return k;
    });
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'محمد',null,'1.1.1.1','x')", [c.number, token]));
    await as({ userId: owner }, (q) => q(`insert into public.petty_cash_entries (organization_id, account_id, contract_id, kind, entry_date, amount, description) values ($1,$2,$3,'expense',${TODAY},90,'مشروع')`, [org, acc, c.id]));
    // he can't see that entry himself…
    const seen = await as({ userId: scoped }, async (q) => (await q("select id from public.petty_cash_entries where contract_id = $1", [c.id])).rows.length);
    expect(seen).toBe(0);
    // …but the custody he is shown counts it, as finance sees it
    const all = await cashCustody(finance);
    expect((await cashCustody(scoped)).map((r) => r.balance)).toEqual(all.map((r) => r.balance));
    expect(Number(all[0].balance)).toBe(await custody());
  });
});

describe("example B: the move (nobody's number changes)", () => {
  let orgB: string, accB: string, owner2: string;
  const sumsB = async (since: string, typed: number) => {
    const rows = (await as({ userId: finance }, (q) => q<{ account: string; amount: string }>(`select account, amount::text from public.cash_movements($1, ${since})`, [orgB]))).rows;
    const s = (a: string) => rows.filter((r) => r.account === a).reduce((t, r) => t + Number(r.amount), 0);
    return { bank: 80000 + s("bank"), boxMoves: s("cash"), typed };
  };
  beforeAll(async () => {
    // its own organization: the ledger can't be deleted from (no edits, no deletes)
    owner2 = await createUser("966500007954");
    await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
    orgB = await as({ userId: owner2 }, async (q) => (await q<{ id: string }>("select public.create_organization('Org CU B') as id")).rows[0].id);
    await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
    await as({ userId: owner2 }, async (q) => {
      await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [orgB, finance]);
      accB = (await q<{ id: string }>("insert into public.petty_cash_accounts (organization_id, holder_id, name) values ($1,$2,'عهدة أحمد') returning id", [orgB, owner2])).rows[0].id;
    });
    await asAdmin(async (q) => {
      await q(`insert into public.finance_settings (organization_id, cash_balance, cash_balance_on, box_balance, box_balance_on) values ($1, 80000, ${TODAY} - 8, 4200, ${TODAY} - 8)`, [orgB]);
      // the box figure was written before the piece (the migration sets this for every org with a box figure)
      await q("update public.finance_settings set box_has_custody = true where organization_id = $1", [orgB]);
      // before the piece: 3,000 topped up and 1,800 spent by day −8 (all from the bank, as entries were then)
      await q(`insert into public.petty_cash_entries (organization_id, account_id, kind, entry_date, amount, description, cash_side) values ($1,$2,'topup',${TODAY} - 12,3000,'قديم','bank'), ($1,$2,'expense',${TODAY} - 9,1800,'قديم',null), ($1,$2,'topup',${TODAY} - 6,1000,'بعد','bank'), ($1,$2,'expense',${TODAY} - 4,600,'بعد',null)`, [orgB, accB]);
    });
  });
  it("custody counted inside the last box figure is kept apart: box 4,200 − 1,200 = 3,000, Ahmed 1,600, total 83,600", async () => {
    const rows = await cashCustody(finance, orgB);
    expect(rows.map((r) => [Number(r.balance), Number(r.at_box)])).toEqual([[1600, 1200]]);
    const s = await sumsB(`${TODAY} - 8`, 4200);
    const box = 4200 - 1200 + s.boxMoves;
    expect({ bank: s.bank, box }).toEqual({ bank: 79000, box: 3000 });
    expect(s.bank + box + 1600).toBe(83600);
  });
  it("Munira: an expense dated back before the box day lowers what was inside it (worked out live, never frozen)", async () => {
    await as({ userId: owner2 }, (q) => q(`insert into public.petty_cash_entries (organization_id, account_id, kind, entry_date, amount, description) values ($1,$2,'expense',${TODAY} - 10,200,'متأخر')`, [orgB, accB]));
    const rows = await cashCustody(finance, orgB);
    expect(rows.map((r) => [Number(r.balance), Number(r.at_box)])).toEqual([[1400, 1000]]);
    // through the app's rule: the box is 4,200 − 1,000 = 3,200, the total 79,000 + 3,200 + 1,400 = 83,600
    // (the 200 had left the box already when it was counted — only its record was late)
    const s = await sumsB(`${TODAY} - 8`, 4200);
    const custodyRows = rows.map((r) => ({ account_id: r.account_id, name: "", holder: r.holder, balance: Number(r.balance), at_box: r.at_box == null ? null : Number(r.at_box) }));
    const moves = (await as({ userId: finance }, (q) => q<{ day: string; account: "bank" | "cash"; amount: string; kind: string; number: string | null }>(`select day::text, account, amount::text, kind, number from public.cash_movements($1, ${TODAY} - 8)`, [orgB]))).rows
      .map((m) => ({ ...m, amount: Number(m.amount) }) as CashMove);
    const day = (await asAdmin((q) => q<{ d: string }>(`select (${TODAY} - 8)::text as d`))).rows[0].d;
    const p = cashWithCustody({ bank: { amount: 80000, on: day }, box: { amount: 4200, on: day } }, moves, custodyOf(custodyRows));
    expect([p.bank.now, p.box?.now, p.total]).toEqual([s.bank, 3200, 83600]);
  });
  it("Munira: a holder negative on the box day was never inside it (owed to him) — the box isn't raised", async () => {
    const ali = await as({ userId: owner2 }, async (q) => (await q<{ id: string }>("insert into public.petty_cash_accounts (organization_id, holder_id, name) values ($1,$2,'عهدة علي') returning id", [orgB, finance])).rows[0].id);
    await as({ userId: owner2 }, (q) => q(`insert into public.petty_cash_entries (organization_id, account_id, kind, entry_date, amount, description, cash_side) values ($1,$2,'topup',${TODAY} - 11,200,'ع','bank'), ($1,$2,'expense',${TODAY} - 9,500,'ع',null)`, [orgB, ali]));
    const rows = (await cashCustody(finance, orgB)).find((r) => r.account_id === ali)!;
    expect([Number(rows.balance), Number(rows.at_box)]).toEqual([-300, 0]);
  });
  it("writing a new box figure clears the flag; a user can't set it", async () => {
    await as({ userId: finance }, (q) => q("update public.finance_settings set box_has_custody = false where organization_id = $1", [orgB]));
    const flag = async () => (await asAdmin((q) => q<{ f: boolean }>("select box_has_custody as f from public.finance_settings where organization_id = $1", [orgB]))).rows[0].f;
    expect(await flag()).toBe(true);
    await as({ userId: finance }, (q) => q(`update public.finance_settings set payday = 26 where organization_id = $1`, [orgB]));
    expect(await flag()).toBe(true);
    await as({ userId: finance }, (q) => q(`update public.finance_settings set box_balance = 3000, box_balance_on = ${TODAY} where organization_id = $1`, [orgB]));
    expect(await flag()).toBe(false);
    expect((await cashCustody(finance, orgB)).every((r) => r.at_box == null)).toBe(true);
    await as({ userId: finance }, (q) => q("update public.finance_settings set box_has_custody = true where organization_id = $1", [orgB]));
    expect(await flag()).toBe(false);
  });
});
