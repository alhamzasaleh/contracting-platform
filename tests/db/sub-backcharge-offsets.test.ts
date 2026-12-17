import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";

/*
 * Piece 4هـ-3 stage B (Abdulaziz's sheet, rule 6): a repair deduction settles his oldest unpaid work by offset —
 * «تسوية بالمقاصة» rows on the agreements it touches, carrying his VAT on the work they settle, taking his tax
 * invoice like a voucher, never cash, never a voucher number, never Qoyod. «شركة الأمان»: project A paid in full,
 * project B owes him 2,553.00 (his VAT 333.00); a repair on A costing 600.00 → 690.00 off him.
 */
let owner: string, finance: string, org: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");
const svc = <T extends Record<string, unknown>,>(sql: string, params: unknown[] = []) => as("service_role", async (q) => (await q<T>(sql, params)).rows);
const TODAY = "((now() at time zone 'Asia/Riyadh')::date)";

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007701");
  finance = await createUser("966500007702");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('مؤسسة لاست كوت') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]));
  await asAdmin((q) => q("update public.organizations set vat_number = '311111111111113', address = 'حي الملقا', city = 'الرياض' where id = $1", [org]));
});
afterAll(closePool);

let k = 0;
async function newSub() {
  k++;
  return (await as({ userId: owner }, (q) => q<{ id: string; number: string }>(
    "insert into public.subcontractors (organization_id, name, phone, vat_number, vat_since, address, city) values ($1,$2,$3,'310123456700003','2026-01-01','طريق الملك فهد، حي العليا','الرياض') returning id, number",
    [org, `شركة الأمان ${k}`, `96655430${String(k).padStart(3, "0")}`]))).rows[0];
}

/** an accepted project with his agreement (per m², price with VAT) and work of `m2` × `rate` ten days ago */
async function project(sub: { id: string }, rate: number, m2: number) {
  const c = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'خالد العتيبي','966511119999','1099999997') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',9000,9000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const contract = (await q<{ id: string }>(`insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, warranty_months) values ($1,$2,1,$3,'interior',${TODAY} - 60,10,9000,'sent',6) returning id`, [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,9000,'custom')", [org, contract]);
    return contract;
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '60 days' where id = $1", [c]));
  const agreement = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'دهان','per_m2',$4,1000,'weekly',false,true) returning id", [org, sub.id, c, rate]))).rows[0].id;
  if (m2 > 0) await addWork(agreement, m2, 10);
  return { contract: c, agreement };
}
const addWork = (agreement: string, m2: number, daysAgo: number) =>
  as({ userId: owner }, (q) => q(`insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,${TODAY} - $3::int,$4,0)`, [org, agreement, daysAgo, m2]));
const pay = (agreement: string, amount: number) =>
  as({ userId: finance }, async (q) => (await q<{ id: string }>(`insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,${TODAY},$3,'transfer') returning id`, [org, agreement, amount])).rows[0].id);

/** a warranty repair on `contract` he declined, fixed by someone else for `cost`; the owner records the deduction (approved at once) */
async function deduct(sub: { id: string; number: string }, contract: string, cost = 600) {
  const link = token();
  await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [sub.id, hash(link)]));
  await asAdmin((q) => q("update public.project_stages set status = 'confirmed', progress = 100, confirmed_at = now() - interval '30 days' where contract_id = $1", [contract]));
  const request = (await asAdmin((q) => q<{ id: string }>("insert into public.maintenance_requests (organization_id, contract_id, body, source, covered) values ($1,$2,'تشققات في سقف المجلس','client',true) returning id", [org, contract]))).rows[0].id;
  const fwd = (await as({ userId: owner }, (q) => q<{ id: string }>("select public.forward_maintenance($1,$2,$3,$4) as id", [request, sub.id, "تشققات في سقف المجلس", []]))).rows[0].id;
  await svc("select public.subcontractor_portal_answer_maintenance($1,$2,$3,'decline',null,'مشغول',$4)", [sub.number, link, fwd, []]);
  await asAdmin((q) => q("update public.maintenance_requests set status = 'resolved', cost = $2 where id = $1", [request, cost]));
  return (await as({ userId: owner }, (q) => q<{ id: string }>("select public.record_sub_backcharge($1,$2,$3,'فني بالأجرة') as id", [request, sub.id, cost]))).rows[0].id;
}

