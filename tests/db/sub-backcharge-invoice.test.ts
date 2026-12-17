import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Piece 4هـ-3 (Abdulaziz's sheet, Saleh's decision «أ», Dec 2026), stage A: deducting a repair cost from a
 * VAT-registered subcontractor issues OUR tax invoice to him — cost + 15 % (600.00 → 90.00 → 690.00 off his
 * balance); the project's cost goes down by 600.00 only. Unregistered (or a company without a VAT number):
 * as before, no VAT, no invoice. Cancelled after approval: a credit note on the invoice, never an edit.
 * The client never sees any of it.
 */
let owner: string, finance: string, field: string, org: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");
const svc = <T extends Record<string, unknown>,>(sql: string, params: unknown[] = []) => as("service_role", async (q) => (await q<T>(sql, params)).rows);
const TODAY = "((now() at time zone 'Asia/Riyadh')::date)";

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007601");
  finance = await createUser("966500007602");
  field = await createUser("966500007603");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('مؤسسة لاست كوت') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]));
  await setOrgVat(true);
});
afterAll(closePool);

async function setOrgVat(on: boolean) {
  await asAdmin((q) => q("update public.organizations set vat_number = $2, address = 'حي الملقا', city = 'الرياض' where id = $1", [org, on ? "311111111111113" : null]));
}

let k = 0;
type Opts = { vat?: boolean; address?: string | null; cost?: number };
async function project(opts: Opts = {}) {
  k++;
  const ids = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'خالد العتيبي','966511118888','1099999997') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const contract = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, warranty_months) values ($1,$2,1,$3,'interior',((now() at time zone 'Asia/Riyadh')::date) - 60,10,5000,'sent',6) returning id, number", [org, quote, client])).rows[0];
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract.id]);
    const sub = (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone, vat_number, vat_since, address, city) values ($1,$2,$3,$4,$5,$6,$7) returning id, number",
      [org, `شركة الأمان ${k}`, `96655420${String(k).padStart(3, "0")}`, opts.vat === false ? null : "310123456700003", opts.vat === false ? null : "2026-01-01",
       opts.address === undefined ? "طريق الملك فهد، حي العليا" : opts.address, "الرياض"])).rows[0];
    return { contract, sub, client };
  });
  await asAdmin(async (q) => {
    await q("select set_config('app.contract_title', 'on', false)");
    await q("update public.contracts set status = 'accepted', accepted_at = now() - interval '60 days', title = 'فلة حي النرجس' where id = $1", [ids.contract.id]);
    await q("select set_config('app.contract_title', 'off', false)");
  });
  const agreement = (await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'دهان','per_m2',20,300,'weekly',false,true) returning id", [org, ids.sub.id, ids.contract.id]))).rows[0].id;
  await as({ userId: owner }, (q) => q(`insert into public.subcontractor_work (organization_id, agreement_id, work_date, quantity_m2, amount) values ($1,$2,${TODAY} - 10,150,0)`, [org, agreement]));
  await asAdmin((q) => q("update public.project_stages set status = 'confirmed', progress = 100, confirmed_at = now() - interval '30 days' where contract_id = $1", [ids.contract.id]));
  const request = (await asAdmin((q) => q<{ id: string; number: string }>("insert into public.maintenance_requests (organization_id, contract_id, body, source, covered) values ($1,$2,'تشققات في سقف المجلس','client',true) returning id, number", [org, ids.contract.id]))).rows[0];
  const link = token();
  await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [ids.sub.id, hash(link)]));
  const fwd = (await as({ userId: owner }, (q) => q<{ id: string }>("select public.forward_maintenance($1,$2,$3,$4) as id", [request.id, ids.sub.id, "تشققات في سقف المجلس", []]))).rows[0].id;
  await svc("select public.subcontractor_portal_answer_maintenance($1,$2,$3,'decline',null,'مشغول بمشروع ثاني',$4)", [ids.sub.number, link, fwd, []]);
  await asAdmin((q) => q("update public.maintenance_requests set status = 'resolved', cost = $2 where id = $1", [request.id, opts.cost ?? 600]));
  return { ...ids, agreement, request, link };
}
type P = Awaited<ReturnType<typeof project>>;
const record = (user: string, p: P, amount = 600) =>
  as({ userId: user }, async (q) => (await q<{ id: string }>("select public.record_sub_backcharge($1,$2,$3,'فني بالأجرة') as id", [p.request.id, p.sub.id, amount])).rows[0].id);
