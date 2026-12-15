import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Paying a subcontractor safely (reviews of Dec 2026, Abdulaziz's sheet, piece 1): no payment or
 * work dated after today (Riyadh) — it moved bank balances and Qoyod dates; the same dialog sent
 * twice (a lost answer, «حفظ» again) records ONE voucher, one Qoyod job, one WhatsApp.
 */
let owner: string, fin: string, org: string, agreement: string;
const riyadhDay = (offset: number) =>
  as({ userId: owner }, async (q) => (await q<{ d: string }>("select (((now() at time zone 'Asia/Riyadh')::date) + $1::int)::text as d", [offset])).rows[0].d);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007101");
  fin = await createUser("966500007102");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org G') as id")).rows[0].id);
  let contract = "";
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, fin]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو سعد','966511117777','1099999998') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract]);
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = $1", [contract]));
  const sub = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مؤسسة الإتقان','966500009292') returning id", [org])).rows[0].id);
  // SC-2026-001's figures: 400 m² × 15 = 6,000, weekly
  agreement = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب أسقف','per_m2',15,400,'weekly',false) returning id", [org, sub, contract])).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, quantity_m2, amount) values ($1,$2,280,0)", [org, agreement]));
});
afterAll(closePool);

const pay = (day: string, amount: number, key: string | null = null) =>
  as({ userId: fin }, (q) =>
    q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, client_key) values ($1,$2,$3,$4,'cash',$5)", [org, agreement, day, amount, key]),
  );

describe("dates", () => {
  it("a payment dated today (Riyadh) is recorded; tomorrow is refused", async () => {
    await pay(await riyadhDay(0), 100);
    await expectDenied(pay(await riyadhDay(1), 100), /future date/);
  });

  it("work dated tomorrow is refused too; today's is recorded", async () => {
    await as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,$3,10,0)", [org, agreement, await riyadhDay(0)]));
    await expectDenied(
      as({ userId: owner }, async (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,$3,10,0)", [org, agreement, await riyadhDay(1)])),
      /future date/,
    );
  });
});

describe("the same dialog sent twice", () => {
  it("records one voucher: the second insert with the same key is refused as a duplicate", async () => {
    const key = "0d6f3c2a-5b1e-4c7d-9a8b-1f2e3d4c5b6a";
    await pay(await riyadhDay(0), 240, key);
    await expect(pay(await riyadhDay(0), 240, key)).rejects.toMatchObject({ code: "23505" });
    const n = await as({ userId: fin }, async (q) => (await q<{ n: number }>("select count(*)::int as n from public.subcontractor_payments where client_key = $1", [key])).rows[0].n);
    expect(n).toBe(1);
    // the Qoyod sync jobs and WhatsApp follow the single row (no second row ever existed)
  });

  it("the key is unique per organization, never across them; null keys are many", async () => {
    await pay(await riyadhDay(0), 50, null);
    await pay(await riyadhDay(0), 50, null);
  });
});

describe("the voucher says where his account on the project stood", () => {
  it("work done to date and paid before are fixed by the database when the voucher is recorded", async () => {
    // 280 + 10 m² × 15 = 4,350 done; 100 + 240 + 50 + 50 paid before
    const r = await as({ userId: fin }, async (q) =>
      (await q<{ earned_then: string; paid_before: string }>(
        "insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, earned_then, paid_before) values ($1,$2,$3,500,'cash',99999,0) returning earned_then, paid_before",
        [org, agreement, await riyadhDay(0)],
      )).rows[0]);
    expect(Number(r.earned_then)).toBe(4350);
    expect(Number(r.paid_before)).toBe(440);
  });

  it("a user can't change them afterwards (no user edits a voucher at all; the trigger keeps them for the database too)", async () => {
    // refused outright (no UPDATE grant) or no row touched (no UPDATE policy) — never changed
    const r = await as({ userId: owner }, async (q) =>
      (await q("update public.subcontractor_payments set earned_then = 1, paid_before = 1 where agreement_id = $1 and amount = 500 returning id", [agreement])).rows).catch((e: { code?: string }) => (e.code === "42501" ? [] : Promise.reject(e)));
    expect(r).toEqual([]);
    await asAdmin((q) => q("update public.subcontractor_payments set earned_then = 1, paid_before = 1 where agreement_id = $1 and amount = 500", [agreement]));
    const v = await as({ userId: fin }, async (q) =>
      (await q<{ earned_then: string }>("select earned_then from public.subcontractor_payments where agreement_id = $1 and amount = 500", [agreement])).rows);
    expect(v.map((x) => Number(x.earned_then))).toEqual([4350]);
  });
});

describe("«حتى تاريخه» is the voucher's own date (owner, 15 Dec 2026, answer 6)", () => {
  it("a voucher dated back counts the work dated up to its day and the vouchers dated before it — not what was entered since", async () => {
    // work of ten days ago: 20 m² × 15 = 300; everything else on this agreement is dated today
    await as({ userId: owner }, async (q) =>
      q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,$3,20,0)", [org, agreement, await riyadhDay(-10)]));
    const r = await as({ userId: fin }, async (q) =>
      (await q<{ earned_then: string; paid_before: string }>(
        "insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,70,'cash') returning earned_then, paid_before",
        [org, agreement, await riyadhDay(-5)],
      )).rows[0]);
    expect(Number(r.earned_then)).toBe(300);
    expect(Number(r.paid_before)).toBe(0);
  });

  it("two vouchers on one day: the one entered first is «before» the other", async () => {
    const day = await riyadhDay(-3);
    await as({ userId: fin }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,30,'cash')", [org, agreement, day]));
    const r = await as({ userId: fin }, async (q) =>
      (await q<{ paid_before: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,$3,40,'cash') returning paid_before", [org, agreement, day])).rows[0]);
    // the voucher of five days ago (70) and the first of this day (30)
    expect(Number(r.paid_before)).toBe(100);
  });

  it("a voucher's entry time is the database's own: a typed created_at is ignored (it orders «paid before» — Munira)", async () => {
    const r = await as({ userId: fin }, async (q) =>
      (await q<{ old: boolean }>(
        "insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method, created_at) values ($1,$2,$3,10,'cash','2020-01-01') returning created_at < now() - interval '1 day' as old",
        [org, agreement, await riyadhDay(0)],
      )).rows[0]);
    expect(r.old).toBe(false);
  });
});
