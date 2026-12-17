import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Piece 5ج-1 (Abdulaziz's sheet): money a subcontractor gives back — a receipt voucher SR-.
 * «مؤسسة الجبس الحديث»: 15.00 / m² on 400 m² = 6,000.00, paid 6,000.00; a measurement trimmed his work to
 * 380 m² (5,700.00) so we hold 300.00 of his (the company and he are not VAT-registered here: the VAT side is 5ج-2).
 */
let owner: string, finance: string, field: string, scoped: string, org: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");
const TODAY = "((now() at time zone 'Asia/Riyadh')::date)";

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007601");
  finance = await createUser("966500007602");
  field = await createUser("966500007603");
  scoped = await createUser("966500007604");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org R') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, scoped]));
});
afterAll(closePool);

let k = 0;
async function contract() {
  return as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو سلطان القحطاني','966511118888','1099999997') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',8000,8000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const c = (await q<{ id: string; number: string }>(`insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, title) values ($1,$2,1,$3,'interior',${TODAY} - 60,10,8000,'sent','فيلا الملقا') returning id, number`, [org, quote, client])).rows[0];
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,8000,'custom')", [org, c.id]);
    return c;
  }).then(async (c) => {
    await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '60 days' where id = $1", [c.id]));
    return c;
  });
}

async function sub() {
  k++;
  return (await as({ userId: owner }, (q) => q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,$2,$3) returning id, number", [org, `مؤسسة الجبس الحديث ${k}`, `96655420${String(k).padStart(3, "0")}`]))).rows[0];
}

async function agreement(subId: string, c: { id: string }, m2 = 400, rate = 15) {
  return (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'جبس','per_m2',$5,$4,'weekly',false) returning id", [org, subId, c.id, m2, rate]))).rows[0].id;
}
const work = (a: string, m2: number, day = `${TODAY} - 20`) =>
  as({ userId: owner }, async (q) => (await q<{ id: string }>(`insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,${day},$3,0) returning id`, [org, a, m2])).rows[0].id);
const pay = (a: string, amount: number, day = `${TODAY} - 15`) =>
  as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>(`insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,${day},$3,'transfer') returning id, number`, [org, a, amount])).rows[0]);

/** example (أ): 400 m² done and paid 6,000.00, then trimmed to 380 m² — 300.00 ours with him */
async function exampleA() {
  const c = await contract();
  const s = await sub();
  const a = await agreement(s.id, c);
  const w = await work(a, 400);
  const p = await pay(a, 6000);
  await asAdmin((q) => q("update public.subcontractor_work set quantity_m2 = 380 where id = $1", [w]));
  return { c, s, a, w, p };
}

const receive = (user: string, a: string, amount: number, method = "transfer", day = TODAY, key: string | null = null) =>
  as({ userId: user }, async (q) => (await q<{ n: string }>(`select public.record_sub_receipt($1, ${day}, $2, $3, null, $4) as n`, [a, amount, method, key])).rows[0].n);
const balance = async (s: string) => Number((await asAdmin((q) => q<{ b: string }>("select private.sub_balance($1)::text as b", [s]))).rows[0].b);
const cash = async (kind = "sub_refund") =>
  (await as({ userId: owner }, (q) => q<{ account: string; amount: string; number: string | null }>(`select account, amount::text, number from public.cash_movements($1, ${TODAY} - 400) where kind = $2`, [org, kind]))).rows;