type Pay = { id: string; agreement_id: string; method: string; amount: string; vat: string; number: string | null; backcharge_id: string | null; invoice_number: string | null };
const payments = async (sub: { id: string }) =>
  (await asAdmin((q) => q<Pay>(`select p.id, p.agreement_id, p.method, p.amount::text, p.vat::text, p.number, p.backcharge_id, p.invoice_number
    from public.subcontractor_payments p join public.subcontractor_agreements a on a.id = p.agreement_id where a.subcontractor_id = $1 order by p.created_at`, [sub.id]))).rows;
const offsets = async (sub: { id: string }) => (await payments(sub)).filter((p) => p.method === "offset");
/** his balance: > 0 we owe him, < 0 «لنا عنده» */
const due = async (sub: { id: string }) => (await asAdmin((q) => q<{ b: string }>("select round(private.sub_balance($1), 2)::text as b", [sub.id]))).rows[0].b;

describe("the deduction settles his oldest unpaid work by offset (sheet criteria 2, 3, 4, 7)", () => {
  it("690.00 on project B carrying 90.00 of his VAT; the voucher 1,863.00 carries 243.00; no cash, no number, no Qoyod", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150); // 3,000.00 on A, paid in full
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 111); // 2,553.00 on B (his VAT 333.00), unpaid
    expect(await due(sub)).toBe("2553.00");
    const bc = await deduct(sub, a.contract);
    // criterion 2: his balance
    expect(await due(sub)).toBe("1863.00");
    // criterion 3: one offset on B, 690.00, his VAT 90.00, no voucher number
    const off = await offsets(sub);
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ agreement_id: b.agreement, amount: "690.00", vat: "90.00", number: null, backcharge_id: bc });
    // criterion 4: the voucher of what is left carries the rest of his VAT
    const v = await pay(b.agreement, 1863);
    const voucher = (await payments(sub)).find((p) => p.id === v)!;
    expect(voucher).toMatchObject({ amount: "1863.00", vat: "243.00", number: expect.stringMatching(/^SP-/) });
    expect(await due(sub)).toBe("0.00");
    // criterion 7: no cash movement and no Qoyod job for the offset
    const cash = (await as({ userId: finance }, (q) => q<{ n: string }>("select count(*)::text as n from public.cash_movements($1, '2000-01-01') m where m.amount = 690", [org]))).rows[0].n;
    expect(cash).toBe("0");
    const jobs = (await asAdmin((q) => q<{ n: string }>("select count(*)::text as n from public.qoyod_sync_jobs where entity_id = $1", [off[0].id]))).rows[0].n;
    expect(jobs).toBe("0");
    // his tax invoice for that work (2,553.00, VAT 333.00) goes on both: 90.00 on the offset, 243.00 on the voucher;
    // purchase VAT counts 333.00, the offset without a voucher number
    await as({ userId: finance }, (q) => q(`select public.set_sub_invoice_number($1,'INV-778',90,${TODAY})`, [off[0].id]));
    await as({ userId: finance }, (q) => q(`select public.set_sub_invoice_number($1,'INV-778',243,${TODAY})`, [v]));
    const iv = (await as({ userId: finance }, (q) => q<{ number: string | null; vat: string }>("select number, vat::text as vat from public.input_vat_vouchers($1) where sub_number = $2 and invoice_number = 'INV-778' order by vat::numeric", [org, sub.number]))).rows;
    expect(iv).toEqual([{ number: null, vat: "90.00" }, { number: expect.stringMatching(/^SP-/), vat: "243.00" }]);
  });

  it("a user can't write an offset himself", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 50);
    await expect(as({ userId: finance }, (q) => q(`insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,${TODAY},100,'offset')`, [org, a.agreement]))).rejects.toThrow();
  });
});

describe("more than he is owed (sheet criterion 11)", () => {
  it("held as ours with no offset nor VAT; his next work is settled by an offset 690.00 with 90.00, leaving 510.00 (voucher VAT 66.52)", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    await deduct(sub, a.contract);
    expect(await offsets(sub)).toHaveLength(0);
    expect(await due(sub)).toBe("-690.00");
    // new work 1,200.00 (his VAT 156.52) on A
    await addWork(a.agreement, 60, 0);
    const off = await offsets(sub);
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ agreement_id: a.agreement, amount: "690.00", vat: "90.00" });
    expect(await due(sub)).toBe("510.00");
    const v = await pay(a.agreement, 510);
    expect((await payments(sub)).find((p) => p.id === v)).toMatchObject({ vat: "66.52" });
  });
});

