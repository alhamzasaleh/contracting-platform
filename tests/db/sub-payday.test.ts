import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";
import { subPayState } from "@/lib/subcontractors/payday";

/*
 * Piece 4d (Abdulaziz's sheet; Saleh, 16 Dec 2026): subcontractors are paid on one weekday. The payday
 * notice (08:00 Riyadh, the daily job) and the app's `subPayState` follow one rule.
 */
let owner: string, scoped: string, field: string, org: string;
const svc = <T extends Record<string, unknown>,>(sql: string, params: unknown[] = []) => as("service_role", async (q) => (await q<T>(sql, params)).rows);
const todayRiyadh = async () => (await asAdmin((q) => q<{ d: string; dow: number }>("select ((now() at time zone 'Asia/Riyadh')::date)::text as d, extract(dow from (now() at time zone 'Asia/Riyadh')::date)::int as dow"))).rows[0];

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007301");
  scoped = await createUser("966500007302");
  field = await createUser("966500007303");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org P') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, scoped]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]));
});
afterAll(closePool);

let n = 0;
/** an accepted contract and a weekly agreement of a new subcontractor on it */
async function sub(active = true) {
  n++;
  const ids = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'عميل',$2) returning id", [org, `9665110000${String(n).padStart(2, "0")}`])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract]);
    const s = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,$2,$3) returning id", [org, `مقاول ${n}`, `9665520000${String(n).padStart(2, "0")}`])).rows[0].id;
    return { contract, s };
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = $1", [ids.contract]));
  const agreement = await as({ userId: owner }, async (q) =>
    (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule, auto_progress) values ($1,$2,$3,'أسقف','lump',100000,'weekly',false) returning id", [org, ids.s, ids.contract])).rows[0].id,
  );
  /** work dated `day`, recorded on `recorded` (Riyadh days, yyyy-mm-dd): a share of the 100,000 lump sum */
  const work = async (day: string, amount: number, recorded = day) => {
    const id = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent) values ($1,$2,least($3::date, (now() at time zone 'Asia/Riyadh')::date),$4) returning id", [org, agreement, day, amount / 1000])).rows[0].id);
    await asAdmin((q) => q("update public.subcontractor_work set work_date = $2::date, created_at = ($3::date + time '10:00') at time zone 'Asia/Riyadh' where id = $1", [id, day, recorded]));
  };
  const pay = (amount: number) => as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, amount) values ($1,$2,$3)", [org, agreement, amount]));
  if (!active) await asAdmin((q) => q("update public.subcontractors set is_active = false where id = $1", [ids.s]));
  return { ...ids, agreement, work, pay };
}

const ago = (today: string, days: number) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

describe("the database's rule is the app's", () => {
  it("next payday: strictly after (Thursday → the next Thursday)", async () => {
    const r = await asAdmin((q) => q<{ a: string; b: string; c: string }>("select private.next_payday('2026-12-16', 4)::text as a, private.next_payday('2026-12-17', 4)::text as b, private.next_payday('2026-12-13', 3)::text as c"));
    expect(r.rows[0]).toEqual({ a: "2026-12-17", b: "2026-12-24", c: "2026-12-16" });
  });

  it("owed on paydays up to today, and late, match subPayState (criterion 18)", async () => {
    const { d: today } = await todayRiyadh();
    const x = await sub();
    const lines = [
      { day: ago(today, 20), amount: 2400 },
      { day: ago(today, 9), amount: 1800 },
      { day: ago(today, 3), amount: 1200 },
      { day: ago(today, 30), amount: 960, recorded: ago(today, 2) },
    ];
    for (const l of lines) await x.work(l.day, l.amount, l.recorded);
    await x.pay(3000);
    for (const wd of [0, 3, 4]) {
      const app = subPayState(lines.map((l) => ({ day: l.day, recorded: l.recorded ?? l.day, amount: l.amount })), 3000, wd, today);
      const dueApp = app.flows.filter((f) => f.payday <= today).reduce((a, f) => a + f.amount, 0);
      const db = (await asAdmin((q) => q<{ due: number; late: number }>("select due::float as due, late::float as late from private.sub_pay_due($1, $2, $3::date)", [x.s, wd, today]))).rows[0];
      expect(db.due).toBeCloseTo(dueApp, 2);
      expect(db.late).toBeCloseTo(app.late?.amount ?? 0, 2);
    }
  });
});

describe("the payday notice", () => {
  it("on the payday: one notice to the owner with the count, total and late; never twice; nothing to a scoped member or a field supervisor (criteria 3, 11, 12, 13)", async () => {
    const { d: today, dow } = await todayRiyadh();
    await asAdmin((q) => q("insert into public.finance_settings (organization_id, sub_payday) values ($1,$2) on conflict (organization_id) do update set sub_payday = excluded.sub_payday", [org, dow]));
    await asAdmin((q) => q("delete from public.notifications where kind = 'subcontractor_payday'"));
    // A: 2,400 late (its payday a week ago), B (stopped, still owed): 1,500 due today
    const a = await sub();
    await a.work(ago(today, 10), 2400);
    const b = await sub(false);
    await b.work(ago(today, 3), 1500);
    // C: paid ahead — not counted
    const c = await sub();
    await c.work(ago(today, 10), 1000);
    await c.pay(1200);
    await svc("select public.run_sub_payday()");
    await svc("select public.run_sub_payday()");
    const rows = (await asAdmin((q) => q<{ user_id: string; params: { count: number; amount: number; late: number }; link: string }>("select user_id, params, link from public.notifications where kind = 'subcontractor_payday'"))).rows;
    expect(rows.map((r) => r.user_id)).toEqual([owner]);
    expect(rows[0].link).toBe("/projects/subcontractors?view=owed");
    // other subcontractors of earlier tests are counted too: check this test's own part is there
    expect(rows[0].params.count).toBeGreaterThanOrEqual(2);
    expect(Number(rows[0].params.late)).toBeGreaterThanOrEqual(2400);
    expect(Number(rows[0].params.amount)).toBeGreaterThanOrEqual(3900);
  });

  it("not the payday: no notice (criterion 14: nothing owed is the same total ≤ 0 check)", async () => {
    const { dow } = await todayRiyadh();
    await asAdmin((q) => q("update public.finance_settings set sub_payday = $2 where organization_id = $1", [org, (dow + 1) % 7]));
    await asAdmin((q) => q("delete from public.notifications where kind = 'subcontractor_payday'"));
    await svc("select public.run_sub_payday()");
    expect((await asAdmin((q) => q("select 1 from public.notifications where kind = 'subcontractor_payday'"))).rows).toHaveLength(0);
  });

  it("the 7 / 14 / 30-day reminders stopped (criterion 17)", async () => {
    expect((await svc<{ n: number }>("select public.run_sub_due_reminders() as n"))[0].n).toBe(0);
  });

  it("any member reads the weekday; the setting is 0–6", async () => {
    const { dow } = await todayRiyadh();
    const r = await as({ userId: field }, async (q) => (await q<{ d: number }>("select public.sub_payday($1) as d", [org])).rows[0].d);
    expect(r).toBe((dow + 1) % 7);
    await expect(asAdmin((q) => q("update public.finance_settings set sub_payday = 7 where organization_id = $1", [org]))).rejects.toThrow();
  });
});