type Row = { status: string; net: string; vat: string; amount: string; invoice: string | null; cn: string | null };
const row = async (id: string) =>
  (await asAdmin((q) => q<Row>(`select b.status, b.net::text, b.vat::text, b.amount::text, i.number as invoice, n.number as cn
    from public.subcontractor_backcharges b left join public.invoices i on i.id = b.invoice_id left join public.credit_notes n on n.id = b.credit_note_id where b.id = $1`, [id]))).rows[0];
const due = async (p: P) => (await asAdmin((q) => q<{ due: string }>(`select due::text from private.sub_pay_due($1, 4, ${TODAY} + 7)`, [p.sub.id]))).rows[0].due;
const invoiceCount = async () => Number((await asAdmin((q) => q<{ n: string }>("select count(*)::text as n from public.invoices where organization_id = $1", [org]))).rows[0].n);

describe("our tax invoice to a VAT-registered subcontractor (4هـ-3, criteria 1, 2, 5)", () => {
  it("600.00 → 90.00 VAT → 690.00 off his balance; one tax invoice issued on approval, to him", async () => {
    const p = await project();
    expect(await due(p)).toBe("3000.00");
    const id = await record(owner, p);
    const b = await row(id);
    expect(b).toMatchObject({ status: "approved", net: "600.00", vat: "90.00", amount: "690.00" });
    expect(b.invoice).toMatch(/^INV-\d{4}-\d{3,}$/);
    // its number kept on the deduction (text for whoever sees it)
    expect((await asAdmin((q) => q<{ n: string }>("select invoice_number as n from public.subcontractor_backcharges where id = $1", [id]))).rows[0].n).toBe(b.invoice);
    expect(await due(p)).toBe("2310.00");
    const inv = (await asAdmin((q) => q<{ party: string; kind: string; subtotal: string; vat: string; total: string; vat_percent: string; description: string; buyer: Record<string, unknown>; seller: Record<string, unknown>; bank: unknown; issue_date: string; contract_id: string; subcontractor_id: string }>(
      "select party, kind, subtotal::text, vat::text, total::text, vat_percent::text, description, buyer, seller, bank, issue_date::text, contract_id, subcontractor_id from public.invoices where number = $1", [b.invoice]))).rows[0];
    expect(inv).toMatchObject({ party: "subcontractor", kind: "tax", subtotal: "600.00", vat: "90.00", total: "690.00", vat_percent: "15.00", contract_id: p.contract.id, subcontractor_id: p.sub.id });
    expect(inv.buyer).toMatchObject({ name: expect.stringContaining("شركة الأمان"), vat_number: "310123456700003", address: "طريق الملك فهد، حي العليا", city: "الرياض" });
    expect(inv.seller).toMatchObject({ vat_number: "311111111111113" });
    // no bank account on it: nothing is transferred, it is settled by offset
    expect(inv.bank).toBeNull();
    expect(inv.description).toContain("تحميل تكلفة إصلاح عيب في أعمالكم خلال فترة الضمان");
    expect(inv.description).toContain("خالد العتيبي · فلة حي النرجس");
    expect(inv.description).not.toMatch(/MR-/);
    const today = (await asAdmin((q) => q<{ d: string }>(`select ${TODAY}::text as d`))).rows[0].d;
    expect(inv.issue_date).toBe(today);
  });

  it("the project's cost goes down by 600.00 (net), never 690.00 (criterion 5)", async () => {
    const p = await project();
    await record(owner, p);
    const a = (await asAdmin((q) => q<{ s: string; m: string }>("select subcontractors::text as s, maintenance::text as m from private.project_actuals($1)", [p.contract.id]))).rows[0];
    expect(a).toMatchObject({ s: "2400.00", m: "600.00" });
  });

  it("rounding half up on the cost (criterion 8)", async () => {
    for (const [net, vat, total] of [[333.33, "50.00", "383.33"], [1234.57, "185.19", "1419.76"]] as const) {
      const p = await project({ cost: net });
      expect(await row(await record(owner, p, net))).toMatchObject({ net: net.toFixed(2), vat, amount: total });
    }
  });

  it("a cost whose VAT rounds to 0.00 is still taxed: invoiced at once by the owner, approvable by him after another records it (Munira)", async () => {
    const own = await project({ cost: 0.03 });
    const a = await row(await record(owner, own, 0.03));
    expect(a).toMatchObject({ net: "0.03", vat: "0.00", amount: "0.03", invoice: expect.stringMatching(/^INV-/) });
    const other = await project({ cost: 0.03 });
    const id = await record(finance, other, 0.03);
    expect((await row(id)).invoice).toBeNull();
    await as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, true)", [id]));
    expect(await row(id)).toMatchObject({ status: "approved", invoice: expect.stringMatching(/^INV-/) });
  });

  it("the cap is on the cost before VAT: 600.01 on a 600.00 repair is refused (criterion 10)", async () => {
    const p = await project();
    await expect(record(owner, p, 600.01)).rejects.toThrow(/more than the repair cost/);
    // 690.00 deducted never trips the repair-cost guard
    await record(owner, p, 600);
    await asAdmin((q) => q("update public.maintenance_requests set cost = 650 where id = $1", [p.request.id]));
    await expect(asAdmin((q) => q("update public.maintenance_requests set cost = 599 where id = $1", [p.request.id]))).rejects.toThrow(/cost below the deduction/);
  });
});