describe("cancelling an approved deduction (sheet criterion 17)", () => {
  it("refused while his tax invoice is on its offset; once removed: the offset goes, a credit note, his balance back", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    await project(sub, 23, 111);
    const bc = await deduct(sub, a.contract);
    const [off] = await offsets(sub);
    await as({ userId: finance }, (q) => q(`select public.set_sub_invoice_number($1,'INV-778',90,${TODAY})`, [off.id]));
    await expect(as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'الشق من الجدار نفسه')", [bc]))).rejects.toThrow(/his invoice is on the offset/);
    await as({ userId: finance }, (q) => q("select public.set_sub_invoice_number($1,null,null,null)", [off.id]));
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'الشق من الجدار نفسه')", [bc]));
    expect(await offsets(sub)).toHaveLength(0);
    expect(await due(sub)).toBe("2553.00");
    const cn = (await asAdmin((q) => q<{ cn: string | null }>("select n.number as cn from public.subcontractor_backcharges b left join public.credit_notes n on n.id = b.credit_note_id where b.id = $1", [bc]))).rows[0].cn;
    expect(cn).toMatch(/^CN-/);
  });
});

describe("work taken away after an offset", () => {
  it("an offset beyond his remaining work goes (newest first), never a voucher", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 111);
    await deduct(sub, a.contract);
    expect(await offsets(sub)).toHaveLength(1);
    // B's work deleted: nothing left to settle there → the offset goes, the deduction is held as ours again
    await asAdmin((q) => q("delete from public.subcontractor_work where agreement_id = $1", [b.agreement]));
    expect(await offsets(sub)).toHaveLength(0);
    expect(await due(sub)).toBe("-690.00");
  });
});

describe("his page names an offset with its keys only (allow-list)", () => {
  it("his page: an offset carries its day, amounts, his invoice and ours — nothing of the deduction's request or our costs", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 111);
    await deduct(sub, a.contract);
    const link = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [sub.id, hash(link)]));
    const v = (await svc<{ v: { agreements: { id: string; offsets: Record<string, unknown>[] }[] } }>("select public.subcontractor_portal_view($1,$2) as v", [sub.number, link]))[0].v;
    const g = v.agreements.find((x) => x.id === b.agreement)!;
    expect(g.offsets).toHaveLength(1);
    expect(Object.keys(g.offsets[0]).sort()).toEqual(["amount", "estimated", "id", "invoice_date", "invoice_number", "our_invoice", "paid_on", "taxable", "vat"]);
    expect(g.offsets[0]).toMatchObject({ amount: 690, vat: 90, estimated: true, our_invoice: expect.stringMatching(/^INV-/) });
  });
});

