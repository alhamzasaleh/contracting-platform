import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Piece 4هـ-2 (Abdulaziz's sheet; Saleh: the cost is taken off his balance by hand, approved by the owner,
 * never automatically): «مؤسسة الإتقان», not VAT-registered, is owed 3,000.00. She declined MR-… on
 * the 13th; our team repaired it for 480.00 (covered by the warranty).
 */
let owner: string, finance: string, field: string, outsider: string, org: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");
const svc = <T extends Record<string, unknown>,>(sql: string, params: unknown[] = []) => as("service_role", async (q) => (await q<T>(sql, params)).rows);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007501");
  finance = await createUser("966500007502");
  field = await createUser("966500007503");
  outsider = await createUser("966500007504");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org B') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, outsider]));
});
afterAll(closePool);

let k = 0;
async function project(opts: { cost?: number; vat?: boolean; covered?: boolean; months?: number } = {}) {
  k++;
  const ids = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'خالد العتيبي','966511118888','1099999997') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const contract = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, warranty_months) values ($1,$2,1,$3,'interior',((now() at time zone 'Asia/Riyadh')::date) - 60,10,5000,'sent',$4) returning id, number", [org, quote, client, opts.months ?? 6])).rows[0];
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract.id]);
    const sub = (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone, vat_number, vat_since) values ($1,$2,$3,$4,$5) returning id, number",
      [org, `مؤسسة الإتقان ${k}`, `96655410${String(k).padStart(3, "0")}`, opts.vat ? "310123456700003" : null, opts.vat ? "2026-01-01" : null])).rows[0];
    return { contract, sub };
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '60 days' where id = $1", [ids.contract.id]));
  const agreement = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'دهان','per_m2',20,300,'weekly',false) returning id", [org, ids.sub.id, ids.contract.id]))).rows[0].id;
  // 3,000.00 of work, ten days ago
  await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,((now() at time zone 'Asia/Riyadh')::date) - 10,150,0)", [org, agreement]));
  await asAdmin((q) => q("update public.project_stages set status = 'confirmed', progress = 100, confirmed_at = now() - interval '30 days' where contract_id = $1", [ids.contract.id]));
  const request = (await asAdmin((q) => q<{ id: string; number: string }>("insert into public.maintenance_requests (organization_id, contract_id, body, source, covered) values ($1,$2,'تشققات في سقف المجلس','client',$3) returning id, number", [org, ids.contract.id, opts.covered ?? true]))).rows[0];
  const link = token();
  await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [ids.sub.id, hash(link)]));
  const fwd = (await as({ userId: owner }, (q) => q<{ id: string }>("select public.forward_maintenance($1,$2,$3,$4) as id", [request.id, ids.sub.id, "تشققات في سقف المجلس", []]))).rows[0].id;
  return { ...ids, agreement, request, link, fwd };
}
type P = Awaited<ReturnType<typeof project>>;
const decline = (p: P) => svc("select public.subcontractor_portal_answer_maintenance($1,$2,$3,'decline',null,'مشغول بمشروع ثاني',$4)", [p.sub.number, p.link, p.fwd, []]);
const repaired = (p: P, cost = 480, status = "resolved") => asAdmin((q) => q("update public.maintenance_requests set status = $2, cost = $3 where id = $1", [p.request.id, status, cost]));
const record = (user: string, p: P, amount = 480, note: string | null = "أيام عامل 2 × 180 + مواد 120") =>
  as({ userId: user }, async (q) => (await q<{ id: string }>("select public.record_sub_backcharge($1,$2,$3,$4) as id", [p.request.id, p.sub.id, amount, note])).rows[0].id);
const due = async (p: P, day = "((now() at time zone 'Asia/Riyadh')::date)") =>
  (await asAdmin((q) => q<{ due: string; late: string }>(`select due::text, late::text from private.sub_pay_due($1, 4, ${day} + 7)`, [p.sub.id]))).rows[0];
const row = async (id: string) => (await asAdmin((q) => q<{ status: string; auto: boolean; decided_by: string | null; amount: string }>("select status, auto, decided_by, amount::text from public.subcontractor_backcharges where id = $1", [id]))).rows[0];
const ready = async (opts: Parameters<typeof project>[0] = {}) => { const p = await project(opts); await decline(p); await repaired(p, opts.cost ?? 480); return p; };

