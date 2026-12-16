import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, sendAsBefore } from "./db";

/**
 * Measurement sheets and quantity settlement (owner, Nov 2026): the difference between measured and
 * agreed m² at the contract's price per m² (same discount %, VAT) is settled in the final payment.
 */
let owner: string, sup: string, fin: string, viewer: string, restricted: string;
let org: string, client: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const SIG = "data:image/png;base64,iVBORw0KGgo=";
type Made = { id: string; number: string; token: string; payments: string[]; final: string };

const VIEW = (method: "unit" | "lump" = "unit") => JSON.stringify({
  method, service: "gypsum", discountPercent: 10, vatPercent: 15, subtotal: 7800, discount: 780,
  workTypes: [{ workType: "ceilings", area: 100, pricePerM2: 50, total: 5000 }, { workType: "partitions", area: 40, pricePerM2: 70, total: 2800 }],
});

async function makeContract(opts: { method?: "unit" | "lump"; accept?: boolean; percents?: number[] } = {}): Promise<Made> {
  const { method = "unit", accept = true, percents = [50, 50] } = opts;
  const total = 8073; // 7020 net + 15 %
  const token = "tok_" + randomBytes(24).toString("hex");
  const made = await as({ userId: owner }, async (q) => {
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total, vat_percent) values ($1,$2,1,'{}','{}',$3::jsonb,7020,$4,15)", [org, quote, VIEW(method), total]);
    await q("select public.issue_quote($1, null)", [quote]);
    const c = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,$4,'sent') returning id, number", [org, quote, client, total])).rows[0];
    const payments: string[] = [];
    for (const [i, p] of percents.entries()) {
      const due = i === 0 ? "signing" : i === percents.length - 1 ? "handover" : "custom";
      payments.push((await q<{ id: string }>("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,$3,$4,$5,$6,$7) returning id", [org, c.id, i + 1, `دفعة ${i + 1}`, p, Math.round(total * p) / 100, due])).rows[0].id);
    }
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '60 days')", [org, c.id, hash(token)]);
    return { id: c.id, number: c.number, token, payments };
  });
  let final = "";
  if (accept) {
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'محمد',null,'1.1.1.1','x')", [made.number, made.token]));
    final = await asAdmin(async (q) => {
      await q("delete from public.project_stages where contract_id = $1", [made.id]);
      await q("insert into public.project_stages (organization_id, contract_id, seq, name) values ($1,$2,1,'تركيب')", [org, made.id]);
      return (await q<{ id: string }>("insert into public.project_stages (organization_id, contract_id, seq, name, is_final, payment_event) values ($1,$2,2,'التسليم',true,'handover') returning id", [org, made.id])).rows[0].id;
    });
  }
  return { ...made, final };
}

const draft = (contract: string, lines: { work_type: string; measured_area: number }[], who = sup) =>
  as({ userId: who }, async (q) => (await q<{ id: string; number: string }>("insert into public.contract_measurements (organization_id, contract_id, lines) values ($1,$2,$3::jsonb) returning id, number", [org, contract, JSON.stringify(lines)])).rows[0]);
const send = (id: string, who = sup) => as({ userId: who }, (q) => q("select public.send_measurement($1)", [id]));
const answer = (c: Made, id: string, approve: boolean, note: string | null = null, sig: string | null = SIG) =>
  as("service_role", async (q) => (await q<{ ok: boolean }>("select public.portal_answer_measurement($1,$2,$3,$4,'محمد',$5,$6,'1.1.1.1','x') as ok", [c.number, c.token, id, approve, note, sig])).rows[0].ok);
const payments = (contract: string) =>
  asAdmin(async (q) => (await q<{ seq: number; amount: string; status: string; kind: string; due_event: string; measure_adjust: string; paid_amount: string | null }>("select seq, amount, status, kind, due_event, measure_adjust, paid_amount from public.contract_payments where contract_id = $1 order by seq", [contract])).rows
    .map((p) => ({ seq: p.seq, amount: Number(p.amount), status: p.status, kind: p.kind, due: p.due_event, adjust: Number(p.measure_adjust), paid: p.paid_amount == null ? null : Number(p.paid_amount) })));