/* Munira's review of stage B (Dec 2026) */
describe("Munira's review of the offsets", () => {
  const snap = async (id: string) =>
    (await asAdmin((q) => q<{ earned: string; before: string; taken: string }>("select earned_then::text as earned, paid_before::text as before, taken_then::text as taken from public.subcontractor_payments where id = $1", [id]))).rows[0];

  it("1. money he gives back for the repair never makes an offset on work already paid", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    await deduct(sub, a.contract);
    await as({ userId: finance }, (q) => q(`select public.record_sub_receipt($1, ${TODAY}, 390, 'cash')`, [a.agreement]));
    expect(await offsets(sub)).toHaveLength(0);
    expect(await due(sub)).toBe("-300.00");
    await as({ userId: finance }, (q) => q(`select public.record_sub_receipt($1, ${TODAY}, 300, 'cash')`, [a.agreement]));
    expect(await offsets(sub)).toHaveLength(0);
    expect(await due(sub)).toBe("0.00");
  });

  it("2. a voucher on the project the offset settled prints what is left to him truly (0.00 after it)", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 111);
    await deduct(sub, a.contract);
    const v = await pay(b.agreement, 1863);
    const s = await snap(v);
    // earned − paid before − taken − this voucher = what is left after it
    expect(Number(s.earned) - Number(s.before) - Number(s.taken) - 1863).toBeCloseTo(0, 2);
    expect(s.taken).toBe("690.00");
  });

  it("4. cancelling a deduction whose offset sits in a closed quarter says so first", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    await project(sub, 23, 111);
    const bc = await deduct(sub, a.contract);
    const [off] = await offsets(sub);
    await as({ userId: finance }, (q) => q(`select public.set_sub_invoice_number($1,'INV-990',90,${TODAY})`, [off.id]));
    // the offset is in a closed quarter (whatever the quarter rule): the cancel must name the closed quarter
    const def = (await asAdmin((q) => q<{ d: string }>("select pg_get_functiondef('private.sub_voucher_closed(public.subcontractor_payments)'::regprocedure) as d"))).rows[0].d;
    await asAdmin((q) => q(def.replace(/AS \$function\$[\s\S]*\$function\$/, "AS $function$ select p.invoice_number = 'INV-990' $function$")));
    try {
      await expect(as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'سبب الإلغاء')", [bc]))).rejects.toThrow(/closed quarter/);
    } finally {
      await asAdmin((q) => q(def));
    }
  });

  it("5. his invoice removed from an offset whose work went: the offset goes, the deduction is ours with him again", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 111);
    await deduct(sub, a.contract);
    const [off] = await offsets(sub);
    await as({ userId: finance }, (q) => q(`select public.set_sub_invoice_number($1,'INV-991',90,${TODAY})`, [off.id]));
    await asAdmin((q) => q("delete from public.subcontractor_work where agreement_id = $1", [b.agreement]));
    expect(await offsets(sub)).toHaveLength(1); // his invoice holds it
    await as({ userId: finance }, (q) => q("select public.set_sub_invoice_number($1,null,null,null)", [off.id]));
    expect(await offsets(sub)).toHaveLength(0);
    expect(await due(sub)).toBe("-690.00");
  });

  it("6. work moved to another subcontractor's agreement: the first one's offset goes too", async () => {
    const sub = await newSub();
    const other = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 111);
    await deduct(sub, a.contract);
    expect(await offsets(sub)).toHaveLength(1);
    const o = await project(other, 23, 0);
    await asAdmin((q) => q("update public.subcontractor_work set agreement_id = $2 where agreement_id = $1", [b.agreement, o.agreement]));
    expect(await offsets(sub)).toHaveLength(0);
    expect(await due(sub)).toBe("-690.00");
  });
});

describe("Munira's review of the offsets, round 2", () => {
  const recv = (agreement: string, amount: number, method = "transfer") =>
    as({ userId: finance }, (q) => q(`select public.record_sub_receipt($1, ${TODAY}, $2, $3)`, [agreement, amount, method]));
  const takenOf = async (id: string) => (await asAdmin((q) => q<{ t: string }>("select taken_then::text as t from public.subcontractor_payments where id = $1", [id]))).rows[0].t;

  it("1. one receipt giving back an advance and a held deduction: only the advance is against his work — no offset", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150); // 3,000.00
    await pay(a.agreement, 3500); // 500.00 ahead
    await deduct(sub, a.contract); // 690.00 held with us
    expect(await due(sub)).toBe("-1190.00");
    await recv(a.agreement, 1190);
    const r = (await asAdmin((q) => q<{ about: string; refund_part: string }>("select about, refund_part::text from public.subcontractor_receipts where agreement_id = $1", [a.agreement]))).rows[0];
    expect(r).toEqual({ about: "mixed", refund_part: "500.00" });
    expect(await offsets(sub)).toHaveLength(0);
    expect(await due(sub)).toBe("0.00");
  });

  it("2. his work lowered by a trigger (the area cut): the offset beyond it goes at once", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 111); // 2,553.00
    await deduct(sub, a.contract); // 690.00 → an offset on B
    await pay(b.agreement, 1863);
    expect((await offsets(sub)).map((o) => o.amount)).toEqual(["690.00"]);
    // quantity changed, the amount priced again by the work trigger
    await asAdmin((q) => q("update public.subcontractor_work set quantity_m2 = 100 where agreement_id = $1", [b.agreement]));
    // 2,300.00 of work − 1,863.00 paid: 437.00 left for the offset, the rest ours with him again
    expect((await offsets(sub)).map((o) => o.amount)).toEqual(["437.00"]);
  });

  it("3. an unrelated deduction cancelled never rewrites a voucher's frozen «taken»", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 111);
    await deduct(sub, a.contract); // D1 → its offset on B
    const v = await pay(b.agreement, 1863);
    expect(await takenOf(v)).toBe("690.00");
    // a voucher typed by mistake and cancelled: the offsets are settled again
    const wrong = await pay(b.agreement, 500);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1,'سند بالغلط')", [wrong]));
    const c2 = await project(sub, 20, 0);
    const d2 = await deduct(sub, c2.contract, 100);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'سجّلناه بالغلط')", [d2]));
    expect(await takenOf(v)).toBe("690.00");
  });

  it("3b. cancelling the deduction the voucher counted takes its share off", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 111);
    const d1 = await deduct(sub, a.contract);
    const v = await pay(b.agreement, 1863);
    expect(await takenOf(v)).toBe("690.00");
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'سجّلناه بالغلط')", [d1]));
    expect(await takenOf(v)).toBe("0.00");
  });

  it("5. money given back for a repair never asks him for a credit note", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150); // 3,000.00, his VAT 391.30
    const v = await pay(a.agreement, 3000);
    await as({ userId: finance }, (q) => q(`select public.set_sub_invoice_number($1,'INV-1',391.30,${TODAY})`, [v]));
    await deduct(sub, a.contract); // 690.00 held
    await recv(a.agreement, 690, "cash");
    const r = (await asAdmin((q) => q<{ about: string; refund_part: string }>("select about, refund_part::text from public.subcontractor_receipts where agreement_id = $1", [a.agreement]))).rows[0];
    expect(r).toEqual({ about: "repair", refund_part: "0.00" });
    const ce = (await asAdmin((q) => q<{ v: string }>("select private.sub_credit_expected($1)::text as v", [a.agreement]))).rows[0].v;
    expect(Number(ce)).toBe(0);
  });
});