const withOrgVat = async (fn: () => Promise<void>) => {
  await asAdmin((q) => q("update public.organizations set vat_number = '311111111111113' where id = $1", [org]));
  try { await fn(); } finally { await asAdmin((q) => q("update public.organizations set vat_number = null where id = $1", [org])); }
};

describe("recording a repair deduction", () => {
  it("the accountant's waits for the owner; the balance stays 3,000.00 until then (criteria 1, 2)", async () => {
    const p = await ready();
    expect(await due(p)).toMatchObject({ due: "3000.00" });
    const id = await record(finance, p);
    expect(await row(id)).toMatchObject({ status: "pending", auto: false, amount: "480.00" });
    expect(await due(p)).toMatchObject({ due: "3000.00" });
    // the owner is told (bell), with what and how much
    const n = (await asAdmin((q) => q<{ params: Record<string, unknown>; link: string }>("select params, link from public.notifications where kind = 'sub_backcharge' and user_id = $1 and dedupe_key = $2", [owner, `sub_backcharge:${id}`]))).rows;
    expect(n).toHaveLength(1);
    expect(n[0].params).toMatchObject({ number: p.request.number, contract: p.contract.number, amount: 480 });
    expect(n[0].link).toBe(`/maintenance?r=${p.request.number}`);
    // the accountant can't decide it
    await expectDenied(as({ userId: finance }, (q) => q("select public.decide_sub_backcharge($1, true)", [id])));
    // the owner approves: 2,520.00 left, the oldest work covered first
    await as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, true)", [id]));
    expect(await row(id)).toMatchObject({ status: "approved", decided_by: owner });
    expect(await due(p)).toMatchObject({ due: "2520.00" });
    // deciding again is refused
    await expect(as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, false)", [id]))).rejects.toThrow(/already decided/);
  });

  it("the owner's own is approved at once, with no bell to himself (criterion 3)", async () => {
    const p = await ready();
    const id = await record(owner, p);
    expect(await row(id)).toMatchObject({ status: "approved", auto: true, decided_by: owner });
    expect(await due(p)).toMatchObject({ due: "2520.00" });
    const n = (await asAdmin((q) => q("select 1 from public.notifications where dedupe_key = $1", [`sub_backcharge:${id}`]))).rows;
    expect(n).toHaveLength(0);
  });

  it("lowers the project's subcontractor cost by what was taken back (criterion 4)", async () => {
    const p = await ready();
    const before = (await asAdmin((q) => q<{ s: string; m: string }>("select subcontractors::text as s, maintenance::text as m from private.project_actuals($1)", [p.contract.id]))).rows[0];
    expect(before).toMatchObject({ s: "3000.00", m: "480.00" });
    await record(owner, p);
    const after = (await asAdmin((q) => q<{ s: string; m: string }>("select subcontractors::text as s, maintenance::text as m from private.project_actuals($1)", [p.contract.id]))).rows[0];
    expect(after).toMatchObject({ s: "2520.00", m: "480.00" });
  });

  it("more than his balance: he owes us the rest, his next work pays it first (criterion 5)", async () => {
    const p = await ready({ cost: 3480 });
    await record(owner, p, 3480);
    expect(await due(p)).toMatchObject({ due: "0" });
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,((now() at time zone 'Asia/Riyadh')::date),60,0)", [org, p.agreement]));
    // 1,200.00 of new work − 480.00 ours with him
    expect(await due(p)).toMatchObject({ due: "720.00" });
  });

  it("never more than the repair cost, never twice, never without his refusal (criteria 6, 7)", async () => {
    const p = await ready();
    await expect(record(owner, p, 600)).rejects.toThrow(/more than the repair cost/);
    await record(owner, p, 300);
    await expect(record(owner, p, 100)).rejects.toThrow(/already deducted/);
    // accepted (not declined): no deduction
    const q2 = await project();
    await svc("select public.subcontractor_portal_answer_maintenance($1,$2,$3,'accept',((now() at time zone 'Asia/Riyadh')::date),null,$4)", [q2.sub.number, q2.link, q2.fwd, []]);
    await repaired(q2);
    await expect(record(owner, q2)).rejects.toThrow(/did not decline/);
    // the repair not done yet
    const q3 = await project();
    await decline(q3);
    await expect(record(owner, q3)).rejects.toThrow(/repair not done/);
  });

  it("a VAT-registered subcontractor: our tax invoice needs his address — without it refused, nothing written (4هـ-3 replaced «waits for Saleh's word»)", async () => {
    await withOrgVat(async () => {
      const p = await ready({ vat: true });
      await expect(record(owner, p)).rejects.toThrow(/subcontractor address missing/);
      expect((await asAdmin((q) => q("select 1 from public.subcontractor_backcharges where maintenance_id = $1", [p.request.id]))).rows).toHaveLength(0);
    });
    // a company without a VAT number: no VAT, as for an unregistered one (4هـ-3, criterion 13)
    const p2 = await ready({ vat: true });
    expect(await row(await record(owner, p2))).toMatchObject({ status: "approved", amount: "480.00" });
  });

  it("the owner cancels an approved one with a reason: the balance comes back (criterion 9)", async () => {
    const p = await ready();
    const id = await record(owner, p);
    await expectDenied(as({ userId: finance }, (q) => q("select public.cancel_sub_backcharge($1,'اتفقنا يصلّح بنفسه')", [id])));
    await expect(as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'')", [id]))).rejects.toThrow(/reason/);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'اتفقنا يصلّح بنفسه المرة الجاية')", [id]));
    expect(await row(id)).toMatchObject({ status: "cancelled" });
    expect(await due(p)).toMatchObject({ due: "3000.00" });
    // a new one may follow
    await record(owner, p, 200);
  });

  it("the repair's cost can't go under what was taken off him", async () => {
    const p = await ready();
    await record(owner, p);
    await expect(asAdmin((q) => q("update public.maintenance_requests set cost = 400 where id = $1", [p.request.id]))).rejects.toThrow(/below the deduction/);
    await expect(asAdmin((q) => q("update public.maintenance_requests set covered = false where id = $1", [p.request.id]))).rejects.toThrow(/below the deduction/);
    await asAdmin((q) => q("update public.maintenance_requests set cost = 500 where id = $1", [p.request.id]));
  });

  it("the payment cap counts it like a payment", async () => {
    const p = await ready();
    await record(owner, p);
    // the agreement is 300 m² × 20 = 6,000.00; 480.00 taken: at most 5,520.00 more may be paid
    await expect(as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,((now() at time zone 'Asia/Riyadh')::date),5600,'transfer')", [org, p.agreement]))).rejects.toThrow(/more than the agreement/);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,((now() at time zone 'Asia/Riyadh')::date),5520,'transfer')", [org, p.agreement]));
  });

  it("a request charged to the client has no deduction (a contract with no warranty takes no request at all)", async () => {
    const p = await ready();
    await asAdmin((q) => q("update public.maintenance_requests set covered = false where id = $1", [p.request.id]));
    await expect(record(owner, p)).rejects.toThrow(/not covered/);
  });
});