const handOver = async (c: Made) => {
  // stages are received in order: the work stage first
  await asAdmin(async (q) => {
    await q("set local session_replication_role = replica");
    await q("update public.project_stages set status = 'confirmed', progress = 100, confirmed_at = now() where contract_id = $1 and not is_final", [c.id]);
  });
  await asAdmin((q) => q("update public.project_stages set status = 'awaiting_client' where id = $1", [c.final]));
  return as("service_role", (q) => q("select public.portal_confirm_stage($1,$2,$3,'محمد',$4,'1.1.1.1','x')", [c.number, c.token, c.final, SIG]));
};
const measurement = (id: string) =>
  asAdmin(async (q) => (await q<{ status: string; diff_subtotal: string; diff_vat: string; diff_total: string; credit_amount: string; lines: { work_type: string; agreed_area: number; measured_area: number; price_per_m2: number; diff_area: number; diff_amount: number }[] }>("select * from public.contract_measurements where id = $1", [id])).rows[0]);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500004001");
  sup = await createUser("966500004002");
  fin = await createUser("966500004003");
  viewer = await createUser("966500004004");
  restricted = await createUser("966500004005");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org M') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'supervisor'),($1,$3,'finance'),($1,$4,'viewer'),($1,$5,'supervisor')", [org, sup, fin, viewer, restricted]);
    await q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, restricted]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل','966511113333','1000000008') returning id", [org])).rows[0].id;
  });
});
afterAll(closePool);

describe("measurement sheet", () => {
  it("prices the difference at the contract's price per m², discount % and VAT; numbered MS-", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 110 }, { work_type: "partitions", measured_area: 38 }]);
    expect(m.number).toMatch(/^MS-\d{4}-\d{3}$/);
    const r = await measurement(m.id);
    expect(r.lines).toEqual([
      { work_type: "ceilings", agreed_area: 100, measured_area: 110, price_per_m2: 50, diff_area: 10, diff_amount: 500 },
      { work_type: "partitions", agreed_area: 40, measured_area: 38, price_per_m2: 70, diff_area: -2, diff_amount: 0 },
    ]);
    // owner, Dec 2026: only m² above the contract are charged — 500 × 0.9 = 450 · VAT 67.50 · 517.50
    expect([Number(r.diff_subtotal), Number(r.diff_vat), Number(r.diff_total)]).toEqual([450, 67.5, 517.5]);
  });

  it("refuses a lump-sum contract, a contract not accepted, an unknown or repeated work type", async () => {
    const lump = await makeContract({ method: "lump" });
    await expectDenied(draft(lump.id, [{ work_type: "ceilings", measured_area: 90 }]), /lump sum contract/);
    const sent = await makeContract({ accept: false });
    await expectDenied(draft(sent.id, [{ work_type: "ceilings", measured_area: 90 }]), /isn't accepted/);
    const c = await makeContract();
    await expectDenied(draft(c.id, [{ work_type: "walls", measured_area: 90 }]), /work type not in the contract/);
    await expectDenied(draft(c.id, [{ work_type: "ceilings", measured_area: 90 }, { work_type: "ceilings", measured_area: 9 }]), /invalid measurement/);
    await expectDenied(draft(c.id, [{ work_type: "ceilings", measured_area: -1 }]), /invalid measurement/);
    await draft(c.id, [{ work_type: "ceilings", measured_area: 90 }]);
    await expectDenied(draft(c.id, [{ work_type: "ceilings", measured_area: 95 }]), /already measured/);
  });

  it("permissions: projects.manage writes, viewers read, no project access → nothing", async () => {
    const c = await makeContract();
    await expectDenied(draft(c.id, [{ work_type: "ceilings", measured_area: 90 }], viewer));
    await expectDenied(draft(c.id, [{ work_type: "ceilings", measured_area: 90 }], restricted));
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 90 }]);
    const seen = await as({ userId: viewer }, (q) => q("select id from public.contract_measurements where id = $1", [m.id]));
    expect(seen.rowCount).toBe(1);
    const hidden = await as({ userId: restricted }, (q) => q("select id from public.contract_measurements where id = $1", [m.id]));
    expect(hidden.rowCount).toBe(0);
    await expectDenied(send(m.id, viewer), /not allowed/);
    await expectDenied(send(m.id, restricted), /not allowed/);
  });

  it("users can't send, answer or settle it by hand; a sent sheet is frozen and can't be deleted", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 104 }]);
    await expectDenied(as({ userId: sup }, (q) => q("update public.contract_measurements set status = 'approved' where id = $1", [m.id])), /through their functions/);
    await expectDenied(as({ userId: sup }, (q) => q("update public.contract_measurements set credit_amount = 5 where id = $1", [m.id])), /through their functions/);
    await expectDenied(as({ userId: sup }, (q) => q("insert into public.contract_measurements (organization_id, contract_id, status) values ($1,$2,'approved')", [org, c.id])), /starts as a draft/);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, kind) values ($1,$2,9,'x',0,10,'measurement')", [org, c.id])), /made by the database/);
    await send(m.id);
    await expectDenied(as({ userId: sup }, (q) => q("update public.contract_measurements set lines = '[{\"work_type\":\"ceilings\",\"measured_area\":1}]' where id = $1", [m.id])), /can't change/);
    await expectDenied(as({ userId: owner }, (q) => q("delete from public.contract_measurements where id = $1", [m.id])), /can't be deleted/);
  });
});