describe("Munira's review of the offsets, round 3: a cancelled deduction takes off only its share frozen on each voucher", () => {
  const takenOf = async (id: string) => (await asAdmin((q) => q<{ t: string }>("select taken_then::text as t from public.subcontractor_payments where id = $1", [id]))).rows[0].t;

  it("R3a: a voucher counted a held deduction later settled on another project; cancelling it brings the voucher back to 0", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const d1 = await deduct(sub, a.contract); // 690 held on A
    const v = await pay(a.agreement, 400); // paid ahead on A
    expect(await takenOf(v)).toBe("690.00");
    await project(sub, 23, 111); // his work on B → D1 settles it by offset
    expect((await offsets(sub)).length).toBeGreaterThan(0);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'غلط')", [d1]));
    expect(await takenOf(v)).toBe("0.00");
  });

  it("R3b: cancelling one deduction leaves another's share on the voucher, offsets written after it the same day", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const b = await project(sub, 23, 0);
    const d1 = await deduct(sub, a.contract); // 690 held on A
    await deduct(sub, b.contract, 100); // 115 held on B
    const v = await pay(b.agreement, 500);
    expect(await takenOf(v)).toBe("115.00");
    await addWork(b.agreement, 111, 1);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1,'غلط')", [d1]));
    expect(await takenOf(v)).toBe("115.00");
  });

  it("users can't write the parts", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    await deduct(sub, a.contract);
    const v = await pay(a.agreement, 400);
    await asAdmin((q) => q("update public.subcontractor_payments set taken_parts = '{}'::jsonb, taken_then = 0 where id = $1", [v]));
    expect(await takenOf(v)).toBe("690.00");
  });
});

describe("Abdulaziz's match: the offset settles work in 4d's order (the later of its day and the day it was recorded)", () => {
  it("work dated long ago but recorded today waits behind work recorded on its own day", async () => {
    const sub = await newSub();
    const a = await project(sub, 20, 150);
    await pay(a.agreement, 3000);
    const x = await project(sub, 23, 0);
    const y = await project(sub, 23, 0);
    await addWork(x.agreement, 50, 40); // dated 40 days ago, recorded today
    await asAdmin((q) => q("update public.subcontractor_work set created_at = now() where agreement_id = $1", [x.agreement]));
    await addWork(y.agreement, 50, 20); // dated and recorded 20 days ago
    await asAdmin((q) => q("update public.subcontractor_work set created_at = now() - interval '20 days' where agreement_id = $1", [y.agreement]));
    await deduct(sub, a.contract, 100); // 115 off him
    const offs = await offsets(sub);
    expect(offs).toHaveLength(1);
    expect(offs[0].agreement_id).toBe(y.agreement);
  });
});