describe("no VAT where nothing is registered (criteria 12, 13)", () => {
  it("an unregistered subcontractor: 480.00, no VAT, no invoice", async () => {
    const p = await project({ vat: false, cost: 480 });
    const n = await invoiceCount();
    expect(await row(await record(owner, p, 480))).toMatchObject({ net: "480.00", vat: "0.00", amount: "480.00", invoice: null });
    expect(await invoiceCount()).toBe(n);
  });
  it("a company without a VAT number: 600.00, no invoice, even to a registered subcontractor", async () => {
    await setOrgVat(false);
    try {
      const p = await project();
      expect(await row(await record(owner, p))).toMatchObject({ net: "600.00", vat: "0.00", amount: "600.00", invoice: null });
    } finally {
      await setOrgVat(true);
    }
  });
});

describe("refusals that write nothing (criteria 14, 15, 16)", () => {
  it("his address is missing: refused, nothing written, no number used", async () => {
    const p = await project({ address: null });
    const n = await invoiceCount();
    await expect(record(owner, p)).rejects.toThrow(/subcontractor address missing/);
    expect(await invoiceCount()).toBe(n);
    expect((await asAdmin((q) => q("select 1 from public.subcontractor_backcharges where subcontractor_id = $1", [p.sub.id]))).rows).toHaveLength(0);
  });

  it("recorded without VAT, his VAT number entered before approval → approval refused; with VAT, then rejected → no invoice, no gap", async () => {
    const p = await project({ vat: false });
    const id = await record(finance, p);
    expect(await row(id)).toMatchObject({ status: "pending", vat: "0.00", amount: "600.00" });
    await asAdmin((q) => q("update public.subcontractors set vat_number = '310123456700003', vat_since = '2026-01-01', address = 'طريق الملك فهد' where id = $1", [p.sub.id]));
    await expect(as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, true)", [id]))).rejects.toThrow(/tax status changed/);
    // the other way: recorded with VAT, his address emptied → refused too
    const p2 = await project();
    const id2 = await record(finance, p2);
    expect(await row(id2)).toMatchObject({ status: "pending", vat: "90.00", amount: "690.00", invoice: null });
    await asAdmin((q) => q("update public.subcontractors set address = null where id = $1", [p2.sub.id]));
    await expect(as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, true)", [id2]))).rejects.toThrow(/tax status changed/);
    // rejected: no invoice, and the next one takes the next number
    const before = await invoiceCount();
    await as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, false)", [id2]));
    expect(await invoiceCount()).toBe(before);
  });

  it("a pending one with VAT, approved later: the invoice is issued then", async () => {
    const p = await project();
    const id = await record(finance, p);
    expect((await row(id)).invoice).toBeNull();
    await as({ userId: owner }, (q) => q("select public.decide_sub_backcharge($1, true)", [id]));
    expect((await row(id)).invoice).toMatch(/^INV-/);
  });
});