describe("recording a receipt from him", () => {
  it("(أ) 300.00 by transfer: SR- numbered, balance 0, the bank +300, the project's cost unchanged (criterion 1)", async () => {
    const x = await exampleA();
    expect(await balance(x.s.id)).toBe(-300);
    const costBefore = (await asAdmin((q) => q<{ s: string }>("select subcontractors::text s from private.project_actuals($1)", [x.c.id]))).rows[0].s;
    const n = await receive(finance, x.a, 300);
    expect(n).toMatch(/^SR-\d{4}-\d{3}$/);
    expect(await balance(x.s.id)).toBe(0);
    expect((await cash()).filter((r) => r.number === n)).toEqual([{ account: "bank", amount: "300.00", number: n }]);
    const costAfter = (await asAdmin((q) => q<{ s: string }>("select subcontractors::text s from private.project_actuals($1)", [x.c.id]))).rows[0].s;
    expect(costAfter).toBe(costBefore);
    expect(costAfter).toBe("5700.00");
    const r = (await asAdmin((q) => q<Record<string, string>>("select about, earned_then::text, paid_before::text, received_before::text, taken_then::text, created_by::text from public.subcontractor_receipts where number = $1", [n]))).rows[0];
    expect(r).toMatchObject({ about: "refund", earned_then: "5700.00", paid_before: "6000.00", received_before: "0.00", taken_then: "0.00", created_by: finance });
  });

  it("by cash it goes to the box (criterion 2)", async () => {
    const x = await exampleA();
    const n = await receive(owner, x.a, 300, "cash");
    expect((await cash()).find((r) => r.number === n)).toMatchObject({ account: "cash", amount: "300.00" });
  });

  it("never more than we hold of his: on the agreement and over his whole account; nothing written (criteria 4, 7, 8)", async () => {
    const x = await exampleA();
    await expect(receive(owner, x.a, 300.01)).rejects.toThrow(/more than he owes us:300.00/);
    // he is owed 100.00 on another project: only 200.00 net is ours
    const c2 = await contract();
    const a2 = await agreement(x.s.id, c2, 200, 10);
    await work(a2, 10);
    expect(await balance(x.s.id)).toBeCloseTo(-200, 2);
    await expect(receive(owner, x.a, 250)).rejects.toThrow(/more than he owes us:200.00/);
    // never on the agreement where we owe him
    await expect(receive(owner, a2, 50)).rejects.toThrow(/more than owed here:0.00/);
    expect((await asAdmin((q) => q("select 1 from public.subcontractor_receipts where subcontractor_id = $1", [x.s.id]))).rows).toHaveLength(0);
    // owed 1,000.00 there: nothing at all
    await work(a2, 90);
    await expect(receive(owner, x.a, 1)).rejects.toThrow(/more than he owes us:0.00/);
    // nothing owed anywhere
    const c3 = await contract();
    const s3 = await sub();
    const a3 = await agreement(s3.id, c3);
    await work(a3, 100);
    await pay(a3, 1500);
    await expect(receive(owner, a3, 10)).rejects.toThrow(/more than he owes us:0.00/);
  });

  it("refuses 0, three decimals, a day after today, another method (criteria 5, 6)", async () => {
    const x = await exampleA();
    await expect(receive(owner, x.a, 0)).rejects.toThrow(/invalid amount/);
    await expect(receive(owner, x.a, 100.005)).rejects.toThrow(/invalid amount/);
    await expect(receive(owner, x.a, 100, "transfer", `${TODAY} + 1`)).rejects.toThrow(/future date/);
    await expect(receive(owner, x.a, 100, "cheque")).rejects.toThrow(/invalid method/);
  });

  it("the number is never used up by a refusal", async () => {
    const x = await exampleA();
    const before = (await asAdmin((q) => q<{ c: string }>("select count(*)::text c from public.subcontractor_receipts where organization_id = $1", [org]))).rows[0].c;
    await expect(receive(owner, x.a, 999)).rejects.toThrow();
    const n = await receive(owner, x.a, 100);
    expect(Number(n.slice(-3))).toBe(Number(before) + 1);
  });

  it("the same dialog sent again finds its receipt; the key with another amount is refused", async () => {
    const x = await exampleA();
    const key = "3b9a2c55-6c1d-4f7e-9c0a-111111111111";
    const n = await receive(owner, x.a, 100, "transfer", TODAY, key);
    expect(await receive(owner, x.a, 100, "transfer", TODAY, key)).toBe(n);
    await expect(receive(owner, x.a, 120, "transfer", TODAY, key)).rejects.toThrow(/key changed/);
    expect(await balance(x.s.id)).toBe(-200);
  });

  it("permissions: no direct write, the field supervisor reads none, a member outside the project neither reads nor records (criterion 15)", async () => {
    const x = await exampleA();
    const n = await receive(owner, x.a, 300);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.subcontractor_receipts (organization_id, number, subcontractor_id, agreement_id, contract_id, received_on, amount, method, about) values ($1,'SR-X',$2,$3,$4,current_date,1,'cash','refund')", [org, x.s.id, x.a, x.c.id])));
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractor_receipts set amount = 1 where number = $1", [n])));
    await expect(as({ userId: field }, (q) => q("select 1 from public.subcontractor_receipts"))).resolves.toMatchObject({ rows: [] });
    await expectDenied(receive(field, x.a, 1));
    expect((await as({ userId: scoped }, (q) => q("select 1 from public.subcontractor_receipts where number = $1", [n]))).rows).toHaveLength(0);
    await expectDenied(receive(scoped, x.a, 1));
    // the audit log: his receipt read like his vouchers
    expect((await as({ userId: finance }, (q) => q("select 1 from public.audit_log where table_name = 'subcontractor_receipts'"))).rows.length).toBeGreaterThan(0);
    expect((await as({ userId: field }, (q) => q("select 1 from public.audit_log where table_name = 'subcontractor_receipts'"))).rows).toHaveLength(0);
  });
});