describe("the client answers", () => {
  it("approving needs a signature; objecting needs a note; staff revise and send again", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 104 }]);
    expect(await answer(c, m.id, true)).toBe(false); // not sent yet
    await send(m.id);
    await expectDenied(answer(c, m.id, true, null, null), /invalid signature/);
    await expectDenied(answer(c, m.id, false, " ", null), /invalid note/);
    expect(await answer(c, m.id, false, "السقف 102 بس", null)).toBe(true);
    expect((await measurement(m.id)).status).toBe("objected");
    const n = await asAdmin((q) => q<{ kind: string; link: string }>("select kind, link from public.notifications where organization_id = $1 and kind = 'measurement_objected'", [org]));
    expect(n.rows[0].link).toBe(`/projects/${c.number}?m=${m.number}`);
    await as({ userId: sup }, (q) => q("update public.contract_measurements set lines = '[{\"work_type\":\"ceilings\",\"measured_area\":102}]' where id = $1", [m.id]));
    await send(m.id);
    expect(await answer(c, m.id, true)).toBe(true);
    const r = await measurement(m.id);
    expect(r.status).toBe("approved");
    expect(Number(r.diff_total)).toBe(103.5); // 2 × 50 × 0.9 × 1.15
    expect(await answer(c, m.id, true)).toBe(false); // already answered
  });

  it("the final handover waits for the client's answer to a sent sheet", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 101 }]);
    await send(m.id);
    await expectDenied(handOver(c), /measurement pending/);
    await answer(c, m.id, true);
    await handOver(c);
  });
});