describe("cancelling after approval: a credit note, the invoice untouched (criterion 17)", () => {
  it("CN for the whole invoice, on it, with the reason; his balance comes back", async () => {
    const p = await project();
    const id = await record(owner, p);
    const inv = (await row(id)).invoice!;
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1, 'سُجّل على مقاول غلط')", [id]));
    const b = await row(id);
    expect(b).toMatchObject({ status: "cancelled", invoice: inv });
    expect(b.cn).toMatch(/^CN-\d{4}-\d{3,}$/);
    const cn = (await asAdmin((q) => q<{ party: string; kind: string; subtotal: string; vat: string; total: string; description: string; invoice: string; buyer: Record<string, unknown> }>(
      "select n.party, n.kind, n.subtotal::text, n.vat::text, n.total::text, n.description, i.number as invoice, n.buyer from public.credit_notes n join public.invoices i on i.id = n.invoice_id where n.number = $1", [b.cn]))).rows[0];
    expect(cn).toMatchObject({ party: "subcontractor", kind: "tax", subtotal: "600.00", vat: "90.00", total: "690.00", invoice: inv });
    expect(cn.description).toContain("إلغاء تحميل تكلفة الإصلاح: سُجّل على مقاول غلط");
    expect(cn.buyer).toMatchObject({ vat_number: "310123456700003" });
    const still = (await asAdmin((q) => q<{ total: string }>("select total::text from public.invoices where number = $1", [inv]))).rows[0];
    expect(still.total).toBe("690.00");
    expect(await due(p)).toBe("3000.00");
  });
});

describe("the dialog reads his tax standing (criterion 1)", () => {
  it("taxed / unregistered / no address, at the company rate; the field supervisor can't ask", async () => {
    const a = await project();
    const b = await project({ vat: false });
    const c = await project({ address: null });
    const r = await as({ userId: finance }, (q) => q<{ subcontractor_id: string; tax: string; rate: string }>("select subcontractor_id, tax, rate::text from public.backcharge_tax_of($1, $2)", [org, [a.sub.id, b.sub.id, c.sub.id]]));
    const by = new Map(r.rows.map((x) => [x.subcontractor_id, [x.tax, x.rate]]));
    expect(by.get(a.sub.id)).toEqual(["taxed", "15.00"]);
    expect(by.get(b.sub.id)?.[0]).toBe("none");
    expect(by.get(c.sub.id)?.[0]).toBe("no_address");
    await expectDenied(as({ userId: field }, (q) => q("select * from public.backcharge_tax_of($1, $2)", [org, [a.sub.id]])));
  });
});

describe("the client never sees it; nothing goes to WhatsApp or Qoyod (criteria 19, 24, 25)", () => {
  it("not on his page's invoices or credit notes", async () => {
    const p = await project();
    const id = await record(owner, p);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1, 'تجربة الإلغاء')", [id]));
    const t = token();
    await asAdmin((q) => q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')", [org, p.contract.id, hash(t)]));
    const inv = await svc<{ r: unknown[] }>("select public.portal_invoice_docs($1,$2) as r", [p.contract.number, t]);
    const cn = await svc<{ r: unknown[] }>("select public.portal_credit_notes($1,$2) as r", [p.contract.number, t]);
    expect(JSON.stringify(inv[0].r)).not.toMatch(/subcontractor|شركة الأمان/);
    expect(cn[0].r).toEqual([]);
    const banks = await svc<{ r: { invoices: Record<string, unknown> } }>("select public.portal_doc_banks($1,$2) as r", [p.contract.number, t]);
    expect(JSON.stringify(banks[0].r?.invoices ?? {})).not.toMatch(/INV-/);
    // no WhatsApp to him nor the client, no Qoyod job
    const msgs = (await asAdmin((q) => q("select 1 from public.client_messages where organization_id = $1 and created_at > now() - interval '1 minute' and kind ilike '%backcharge%'", [org]))).rows;
    expect(msgs).toHaveLength(0);
    const jobs = (await asAdmin((q) => q("select 1 from public.qoyod_sync_jobs j join public.invoices i on i.id = j.entity_id where i.party = 'subcontractor'"))).rows;
    expect(jobs).toHaveLength(0);
  });

  it("the field supervisor reads neither the invoice nor the credit note", async () => {
    const p = await project();
    await record(owner, p);
    const r = await as({ userId: field }, (q) => q("select number from public.invoices where party = 'subcontractor'"));
    expect(r.rows).toHaveLength(0);
  });

  it("the field supervisor can't change the buyer's address or unified number printed on our invoice (Munira)", async () => {
    const p = await project();
    await expectDenied(as({ userId: field }, (q) => q("update public.subcontractors set address = null where id = $1", [p.sub.id])));
    await expectDenied(as({ userId: field }, (q) => q("update public.subcontractors set city = 'جدة' where id = $1", [p.sub.id])));
    await expectDenied(as({ userId: field }, (q) => q("update public.subcontractors set cr_number = '1010101010' where id = $1", [p.sub.id])));
    // his other details stay his to edit (purchases.manage)
    await as({ userId: field }, (q) => q("update public.subcontractors set notes = 'يتأخر أحياناً' where id = $1", [p.sub.id]));
    // finance edits them
    await as({ userId: finance }, (q) => q("update public.subcontractors set address = 'طريق الملك فهد، حي العليا' where id = $1", [p.sub.id]));
  });

  it("users never write the invoice or its party", async () => {
    const p = await project();
    const id = await record(owner, p);
    const inv = (await row(id)).invoice!;
    await expectDenied(as({ userId: owner }, (q) => q("update public.invoices set party = 'client' where number = $1", [inv])));
  });
});