describe("a receipt in every reader of his balance", () => {
  it("his payday and the agreement's cap count it: what he gave back can be paid again (criteria 11, 12)", async () => {
    const x = await exampleA();
    await receive(owner, x.a, 300, "transfer", `${TODAY} - 5`);
    // 20 m² more work later: 300.00 due to him (was covered by the advance before the receipt)
    await work(x.a, 20, `${TODAY} - 3`);
    const due = (await asAdmin((q) => q<{ due: string }>(`select due::text from private.sub_pay_due($1, 4, ${TODAY} + 14)`, [x.s.id]))).rows[0].due;
    expect(due).toBe("300.00");
    // the cap: 6,000.00 paid − 300.00 back + 300.00 = 6,000.00 = the agreement
    const p = await pay(x.a, 300, `${TODAY} - 1`);
    const snap = (await asAdmin((q) => q<{ e: string; b: string }>("select earned_then::text e, paid_before::text b from public.subcontractor_payments where id = $1", [p.id]))).rows[0];
    expect(snap).toEqual({ e: "6000.00", b: "5700.00" });
    await expect(pay(x.a, 0.01)).rejects.toThrow(/more than the agreement/);
  });

  it("cancelling: the owner only, with a reason; the balance and the bank come back; later vouchers count it again (criterion 13)", async () => {
    // an agreement with room (500 m²): the later voucher stays within it after the cancellation
    const c = await contract();
    const s = await sub();
    const a = await agreement(s.id, c, 500);
    const w = await work(a, 400);
    const p0 = await pay(a, 6000);
    await asAdmin((q) => q("update public.subcontractor_work set quantity_m2 = 380 where id = $1", [w]));
    const x = { a, s, p: p0 };
    const n = await receive(owner, x.a, 300, "transfer", `${TODAY} - 5`);
    const id = (await asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_receipts where number = $1", [n]))).rows[0].id;
    await work(x.a, 20, `${TODAY} - 3`);
    const p = await pay(x.a, 300, `${TODAY} - 1`);
    await expectDenied(as({ userId: finance }, (q) => q("select public.cancel_sub_receipt($1,'حوالة رجعت')", [id])));
    await expect(as({ userId: owner }, (q) => q("select public.cancel_sub_receipt($1,'لا')", [id]))).rejects.toThrow(/reason required/);
    // a voucher before it can't go while the receipt stands on it
    await expect(as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1,'خطأ في المبلغ')", [x.p.id]))).rejects.toThrow(/cancel the receipt first:SR-/);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_receipt($1,'حوالة رجعت')", [id]));
    const r = (await asAdmin((q) => q<{ status: string; cancel_reason: string; cancelled_by: string }>("select status, cancel_reason, cancelled_by from public.subcontractor_receipts where id = $1", [id]))).rows[0];
    expect(r).toEqual({ status: "cancelled", cancel_reason: "حوالة رجعت", cancelled_by: owner });
    expect(await balance(x.s.id)).toBe(-300);
    expect((await cash()).filter((m) => m.number === n)).toHaveLength(0);
    const b = (await asAdmin((q) => q<{ b: string }>("select paid_before::text b from public.subcontractor_payments where id = $1", [p.id]))).rows[0].b;
    expect(b).toBe("6000.00");
    await expect(as({ userId: owner }, (q) => q("select public.cancel_sub_receipt($1,'مرة ثانية')", [id]))).rejects.toThrow(/already cancelled/);
  });

  it("a receipt whose room a later voucher used can't be cancelled: it names that voucher (Munira, 5ج-1)", async () => {
    const x = await exampleA();
    const n = await receive(owner, x.a, 300, "transfer", `${TODAY} - 5`);
    await work(x.a, 20, `${TODAY} - 3`);
    const p = await pay(x.a, 300, `${TODAY} - 1`);
    const id = (await asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_receipts where number = $1", [n]))).rows[0].id;
    await expect(as({ userId: owner }, (q) => q("select public.cancel_sub_receipt($1,'حوالة رجعت')", [id]))).rejects.toThrow(new RegExp(`a payment relies on it:${p.number}`));
  });

  it("a receipt never predates the money it returns: refused, and the voucher before it stays (Munira, 5ج-1)", async () => {
    const x = await exampleA();
    await expect(receive(owner, x.a, 300, "transfer", `${TODAY} - 30`)).rejects.toThrow(/more than owed that day:0.00/);
    // on the voucher's own day it's fine; the voucher can't be cancelled while it stands
    const n = await receive(owner, x.a, 300, "transfer", `${TODAY} - 15`);
    await expect(as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1,'خطأ')", [x.p.id]))).rejects.toThrow(new RegExp(`cancel the receipt first:${n}`));
  });

  it("a receipt dated back is checked on every later receipt's day too; a voucher's cancellation against the work (Munira, 5ج-1 round 2)", async () => {
    // work 5,700; 6,000 paid on −15; 200 back on −10; 500 paid on −5
    const c = await contract();
    const s = await sub();
    const a = await agreement(s.id, c, 500);
    const w = await work(a, 400);
    await pay(a, 6000, `${TODAY} - 15`);
    await asAdmin((q) => q("update public.subcontractor_work set quantity_m2 = 380 where id = $1", [w]));
    await receive(owner, a, 200, "transfer", `${TODAY} - 10`);
    const late = await pay(a, 500, `${TODAY} - 5`);
    // 300 dated −14: on −10 it would make 500 back against 300 paid ahead then
    await expect(receive(owner, a, 300, "transfer", `${TODAY} - 14`)).rejects.toThrow(/more than owed that day:100.00/);
    await receive(owner, a, 100, "transfer", `${TODAY} - 14`);
    // 500 more ahead since −5; 400 of it back today, then that voucher can't be cancelled under it
    const n = await receive(owner, a, 400, "transfer", TODAY);
    await expect(as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1,'خطأ')", [late.id]))).rejects.toThrow(new RegExp(`cancel the receipt first:${n}`));
    expect(await balance(s.id)).toBeCloseTo(-100, 2);
  });

  it("its account line follows a voucher cancelled before it and an earlier receipt cancelled (Munira, 5ج-1)", async () => {
    const c = await contract();
    const s = await sub();
    const a = await agreement(s.id, c, 500);
    const w = await work(a, 400);
    await pay(a, 6000, `${TODAY} - 15`);
    const extra = await pay(a, 1000, `${TODAY} - 12`);
    await asAdmin((q) => q("update public.subcontractor_work set quantity_m2 = 380 where id = $1", [w]));
    const n1 = await receive(owner, a, 100, "transfer", `${TODAY} - 6`);
    const n2 = await receive(owner, a, 200, "transfer", `${TODAY} - 5`);
    const snap = async (n: string) => (await asAdmin((q) => q<{ b: string; r: string }>("select paid_before::text b, received_before::text r from public.subcontractor_receipts where number = $1", [n]))).rows[0];
    expect(await snap(n2)).toEqual({ b: "7000.00", r: "100.00" });
    const id1 = (await asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_receipts where number = $1", [n1]))).rows[0].id;
    await as({ userId: owner }, (q) => q("select public.cancel_sub_receipt($1,'سُجّل غلط')", [id1]));
    expect((await snap(n2)).r).toBe("0.00");
    // the 1,000 voucher was a mistake: still 6,000 paid against 5,700 of work, so the 200 receipt stands on it
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1,'مكرر')", [extra.id]));
    expect((await snap(n2)).b).toBe("6000.00");
  });

  it("the payment cap and «paid him more» alerts after a measurement count what he gave back", async () => {
    const x = await exampleA();
    await receive(owner, x.a, 300);
    const net = (await asAdmin((q) => q<{ v: string }>("select private.agreement_paid_net($1)::text v", [x.a]))).rows[0].v;
    expect(net).toBe("5700.00");
  });
});