describe("settlement in the final payment", () => {
  it("more m² → a «تسوية الأمتار» payment requested with the final handover, invoiced on its own", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 110 }]);
    await send(m.id);
    await answer(c, m.id, true);
    // 10 × 50 × 0.9 × 1.15 = 517.50
    expect((await payments(c.id)).slice(2)).toEqual([{ seq: 3, amount: 517.5, status: "pending", kind: "measurement", due: "handover", adjust: 0, paid: null }]);
    await handOver(c);
    const p = await payments(c.id);
    expect(p.map((x) => x.status)).toEqual(["requested", "requested", "requested"]);
    const inv = await asAdmin((q) => q<{ total: string }>("select i.total from public.invoices i join public.contract_payments p on p.id = i.payment_id where p.contract_id = $1 and p.kind = 'measurement'", [c.id]));
    expect(Number(inv.rows[0].total)).toBe(517.5);
  });

  it("measured after the handover → the settlement is requested at once", async () => {
    const c = await makeContract();
    await handOver(c);
    const m = await draft(c.id, [{ work_type: "partitions", measured_area: 42 }]);
    await send(m.id);
    await answer(c, m.id, true);
    // 2 × 70 × 0.9 × 1.15 = 144.90
    const last = (await payments(c.id)).at(-1)!;
    expect([last.kind, last.amount, last.status]).toEqual(["measurement", 144.9, "requested"]);
  });

  it("(signed before Dec 2026) fewer m² → taken off the final payment while it is pending; a later increase gives it back first", async () => {
    const c = await makeContract();
    const before = await payments(c.id);
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 90 }]);
    await sendAsBefore(m.id);
    await answer(c, m.id, true);
    // −10 × 50 × 0.9 × 1.15 = −517.50
    let p = await payments(c.id);
    expect(p).toHaveLength(2);
    expect(p[1].amount).toBe(before[1].amount - 517.5);
    expect(p[1].adjust).toBe(-517.5);
    expect(p[0].amount).toBe(before[0].amount);
    const m2 = await draft(c.id, [{ work_type: "partitions", measured_area: 50 }]);
    await send(m2.id);
    await answer(c, m2.id, true);
    // +10 × 70 × 0.9 × 1.15 = 724.50 → 517.50 back to the final payment, 207 as a settlement payment
    p = await payments(c.id);
    expect(p[1].amount).toBe(before[1].amount);
    expect(p[1].adjust).toBe(0);
    expect([p[2].kind, p[2].amount]).toEqual(["measurement", 207]);
  });

  it("(signed before Dec 2026) fewer m² on a requested final payment → its unpaid part goes down, with a credit note on its invoice", async () => {
    const c = await makeContract();
    await handOver(c); // final payment requested and invoiced, not paid
    const before = await payments(c.id);
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 98 }]); // −103.50
    await sendAsBefore(m.id);
    await answer(c, m.id, true);
    const p = await payments(c.id);
    expect(p[1].amount).toBe(before[1].amount - 103.5);
    expect([p[1].status, p[1].adjust]).toEqual(["requested", -103.5]);
    expect(Number((await measurement(m.id)).credit_amount)).toBe(0);
    const cn = await asAdmin((q) => q<{ number: string; total: string; inv: string; payment_id: string }>("select n.number, n.total, i.payment_id as inv, n.payment_id from public.credit_notes n join public.invoices i on i.id = n.invoice_id where n.measurement_id = $1", [m.id]));
    expect(cn.rows).toHaveLength(1);
    expect(cn.rows[0].number).toMatch(/^CN-\d{4}-\d{3}$/);
    expect(Number(cn.rows[0].total)).toBe(103.5);
    expect(cn.rows[0].inv).toBe(cn.rows[0].payment_id);
    // the first payment is paid first (payments are recorded in order), then the client pays exactly what is left
    const first = await asAdmin(async (q) => (await q<{ id: string; left: string }>("select id, amount - coalesce(paid_amount, 0) as left from public.contract_payments where contract_id = $1 and seq = 1", [c.id])).rows[0]);
    if (Number(first.left) > 0) await as({ userId: fin }, (q) => q("select public.record_client_payment($1, current_date, $2, 'transfer', null)", [first.id, Number(first.left)]));
    const pay = await asAdmin(async (q) => (await q<{ id: string }>("select id from public.contract_payments where contract_id = $1 and seq = 2", [c.id])).rows[0].id);
    const r = await as({ userId: fin }, (q) => q<{ s: string }>("select public.record_client_payment($1, current_date, $2, 'transfer', null) as s", [pay, before[1].amount - 103.5]));
    expect(r.rows[0].s).toBe("paid");
  });

  it("(signed before Dec 2026) fewer m² once everything is paid → owed to the client (credit note, finance told); finance records the refund", async () => {
    const c = await makeContract();
    await handOver(c);
    for (const p of await asAdmin(async (q) => (await q<{ id: string; amount: string }>("select id, amount from public.contract_payments where contract_id = $1", [c.id])).rows)) {
      await as({ userId: fin }, (q) => q("select public.record_client_payment($1, current_date, $2, 'transfer', null)", [p.id, Number(p.amount)]));
    }
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 98 }]);
    await sendAsBefore(m.id);
    await answer(c, m.id, true);
    expect(Number((await measurement(m.id)).credit_amount)).toBe(103.5);
    const cn = await asAdmin((q) => q<{ total: string; payment_id: string | null }>("select total, payment_id from public.credit_notes where measurement_id = $1", [m.id]));
    expect(cn.rows.map((x) => [Number(x.total), x.payment_id])).toEqual([[103.5, null]]);
    const n = await asAdmin((q) => q("select 1 from public.notifications where kind = 'measurement_credit' and user_id = $1", [fin]));
    expect(n.rowCount).toBe(1);
    await expectDenied(as({ userId: sup }, (q) => q("select public.record_measurement_refund($1, current_date, 'transfer', null)", [m.id])), /not allowed/);
    await as({ userId: fin }, (q) => q("select public.record_measurement_refund($1, current_date, 'transfer', 'TR-1')", [m.id]));
    await expectDenied(as({ userId: fin }, (q) => q("select public.record_measurement_refund($1, current_date, 'transfer', null)", [m.id])), /nothing to refund/);
    // a credit note can't be written by users
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.credit_notes (organization_id, contract_id, invoice_id, kind, issue_date, description, seller, buyer, subtotal, total) select organization_id, contract_id, invoice_id, kind, issue_date, description, seller, buyer, 1, 1 from public.credit_notes limit 1")));
  });

  it("(signed before Dec 2026) a final payment reduced to nothing is settled at the handover — no invoice, no Qoyod job", async () => {
    const c = await makeContract({ percents: [95, 5] });
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 90 }]); // −517.50 > 5 % (403.65)
    await sendAsBefore(m.id);
    await answer(c, m.id, true);
    const p = await payments(c.id);
    expect(p[1].amount).toBe(0);
    // the rest (517.50 − 403.65) comes off the signing payment's unpaid part, with a credit note on its invoice
    expect(p[0].amount).toBe(7555.5);
    expect(Number((await measurement(m.id)).credit_amount)).toBe(0);
    const cn = await asAdmin((q) => q<{ total: string }>("select total from public.credit_notes where measurement_id = $1", [m.id]));
    expect(cn.rows.map((x) => Number(x.total))).toEqual([113.85]);
    await handOver(c);
    const after = await payments(c.id);
    expect([after[1].status, after[1].paid]).toEqual(["paid", 0]);
    const inv = await asAdmin((q) => q("select 1 from public.invoices where payment_id = (select id from public.contract_payments where contract_id = $1 and seq = 2)", [c.id]));
    expect(inv.rowCount).toBe(0);
  });
});