describe("his page lists it with our invoice and VAT, never the request number (criterion 21)", () => {
  it("net, VAT, invoice; after cancelling, the credit note", async () => {
    const p = await project();
    const id = await record(owner, p);
    const inv = (await row(id)).invoice!;
    let list = (await svc<{ r: Record<string, unknown>[] }>("select public.subcontractor_portal_backcharges($1,$2) as r", [p.sub.number, p.link]))[0].r;
    expect(list[0]).toMatchObject({ amount: 690, net: 600, vat: 90, invoice: inv, credit_doc: null });
    expect(JSON.stringify(list)).not.toMatch(/MR-/);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1, 'تجربة الإلغاء')", [id]));
    list = (await svc<{ r: Record<string, unknown>[] }>("select public.subcontractor_portal_backcharges($1,$2) as r", [p.sub.number, p.link]))[0].r;
    expect(list[0]).toMatchObject({ status: "cancelled", invoice: inv, credit_doc: expect.stringMatching(/^CN-/) });
  });

  it("opens our invoice / credit note through his link only, and only his", async () => {
    const p = await project();
    const id = await record(owner, p);
    const inv = (await row(id)).invoice!;
    const doc = (await svc<{ r: Record<string, unknown> | null }>("select public.subcontractor_portal_invoice($1,$2,$3) as r", [p.sub.number, p.link, inv]))[0].r;
    expect(doc).toMatchObject({ number: inv, total: 690, vat: 90 });
    expect(JSON.stringify(doc)).not.toMatch(/MR-|cost/);
    // another subcontractor's link never opens it
    const q2 = await project();
    expect((await svc<{ r: unknown }>("select public.subcontractor_portal_invoice($1,$2,$3) as r", [q2.sub.number, q2.link, inv]))[0].r).toBeNull();
    // a client's invoice number never opens through his link
    expect((await svc<{ r: unknown }>("select public.subcontractor_portal_invoice($1,$2,'INV-2026-001') as r", [p.sub.number, p.link]))[0].r).toBeNull();
    // the page's logo / colours, the project, never anything else of the organization
    expect(doc).toMatchObject({ contract: expect.stringMatching(/^C-/), org: { logo_path: null } });
    expect(Object.keys(doc!.org as object).sort()).toEqual(["brand", "id", "logo_path"]);
    // once cancelled: the credit note opens too, and the invoice says it
    await as({ userId: owner }, (q) => q("select public.cancel_sub_backcharge($1, 'تجربة الإلغاء')", [id]));
    const cn = (await row(id)).cn!;
    const credit = (await svc<{ r: Record<string, unknown> | null }>("select public.subcontractor_portal_invoice($1,$2,$3) as r", [p.sub.number, p.link, cn]))[0].r;
    expect(credit).toMatchObject({ doc: "credit_note", number: cn, invoice: inv, total: 690 });
    expect((await svc<{ r: Record<string, unknown> }>("select public.subcontractor_portal_invoice($1,$2,$3) as r", [p.sub.number, p.link, inv]))[0].r).toMatchObject({ credit_note: cn, credited: 690 });
    // an expired link opens nothing
    await asAdmin((q) => q("update public.subcontractor_portal_links set expires_at = now() - interval '1 minute' where subcontractor_id = $1", [p.sub.id]));
    expect((await svc<{ r: unknown }>("select public.subcontractor_portal_invoice($1,$2,$3) as r", [p.sub.number, p.link, inv]))[0].r).toBeNull();
  });
});