describe("his page and the WhatsApp (criteria 9, 14)", () => {
  it("his link gains 90 days, the message is queued without our numbers; a cancellation drops it", async () => {
    const x = await exampleA();
    const link = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [x.s.id, hash(link)]));
    await asAdmin((q) => q("update public.subcontractor_portal_links set expires_at = now() + interval '5 days' where subcontractor_id = $1 and revoked_at is null", [x.s.id]));
    await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
    const n = await receive(owner, x.a, 300);
    const id = (await asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_receipts where number = $1", [n]))).rows[0].id;
    const days = (await asAdmin((q) => q<{ d: number }>("select extract(day from expires_at - now())::int d from public.subcontractor_portal_links where subcontractor_id = $1 and revoked_at is null", [x.s.id]))).rows[0].d;
    expect(days).toBeGreaterThanOrEqual(89);
    const m = (await asAdmin((q) => q<{ id: string; kind: string; params: Record<string, unknown>; status: string }>("select id, kind, params, status from public.client_messages where dedupe_key = $1", [`sub_refund:${id}`]))).rows;
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ kind: "sub_refund", status: "queued", params: { amount: 300, project: x.c.number } });
    expect(JSON.stringify(m[0].params)).not.toMatch(/SR-|SC-/);
    const until = (await as("service_role", (q) => q<{ found: boolean; until: string }>("select found, until::text from public.client_message_sub_link($1)", [m[0].id]))).rows[0];
    expect(until.found).toBe(true);
    // his page lists it, his copy opens; another subcontractor's link doesn't open it
    const view = (await as("service_role", (q) => q<{ v: { agreements: { refunds: Record<string, unknown>[] }[] } }>("select public.subcontractor_portal_view($1,$2) v", [x.s.number, link]))).rows[0].v;
    const refunds = view.agreements.flatMap((g) => g.refunds);
    expect(refunds).toHaveLength(1);
    expect(Object.keys(refunds[0]).sort()).toEqual(["about", "amount", "at", "cancelled_on", "method", "number", "received_on", "status"]);
    const doc = (await as("service_role", (q) => q<{ v: { receipt: Record<string, unknown> } | null }>("select public.subcontractor_portal_receipt($1,$2,$3) v", [x.s.number, link, n]))).rows[0].v;
    expect(doc?.receipt).toMatchObject({ number: n, amount: 300, about: "refund", earned_then: 5700, paid_before: 6000, cancelled: null });
    expect(JSON.stringify(doc)).not.toMatch(/cancel_reason|created_by/);
    expect((await as("service_role", (q) => q<{ v: unknown }>("select public.subcontractor_portal_receipt($1,$2,$3) v", [x.s.number, token(), n]))).rows[0].v).toBeNull();
    await as({ userId: owner }, (q) => q("select public.cancel_sub_receipt($1,'حوالة رجعت')", [id]));
    expect((await asAdmin((q) => q<{ status: string }>("select status from public.client_messages where id = $1", [m[0].id]))).rows[0].status).toBe("failed");
    await asAdmin((q) => q("update public.organizations set whatsapp_auto = false where id = $1", [org]));
  });

  it("automatic sending off: nothing queued", async () => {
    const x = await exampleA();
    const n = await receive(owner, x.a, 300);
    const id = (await asAdmin((q) => q<{ id: string }>("select id from public.subcontractor_receipts where number = $1", [n]))).rows[0].id;
    expect((await asAdmin((q) => q("select 1 from public.client_messages where dedupe_key = $1", [`sub_refund:${id}`]))).rows).toHaveLength(0);
  });
});