describe("owner, Dec 2026: only m² above the contract are charged; fewer m² are never paid back nor shown", () => {
  const portal = (c: Made) => as("service_role", async (q) => (await q<{ v: { number: string; lines: { work_type: string; agreed_area: number; measured_area: number; diff_area: number; diff_amount: number }[]; diff_total: number }[] }>("select public.portal_measurements($1,$2) as v", [c.number, c.token])).rows[0].v);

  it("a sheet with nothing above the contract is approved internally — never sent, no money moves, the handover isn't held", async () => {
    const c = await makeContract();
    await handOver(c);
    const p0 = await payments(c.id);
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 90 }, { work_type: "partitions", measured_area: 40 }]);
    await send(m.id);
    const r = await asAdmin(async (q) => (await q<{ status: string; diff_total: string; credit_amount: string; client_decided_at: string | null; sent_snapshot: unknown; lines: { diff_area: number }[] }>("select * from public.contract_measurements where id = $1", [m.id])).rows[0]);
    expect([r.status, Number(r.diff_total), Number(r.credit_amount), r.client_decided_at, r.sent_snapshot]).toEqual(["approved", 0, 0, null, null]);
    expect(r.lines[0].diff_area).toBe(-10); // the real difference stays for us
    expect(await payments(c.id)).toEqual(p0);
    const cn = await asAdmin((q) => q("select 1 from public.credit_notes where measurement_id = $1", [m.id]));
    expect(cn.rowCount).toBe(0);
    const msg = await asAdmin((q) => q("select 1 from public.client_messages where contract_id = $1 and kind like 'measurement%'", [c.id]));
    expect(msg.rowCount).toBe(0);
    expect(await portal(c)).toEqual([]);
    expect(await answer(c, m.id, true)).toBe(false);
  });

  it("a mixed sheet charges the line above the contract; the client sees the line below it at the contract's m²", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 110 }, { work_type: "partitions", measured_area: 30 }]);
    await send(m.id);
    const [s] = await portal(c);
    expect(s.lines.map((l) => [l.work_type, Number(l.agreed_area), Number(l.measured_area), Number(l.diff_area), Number(l.diff_amount)]))
      .toEqual([["ceilings", 100, 110, 10, 500], ["partitions", 40, 40, 0, 0]]);
    expect(Number(s.diff_total)).toBe(517.5);
    await answer(c, m.id, true);
    expect((await payments(c.id)).slice(2).map((p) => [p.kind, p.amount])).toEqual([["measurement", 517.5]]);
    expect(Number((await measurement(m.id)).credit_amount)).toBe(0);
  });

  it("a draft saved before the rule is counted by the rule when sent (never by its old figures)", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 110 }, { work_type: "partitions", measured_area: 30 }]);
    // its figures as the old rule saved them: +500 − 700 → −180 net, −207 with VAT
    await asAdmin(async (q) => {
      await q("set local session_replication_role = replica");
      await q("update public.contract_measurements set diff_subtotal = -180, diff_vat = -27, diff_total = -207 where id = $1", [m.id]);
    });
    await send(m.id);
    const r = await measurement(m.id);
    expect([r.status, Number(r.diff_total)]).toEqual(["sent", 517.5]);
    const [s] = await portal(c);
    expect(Number(s.diff_total)).toBe(517.5);
  });

  it("an objected sheet corrected to nothing above the contract is approved internally and leaves the client's page", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 104 }]);
    await send(m.id);
    await answer(c, m.id, false, "السقف 100 بس", null);
    await as({ userId: sup }, (q) => q("update public.contract_measurements set lines = '[{\"work_type\":\"ceilings\",\"measured_area\":100}]' where id = $1", [m.id]));
    await send(m.id);
    expect((await measurement(m.id)).status).toBe("approved");
    expect(await portal(c)).toEqual([]);
  });
});