describe("who sees it", () => {
  it("the field supervisor reads none of it and can't record one (criterion 10)", async () => {
    const p = await ready();
    await record(owner, p);
    const rows = await as({ userId: field }, (q) => q("select * from public.subcontractor_backcharges"));
    expect(rows.rows).toHaveLength(0);
    await expectDenied(record(field, p));
  });

  it("a finance member limited to other projects reads none of it and can't record one", async () => {
    const p = await ready();
    await record(owner, p);
    const rows = await as({ userId: outsider }, (q) => q("select * from public.subcontractor_backcharges where contract_id = $1", [p.contract.id]));
    expect(rows.rows).toHaveLength(0);
    await expectDenied(record(outsider, p));
  });

  it("no user writes the table directly", async () => {
    const p = await ready();
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.subcontractor_backcharges (organization_id, subcontractor_id, agreement_id, contract_id, maintenance_id, forward_id, amount, status) values ($1,$2,$3,$4,$5,$6,100,'approved')", [org, p.sub.id, p.agreement, p.contract.id, p.request.id, p.fwd])));
  });

  it("his page: the approved one and its day, a cancelled one marked — no request number, no repairer (criterion 11)", async () => {
    const p = await ready();
    const a = await record(owner, p, 300);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'خطأ في المبلغ')", [a]));
    await record(owner, p, 480);
    const v = (await svc<{ v: { amount: number; status: string; on: string }[] }>("select public.subcontractor_portal_backcharges($1,$2) as v", [p.sub.number, p.link]))[0].v;
    expect(v.map((x) => [x.status, Number(x.amount)])).toEqual([["cancelled", 300], ["approved", 480]]);
    // which request it was for, in the words he was sent (Sara): his declined forward, never our number
    expect((v as unknown as { about: string; forward_id: string }[])[1]).toMatchObject({ about: "تشققات في سقف المجلس", forward_id: p.fwd });
    const text = JSON.stringify(v);
    expect(text).not.toContain(p.request.number);
    expect(text).not.toMatch(/reason|note|cost/);
    // a wrong token reads nothing
    expect((await svc<{ v: unknown }>("select public.subcontractor_portal_backcharges($1,$2) as v", [p.sub.number, token()]))[0].v).toBeNull();
  });
});