describe("review fixes", () => {
  it("the client sees the sheet as sent, not the staff's unsent correction", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 104 }]);
    await send(m.id);
    await answer(c, m.id, false, "راجعوا السقف", null);
    await as({ userId: sup }, (q) => q("update public.contract_measurements set lines = '[{\"work_type\":\"ceilings\",\"measured_area\":101}]' where id = $1", [m.id]));
    const seen = async () => (await as("service_role", (q) => q<{ v: { lines: { measured_area: number }[] }[] }>("select public.portal_measurements($1,$2) as v", [c.number, c.token]))).rows[0].v[0];
    expect(Number((await seen()).lines[0].measured_area)).toBe(104);
    await send(m.id);
    expect(Number((await seen()).lines[0].measured_area)).toBe(101);
    await expectDenied(as({ userId: sup }, (q) => q("update public.contract_measurements set sent_snapshot = '{}' where id = $1", [m.id])));
  });

  it("per-m² subcontractor agreements on the project are flagged for review", async () => {
    const c = await makeContract();
    const g = await as({ userId: owner }, async (q) => {
      const sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1, 'مقاول ' || gen_random_uuid(), '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
      return (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب','per_m2',20,100,'weekly',false) returning id", [org, sub, c.id])).rows[0].id;
    });
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 110 }]);
    await send(m.id);
    await answer(c, m.id, true);
    const f = await asAdmin((q) => q<{ r: string }>("select review_measurement_id as r from public.subcontractor_agreements where id = $1", [g]));
    expect(f.rows[0].r).toBe(m.id);
  });

  it("a per-m² agreement for the whole project follows the measured m² (owner, Dec 2026): fewer m² lower his due", async () => {
    const c = await makeContract();
    const { g, sub } = await as({ userId: owner }, async (q) => {
      const sub = (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1, 'مقاول ' || gen_random_uuid(), '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id, number", [org])).rows[0];
      const g = (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب','per_m2',20,140,'weekly',false) returning id", [org, sub.id, c.id])).rows[0].id;
      await q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2) values ($1,$2,current_date - 2,100),($1,$2,current_date,40)", [org, g]);
      await q("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method) values ($1,$2,2800,'transfer')", [org, g]);
      return { g, sub };
    });
    const state = async () => (await asAdmin((q) => q<{ qty: string; done: string; earned: string; r: string | null }>(
      "select a.quantity_m2 as qty, a.review_measurement_id as r, (select coalesce(sum(quantity_m2), 0) from public.subcontractor_work w where w.agreement_id = a.id) as done, (select coalesce(sum(amount), 0) from public.subcontractor_work w where w.agreement_id = a.id) as earned from public.subcontractor_agreements a where a.id = $1", [g]))).rows[0];
    // ceilings 100 → 90 m²: approved internally (nothing above the contract), his area 140 → 130
    const m1 = await draft(c.id, [{ work_type: "ceilings", measured_area: 90 }]);
    await send(m1.id);
    expect((await measurement(m1.id)).status).toBe("approved");
    let s = await state();
    expect([Number(s.qty), Number(s.done), Number(s.earned), s.r]).toEqual([130, 130, 2600, null]);
    // he was paid 2800 for 2600 earned → finance is told, nothing is taken back
    const n = await asAdmin((q) => q<{ p: { overpaid: number; name: string } }>("select params as p from public.notifications where organization_id = $1 and kind = 'agreement_review' and params ? 'overpaid' and user_id = $2", [org, fin]));
    expect(n.rows.length).toBe(1);
    expect(Number(n.rows[0].p.overpaid)).toBe(200);
    expect(n.rows[0].p.name).toContain("مقاول");
    // a later sheet counts on the area already adjusted: partitions 40 → 43 (signed by the client) → 133
    const m2 = await draft(c.id, [{ work_type: "partitions", measured_area: 43 }]);
    await send(m2.id);
    await answer(c, m2.id, true);
    s = await state();
    expect([Number(s.qty), Number(s.done), s.r]).toEqual([133, 130, null]);
    expect(sub.number).toMatch(/^SC-/);
  });

  it("an agreement for part of the project (its area isn't the contract's) is only flagged for review", async () => {
    const c = await makeContract();
    const g = await as({ userId: owner }, async (q) => {
      const sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1, 'مقاول ' || gen_random_uuid(), '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
      return (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'سقف','per_m2',20,100,'weekly',false) returning id", [org, sub, c.id])).rows[0].id;
    });
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 95 }]);
    await send(m.id);
    const f = await asAdmin((q) => q<{ r: string; qty: string }>("select review_measurement_id as r, quantity_m2 as qty from public.subcontractor_agreements where id = $1", [g]));
    expect([f.rows[0].r, Number(f.rows[0].qty)]).toEqual([m.id, 100]);
  });

  it("an automatic progress agreement keeps following progress after the trim", async () => {
    const c = await makeContract();
    const g = await as({ userId: owner }, async (q) => {
      const sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1, 'مقاول ' || gen_random_uuid(), '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
      return (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule) values ($1,$2,$3,'تركيب','per_m2',20,140,'progress') returning id", [org, sub, c.id])).rows[0].id;
    });
    await asAdmin((q) => q("update public.project_stages set progress = 100 where contract_id = $1", [c.id]));
    const done = async () => Number((await asAdmin((q) => q<{ d: string }>("select coalesce(sum(quantity_m2), 0) as d from public.subcontractor_work where agreement_id = $1", [g]))).rows[0].d);
    expect(await done()).toBe(140);
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 92 }]);
    await send(m.id);
    expect(await done()).toBe(132);
    const a = await asAdmin((q) => q<{ auto: boolean }>("select auto_progress as auto from public.subcontractor_agreements where id = $1", [g]));
    expect(a.rows[0].auto).toBe(true);
  });

  it("measurement review fixes: more and fewer m² that cancel out still flag a partial agreement; an advance isn't «paid ahead because of the sheet»; a trimmed line keeps its own price", async () => {
    const c = await makeContract();
    const mk = (qty: number, schedule = "weekly") => as({ userId: owner }, async (q) => {
      const sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1, 'مقاول ' || gen_random_uuid(), '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
      return (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب','per_m2',20,$4,$5,false) returning id", [org, sub, c.id, qty, schedule])).rows[0].id;
    });
    const whole = await mk(140);
    const part = await mk(40);
    await as({ userId: owner }, async (q) => {
      await q("insert into public.subcontractor_work (organization_id, agreement_id, quantity_m2) values ($1,$2,50)", [org, whole]);
      await q("insert into public.subcontractor_payments (organization_id, agreement_id, amount, method) values ($1,$2,2000,'transfer')", [org, whole]);
    });
    // ceilings +5, partitions −5: the whole-project area stays 140, the partial one is flagged
    const m1 = await draft(c.id, [{ work_type: "ceilings", measured_area: 105 }, { work_type: "partitions", measured_area: 35 }]);
    await send(m1.id);
    await answer(c, m1.id, true);
    const row = async (id: string) => (await asAdmin((q) => q<{ qty: string; r: string | null }>("select quantity_m2 as qty, review_measurement_id as r from public.subcontractor_agreements where id = $1", [id]))).rows[0];
    expect(Number((await row(whole)).qty)).toBe(140);
    expect((await row(part)).r).toBe(m1.id);
    // a paid advance (2000 for 50 m² = 1000 earned) isn't blamed on a sheet that trimmed nothing
    const overpaid = await asAdmin((q) => q<{ n: string }>("select count(*) as n from public.notifications where organization_id = $1 and kind = 'agreement_review' and params ? 'overpaid' and params->>'addendum' = $2", [org, m1.number]));
    expect(Number(overpaid.rows[0].n)).toBe(0);

    // a line recorded at 20/m² keeps 20/m² when trimmed, even after the rate was changed
    const c2 = await makeContract();
    const g = await as({ userId: owner }, async (q) => {
      const sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1, 'مقاول ' || gen_random_uuid(), '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
      const g = (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب','per_m2',20,140,'weekly',false) returning id", [org, sub, c2.id])).rows[0].id;
      await q("insert into public.subcontractor_work (organization_id, agreement_id, quantity_m2) values ($1,$2,140)", [org, g]);
      await q("update public.subcontractor_agreements set rate = 25 where id = $1", [g]);
      return g;
    });
    const m2 = await draft(c2.id, [{ work_type: "ceilings", measured_area: 90 }]);
    await send(m2.id);
    const w = await asAdmin((q) => q<{ qty: string; amount: string; note: string | null }>("select quantity_m2 as qty, amount, note from public.subcontractor_work where agreement_id = $1", [g]));
    expect([Number(w.rows[0].qty), Number(w.rows[0].amount)]).toEqual([130, 2600]);
    expect(w.rows[0].note).toContain(m2.number);
    // purchasing is told the area changed by itself
    const told = await asAdmin((q) => q<{ n: string }>("select count(*) as n from public.notifications where organization_id = $1 and kind = 'agreement_review' and params ? 'adjusted' and params->>'addendum' = $2 and user_id = $3", [org, m2.number, owner]));
    expect(Number(told.rows[0].n)).toBe(1);
  });

  it("(signed before Dec 2026) credit notes go to Qoyod; the allocation to an unpaid invoice waits for Approved", async () => {
    // Qoyod switched on for this test only (sending stays Draft)
    await asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled) values ($1, true)", [org]));
    try {
      const c = await makeContract();
      await handOver(c);
      const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 98 }]);
      await sendAsBefore(m.id);
      await answer(c, m.id, true);
      const jobs = await asAdmin((q) => q<{ kind: string }>("select kind from public.qoyod_sync_jobs where organization_id = $1 and kind in ('credit_note','credit_allocation') order by kind", [org]));
      expect(jobs.rows.map((j) => j.kind)).toEqual(["credit_allocation", "credit_note"]);
      const claimed = await as("service_role", (q) => q<{ kind: string }>("select kind from public.qoyod_claim_jobs(50)"));
      expect(claimed.rows.map((j) => j.kind)).toContain("credit_note");
      expect(claimed.rows.map((j) => j.kind)).not.toContain("credit_allocation");
    } finally {
      await asAdmin(async (q) => {
        await q("delete from public.qoyod_sync_jobs where organization_id = $1", [org]);
        await q("delete from public.qoyod_settings where organization_id = $1", [org]);
      });
    }
  });

  it("(signed before Dec 2026) client page: a partly paid invoice reduced by a credit note shows what was really paid", async () => {
    const c = await makeContract();
    const pay1 = await asAdmin(async (q) => (await q<{ id: string }>("select id from public.contract_payments where contract_id = $1 and seq = 1", [c.id])).rows[0].id);
    await as({ userId: fin }, (q) => q("select public.record_client_payment($1, current_date, 1000, 'transfer', null)", [pay1]));
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 0 }, { work_type: "partitions", measured_area: 0 }]); // −8073
    await sendAsBefore(m.id);
    await answer(c, m.id, true);
    const docs = await as("service_role", async (q) => (await q<{ v: { total: number; paid: number }[] }>("select public.portal_invoice_docs($1,$2) as v", [c.number, c.token])).rows[0].v);
    expect(Number(docs[0].paid)).toBe(1000);
  });

  it("(signed before Dec 2026) owed to the client: credit notes sit on paid payment invoices, never on an addendum's, never above an invoice", async () => {
    const c = await makeContract();
    const pay1 = await asAdmin(async (q) => (await q<{ id: string; amount: string }>("select id, amount from public.contract_payments where contract_id = $1 and seq = 1", [c.id])).rows[0]);
    await as({ userId: fin }, (q) => q("select public.record_client_payment($1, current_date, $2, 'transfer', null)", [pay1.id, Number(pay1.amount)]));
    // an addendum accepted afterwards (its invoice is the newest, unpaid)
    await asAdmin(async (q) => {
      const ad = (await q<{ id: string }>("insert into public.addenda (organization_id, contract_id, title, description, amount, total, extra_days, status) values ($1,$2,'إضافي','وصف',500,500,1,'sent') returning id", [org, c.id])).rows[0].id;
      await q("update public.addenda set status = 'accepted', payment_status = 'requested', accepted_at = now() where id = $1", [ad]);
    });
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 0 }, { work_type: "partitions", measured_area: 0 }]); // −8073
    await sendAsBefore(m.id);
    await answer(c, m.id, true);
    const notes = await asAdmin((q) => q<{ total: string; inv_total: string; addendum_id: string | null }>("select n.total, i.total as inv_total, i.addendum_id from public.credit_notes n join public.invoices i on i.id = n.invoice_id where n.measurement_id = $1", [m.id]));
    expect(notes.rows.length).toBeGreaterThan(0);
    for (const n of notes.rows) {
      expect(n.addendum_id).toBeNull();
      expect(Number(n.total)).toBeLessThanOrEqual(Number(n.inv_total));
    }
  });

  it("(signed before Dec 2026) «send from date» also queues credit notes made while Qoyod was off", async () => {
    const c = await makeContract();
    await handOver(c);
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 98 }]);
    await sendAsBefore(m.id);
    await answer(c, m.id, true); // Qoyod off: no job yet
    await asAdmin((q) => q("insert into public.qoyod_settings (organization_id, enabled) values ($1, true)", [org]));
    try {
      await as({ userId: owner }, (q) => q("select public.qoyod_backfill($1, current_date - 1)", [org]));
      const cn = await asAdmin(async (q) => (await q<{ id: string }>("select id from public.credit_notes where measurement_id = $1", [m.id])).rows[0].id);
      const jobs = await asAdmin((q) => q<{ ref: string }>("select ref from public.qoyod_sync_jobs where entity_id = $1 order by ref collate \"C\"", [cn]));
      expect(jobs.rows.map((j) => j.ref)).toEqual([`cn:${cn}`, `cna:${cn}`]);
    } finally {
      await asAdmin(async (q) => {
        await q("delete from public.qoyod_sync_jobs where organization_id = $1", [org]);
        await q("delete from public.qoyod_settings where organization_id = $1", [org]);
      });
    }
  });

  it("a sheet waiting for the client is reminded after 3 days", async () => {
    const c = await makeContract();
    const m = await draft(c.id, [{ work_type: "ceilings", measured_area: 101 }]);
    await send(m.id);
    await asAdmin((q) => q("update public.contract_measurements set sent_at = now() - interval '3 days' where id = $1", [m.id]));
    await asAdmin((q) => q("select public.run_daily_reminders()"));
    const n = await asAdmin((q) => q<{ link: string }>("select link from public.notifications where kind = 'measurement_waiting' and dedupe_key like $1", [`measurement_waiting:${m.id}:%`]));
    expect(n.rows[0]?.link).toBe(`/projects/${c.number}?m=${m.number}`);
  });
});

describe("measurement_basis", () => {
  it("gives the agreed work types to staff who can see the project, nobody else", async () => {
    const c = await makeContract();
    const b = await as({ userId: viewer }, async (q) => (await q<{ b: { method: string; work_types: { workType: string; area: number }[]; discount_percent: number; vat_percent: number } }>("select public.measurement_basis($1) as b", [c.id])).rows[0].b);
    expect(b.method).toBe("unit");
    expect(b.work_types.map((w) => [w.workType, w.area])).toEqual([["ceilings", 100], ["partitions", 40]]);
    expect([Number(b.discount_percent), Number(b.vat_percent)]).toEqual([10, 15]);
    await expectDenied(as({ userId: restricted }, (q) => q("select public.measurement_basis($1)", [c.id])), /not allowed/);
  });
});