describe("bug-hunter's review", () => {
  it("he declined, was asked again and did it himself: nothing can be taken off him (criterion 7)", async () => {
    const p = await project();
    await decline(p);
    const again = (await as({ userId: owner }, (q) => q<{ id: string }>("select public.forward_maintenance($1,$2,$3,$4) as id", [p.request.id, p.sub.id, "تشققات في سقف المجلس", []]))).rows[0].id;
    await svc("select public.subcontractor_portal_answer_maintenance($1,$2,$3,'accept',((now() at time zone 'Asia/Riyadh')::date) + 1,null,$4)", [p.sub.number, p.link, again, []]);
    await repaired(p);
    await expectDenied(record(finance, p), /did not decline/);
  });

  it("approving re-checks his VAT registration: a number entered meanwhile → «tax status changed» (4هـ-3, rule 4)", async () => {
    await withOrgVat(async () => {
      const p = await ready();
      const id = await record(finance, p);
      await as({ userId: owner }, (q) => q("update public.subcontractors set vat_number = '310123456700003', vat_since = '2026-01-01', address = 'حي العليا' where id = $1", [p.sub.id]));
      await expectDenied(as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, true)", [id])), /tax status changed/);
      // refusing it stays possible
      await as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, false)", [id]));
    });
  });

  it("the bell can decide it (its id) and names the project next to the contract (integration review)", async () => {
    const p = await ready();
    await asAdmin(async (q) => { await q("select set_config('app.contract_title', 'on', true)"); await q("update public.contracts set title = 'مجلس الملقا' where id = $1", [p.contract.id]); });
    const id = await record(finance, p);
    const n = (await asAdmin((q) => q<{ params: Record<string, unknown> }>("select params from public.notifications where kind = 'sub_backcharge' and user_id = $1 and dedupe_key = $2", [owner, `sub_backcharge:${id}`]))).rows[0];
    expect(n.params.approval_id).toBe(id);
    const feed = (await as({ userId: owner }, (q) => q<{ kind: string; project: string | null }>("select kind, project from public.notification_feed($1, 50)", [org]))).rows;
    expect(feed.find((r) => r.kind === "sub_backcharge")?.project).toBe("مجلس الملقا");
  });
  it("«paid him more than he earned» counts a deduction like a payment: the rule, and both alerts read it (a guard — a sheet or a cancelled order on a project with a deduction is too long to stage here)", async () => {
    // 3,000 done, 2,600 paid, 480 taken off; a sheet trims his work to 2,800 → 2,600 + 480 − 2,800 = 280 over
    const p = await ready();
    await record(owner, p);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,((now() at time zone 'Asia/Riyadh')::date),2520,'cash')", [org, p.agreement]));
    const over = (await asAdmin((q) => q<{ v: string }>(
      "select (select coalesce(sum(amount),0) from public.subcontractor_payments where agreement_id = $1 and method <> 'offset') + (select coalesce(sum(amount),0) from public.subcontractor_backcharges where agreement_id = $1 and status = 'approved') - 2800 as v", [p.agreement]))).rows[0].v;
    expect(Number(over)).toBe(200);
    // the functions read the same rule
    const src = (await asAdmin((q) => q<{ d: string }>("select string_agg(pg_get_functiondef(p.oid), '') as d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname in ('measure_subcontractors', 'sub_dues_on_cancel')"))).rows[0].d;
    // both read one rule since 5ج-1: vouchers + approved deductions − money he gave back
    expect(src.match(/private\.agreement_paid_net/g)?.length).toBe(2);
    const net = (await asAdmin((q) => q<{ v: string }>("select private.agreement_paid_net($1)::text as v", [p.agreement]))).rows[0].v;
    expect(Number(net)).toBe(2520 + 480);
  });
  it("his voucher prints what was taken off him by its day, so «left after» matches his statement (2,520 paid → 0)", async () => {
    const p = await ready();
    await record(owner, p);
    const v = (await as({ userId: finance }, (q) => q<{ number: string; earned_then: string; paid_before: string; taken_then: string }>(
      "insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,((now() at time zone 'Asia/Riyadh')::date),2520,'cash') returning number, earned_then::text, paid_before::text, taken_then::text", [org, p.agreement]))).rows[0];
    expect(v).toMatchObject({ earned_then: "3000.00", paid_before: "0.00", taken_then: "480.00" });
    // users never write it: refused (no column grant) or kept by the trigger
    await as({ userId: owner }, (q) => q("update public.subcontractor_payments set taken_then = 0 where number = $1", [v.number])).catch((e: Error) => expect(e.message).toMatch(/permission denied/));
    expect((await asAdmin((q) => q<{ t: string }>("select taken_then::text as t from public.subcontractor_payments where number = $1", [v.number]))).rows[0].t).toBe("480.00");
    // his own copy carries it
    const mine = (await svc<{ v: { voucher: { taken_then: number } } }>("select public.subcontractor_portal_voucher($1,$2,$3) as v", [p.sub.number, p.link, v.number]))[0].v;
    expect(Number(mine.voucher.taken_then)).toBe(480);
  });
});

describe("Munira's review", () => {
  it("approving re-checks the request: reopened and sent to him again, he fixed it himself → refused", async () => {
    const p = await ready();
    const id = await record(finance, p);
    await asAdmin((q) => q("update public.maintenance_requests set status = 'in_progress' where id = $1", [p.request.id]));
    const again = (await as({ userId: owner }, (q) => q<{ id: string }>("select public.forward_maintenance($1,$2,$3,$4) as id", [p.request.id, p.sub.id, "تشققات في سقف المجلس", []]))).rows[0].id;
    await expect(as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, true)", [id]))).rejects.toThrow(/repair not done/);
    // he took it and the repair is done again (Munira, second round: the test must reach the second rule)
    await svc("select public.subcontractor_portal_answer_maintenance($1,$2,$3,'accept',((now() at time zone 'Asia/Riyadh')::date),null,$4)", [p.sub.number, p.link, again, []]);
    await repaired(p);
    await expect(as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, true)", [id]))).rejects.toThrow(/he did not decline it/);
    // rejecting it stays possible
    await as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, false)", [id]));
    expect(await row(id)).toMatchObject({ status: "rejected" });
  });
  it("cancelling a deduction gives it back on the vouchers paid after it: «left after» = his statement", async () => {
    const p = await ready();
    const id = await record(owner, p);
    const v = (await as({ userId: finance }, (q) => q<{ number: string }>(
      "insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,((now() at time zone 'Asia/Riyadh')::date),1000,'cash') returning number", [org, p.agreement]))).rows[0];
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1, 'خصم بالخطأ')", [id]));
    const t = (await asAdmin((q) => q<{ t: string }>("select taken_then::text as t from public.subcontractor_payments where number = $1", [v.number]))).rows[0].t;
    expect(t).toBe("0.00");
  });
  it("a VAT registration dated on or before an approved deduction is refused (it was taken without VAT while the company was registered)", async () => {
    await withOrgVat(async () => {
      const p = await ready();
      await record(owner, p);
      await expect(as({ userId: owner }, (q) => q("update public.subcontractors set vat_number = '310123456700003', vat_since = '2026-01-01', address = 'حي العليا' where id = $1", [p.sub.id]))).rejects.toThrow(/vat date has (backcharges|vouchers)/);
    });
    // a company without a VAT number charges none whatever his registration (4هـ-3): his day can be set
    const p2 = await ready();
    await record(owner, p2);
    await as({ userId: owner }, (q) => q("update public.subcontractors set vat_number = '310123456700003', vat_since = '2026-01-01' where id = $1", [p2.sub.id]));
  });
});

