import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Piece 4ز (Abdulaziz's sheet; Saleh: «موافق على التوصيات»): MR-… «نزلة جبس فوق المغسلة» isn't the
 * subcontractor's defect (covered = false). The client is asked to pay it by an additional-works addendum
 * linked to the request (2,000 + VAT); once he accepted it, «أبو فهد» is offered a work order of 1,300.00 he
 * accepts or declines from his page.
 */
let owner: string, finance: string, field: string, outsider: string, org: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");
const svc = <T extends Record<string, unknown>,>(sql: string, params: unknown[] = []) => as("service_role", async (q) => (await q<T>(sql, params)).rows);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007601");
  finance = await createUser("966500007602");
  field = await createUser("966500007603");
  outsider = await createUser("966500007604");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org Z') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance')", [org, finance]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'supervisor','assigned')", [org, outsider]));
  await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
});
afterAll(closePool);

let k = 0;
async function project(opts: { covered?: boolean } = {}) {
  k++;
  const ids = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'خالد العتيبي','966511118888','1099999997') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const contract = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, warranty_months) values ($1,$2,1,$3,'interior',((now() at time zone 'Asia/Riyadh')::date) - 60,10,5000,'sent',6) returning id, number", [org, quote, client])).rows[0];
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract.id]);
    const sub = (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,$2,$3) returning id, number",
      [org, `أبو فهد ${k}`, `96655420${String(k).padStart(3, "0")}`])).rows[0];
    return { contract, sub };
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() - interval '60 days' where id = $1", [ids.contract.id]));
  await asAdmin((q) => q("update public.project_stages set status = 'confirmed', progress = 100, confirmed_at = now() - interval '30 days' where contract_id = $1", [ids.contract.id]));
  const request = (await asAdmin((q) => q<{ id: string; number: string }>("insert into public.maintenance_requests (organization_id, contract_id, body, source, covered) values ($1,$2,'أبي نزلة جبس فوق المغسلة مع إنارة مخفية','client',$3) returning id, number", [org, ids.contract.id, opts.covered ?? false]))).rows[0];
  const link = token();
  await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [ids.sub.id, hash(link)]));
  return { ...ids, request, link };
}
type P = Awaited<ReturnType<typeof project>>;
const addendum = (p: P, extra = 0) =>
  as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.addenda (organization_id, contract_id, title, description, amount, vat_percent, vat, total, extra_days, maintenance_request_id) values ($1,$2,'نزلة جبس مع إنارة مخفية فوق المغسلة','نزلة جبس بعرض 60 سم مع إنارة مخفية',2000,15,300,2300,$4,$3) returning id", [org, p.contract.id, p.request.id, extra])).rows[0].id);
const accept = (id: string) => asAdmin((q) => q("update public.addenda set status = 'accepted', accepted_at = now(), accepted_name = 'خالد' where id = $1", [id]));
const offer = (user: string, p: P, ad: string, amount = 1300, includes = false, sub = p.sub.id) =>
  as({ userId: user }, async (q) => (await q<{ id: string }>("select public.offer_sub_order($1,$2,$3,$4,$5) as id", [ad, sub, "نزلة جبس بعرض 60 سم مع إنارة مخفية فوق المغسلة", amount, includes])).rows[0].id);
const answer = (p: P, order: string, yes: boolean, reason: string | null = null) =>
  svc<{ ok: boolean }>("select public.subcontractor_portal_answer_order($1,$2,$3,$4,$5) as ok", [p.sub.number, p.link, order, yes, reason]);
const order = async (id: string) => (await asAdmin((q) => q<{ status: string; agreement_id: string | null }>("select status, agreement_id from public.subcontractor_orders where id = $1", [id]))).rows[0];

describe("the client's addendum from a maintenance request", () => {
  it("links to a request the warranty doesn't cover, with no extra days, once", async () => {
    const p = await project();
    const ad = await addendum(p);
    await expect(addendum(p)).rejects.toThrow(/addenda_one_per_request|duplicate key/);
    // a cancelled one frees the request
    await as({ userId: owner }, (q) => q("update public.addenda set status = 'cancelled' where id = $1", [ad]));
    await addendum(p);
    const q2 = await project();
    await expect(addendum(q2, 3)).rejects.toThrow(/no extra days/);
    const covered = await project({ covered: true });
    await expect(addendum(covered)).rejects.toThrow(/request covered/);
  });

  it("a request with a live addendum can't become covered by the warranty", async () => {
    const p = await project();
    await addendum(p);
    await expect(asAdmin((q) => q("update public.maintenance_requests set covered = true where id = $1", [p.request.id]))).rejects.toThrow(/request has an addendum/);
  });
});

describe("the work order to the subcontractor", () => {
  it("is refused before the client accepted the addendum (criterion 2)", async () => {
    const p = await project();
    const ad = await addendum(p);
    await expect(offer(owner, p, ad)).rejects.toThrow(/addendum not accepted/);
  });

  it("his page shows his price only; his balance is untouched until he accepts (criteria 4, 14)", async () => {
    const p = await project();
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad);
    const page = (await svc<{ j: Array<Record<string, unknown>> }>("select public.subcontractor_portal_orders($1,$2) as j", [p.sub.number, p.link]))[0].j;
    expect(page).toHaveLength(1);
    expect(page[0]).toMatchObject({ status: "offered", total: 1300, vat: 0, client: "خالد العتيبي" });
    const text = JSON.stringify(page);
    expect(text).not.toMatch(/2000|2300|AD-|MR-|C-20/);
    // nothing on his account yet
    const g = (await asAdmin((q) => q("select 1 from public.subcontractor_agreements where subcontractor_id = $1", [p.sub.id]))).rows;
    expect(g).toHaveLength(0);
    // his cost is the addendum's estimated cost
    const c = (await asAdmin((q) => q<{ other_cost: string }>("select other_cost::text from public.addendum_costs where addendum_id = $1", [ad]))).rows[0];
    expect(c.other_cost).toBe("1300.00");
    // the WhatsApp text carries no number of ours
    const m = (await asAdmin((q) => q<{ params: Record<string, unknown> }>("select params from public.client_messages where dedupe_key = $1", [`sub_order:${id}`]))).rows;
    expect(m).toHaveLength(1);
    expect(m[0].params).toMatchObject({ amount: 1300, project: p.contract.number });
  });

  it("accepting opens a lump, weekly agreement; recording the work makes it due (criterion 5)", async () => {
    const p = await project();
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad);
    expect((await answer(p, id, true))[0].ok).toBe(true);
    const o = await order(id);
    expect(o.status).toBe("accepted");
    const g = (await asAdmin((q) => q<{ basis: string; schedule: string; rate: string; status: string; contract_id: string }>("select basis, schedule, rate::text, status, contract_id from public.subcontractor_agreements where id = $1", [o.agreement_id]))).rows[0];
    expect(g).toMatchObject({ basis: "lump", schedule: "weekly", rate: "1300.00", status: "active", contract_id: p.contract.id });
    // answering twice is refused
    await expect(answer(p, id, false, "غيرت رأيي")).rejects.toThrow(/already answered/);
    // staff are told (purchases.manage with costs.view) — the owner
    const n = (await asAdmin((q) => q<{ link: string }>("select link from public.notifications where kind = 'sub_order_answer' and user_id = $1", [owner]))).rows;
    expect(n.at(-1)?.link).toBe(`/projects/subcontractors/${p.sub.number}`);
    // 100 % recorded: 1,300.00 on his account
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,(now() at time zone 'Asia/Riyadh')::date,100,0)", [org, o.agreement_id]));
    const due = (await asAdmin((q) => q<{ due: string }>("select due::text from private.sub_pay_due($1, 4, ((now() at time zone 'Asia/Riyadh')::date) + 14)", [p.sub.id]))).rows[0];
    expect(due.due).toBe("1300.00");
  });

  it("a VAT-registered subcontractor sees his price with VAT; the project's cost stays before it (criterion 7)", async () => {
    const p = await project();
    // Last Coat is VAT-registered: his VAT is recovered, so it is no cost of ours (Munira: when it isn't, it is)
    await asAdmin((q) => q("update public.organizations set vat_number = '310000000000003' where id = $1", [org]));
    await asAdmin((q) => q("update public.subcontractors set vat_number = '310123456700003', vat_since = '2026-01-01' where id = $1", [p.sub.id]));
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad, 1300, false);
    const page = (await svc<{ j: Array<Record<string, unknown>> }>("select public.subcontractor_portal_orders($1,$2) as j", [p.sub.number, p.link]))[0].j;
    expect(page[0]).toMatchObject({ total: 1495, vat: 195, net: 1300 });
    const c = (await asAdmin((q) => q<{ other_cost: string }>("select other_cost::text from public.addendum_costs where addendum_id = $1", [ad]))).rows[0];
    expect(c.other_cost).toBe("1300.00");
    await answer(p, id, true);
    const g = (await asAdmin((q) => q<{ price_includes_vat: boolean; rate: string }>("select g.price_includes_vat, g.rate::text from public.subcontractor_agreements g join public.subcontractor_orders o on o.agreement_id = g.id where o.id = $1", [id]))).rows[0];
    expect(g).toMatchObject({ price_includes_vat: false, rate: "1300.00" });
  });

  it("declining needs a reason; another subcontractor may be offered it (criterion 8)", async () => {
    const p = await project();
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad);
    await expect(answer(p, id, false, "لا")).rejects.toThrow(/a reason is required/);
    await answer(p, id, false, "مشغول بمشروع ثاني");
    expect((await order(id)).status).toBe("declined");
    const other = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'شركة البناء المتقن','966554299999') returning id, number", [org])).rows[0]);
    const link2 = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [other.id, hash(link2)]));
    await offer(owner, p, ad, 1400, false, other.id);
    const c = (await asAdmin((q) => q<{ other_cost: string }>("select other_cost::text from public.addendum_costs where addendum_id = $1", [ad]))).rows[0];
    expect(c.other_cost).toBe("1400.00");
    // one live order at a time
    await expect(offer(owner, p, ad, 1300)).rejects.toThrow(/order already live/);
  });

  it("withdrawing an offer leaves it on his page as withdrawn (Sara) and drops the waiting message", async () => {
    const p = await project();
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad);
    await expect(as({ userId: owner }, (q) => q("select public.withdraw_sub_order($1,'')", [id]))).rejects.toThrow(/a reason is required/);
    await as({ userId: owner }, (q) => q("select public.withdraw_sub_order($1,'اتفقنا مع فريقنا')", [id]));
    const page = (await svc<{ j: { status: string }[] }>("select public.subcontractor_portal_orders($1,$2) as j", [p.sub.number, p.link]))[0].j;
    expect(page.map((o) => o.status)).toEqual(["withdrawn"]);
    await expect(answer(p, id, true)).rejects.toThrow(/order not found/);
    const m = (await asAdmin((q) => q("select 1 from public.client_messages where dedupe_key = $1 and status = 'queued'", [`sub_order:${id}`]))).rows;
    expect(m).toHaveLength(0);
  });

  it("permissions: the accountant (no quotes.manage), the field supervisor and a member outside the project can't offer or read it (criterion 13)", async () => {
    const p = await project();
    const ad = await addendum(p);
    await accept(ad);
    await expectDenied(offer(finance, p, ad));
    await expectDenied(offer(field, p, ad));
    await expectDenied(offer(outsider, p, ad));
    const id = await offer(owner, p, ad);
    const seen = await as({ userId: field }, async (q) => (await q("select id from public.subcontractor_orders where id = $1", [id])).rows);
    expect(seen).toHaveLength(0);
    const list = await as({ userId: field }, async (q) => (await q("select * from public.sub_order_list($1)", [org])).rows);
    expect(list).toHaveLength(0);
    // after he accepts, the field supervisor sees the work and its progress, never an amount
    await answer(p, id, true);
    const f = await as({ userId: field }, async (q) => (await q<Record<string, unknown>>("select * from public.project_subcontractors_field($1)", [p.contract.id])).rows);
    expect(JSON.stringify(f)).toContain("نزلة جبس");
    expect(JSON.stringify(f)).not.toMatch(/1300/);
  });

  it("an addendum cancelled before he answered takes the offer back", async () => {
    const p = await project();
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad);
    await asAdmin((q) => q("update public.addenda set status = 'cancelled' where id = $1", [ad]));
    expect((await order(id)).status).toBe("withdrawn");
  });
});

describe("Munira's review of 4ز, round 1", () => {
  it("a linked draft can't get extra days by changing the days alone", async () => {
    const p = await project();
    const ad = await addendum(p);
    await expect(as({ userId: owner }, (q) => q("update public.addenda set extra_days = 5 where id = $1", [ad]))).rejects.toThrow(/no extra days/);
  });

  it("a member with every permission but outside the project can't offer, withdraw nor read the orders", async () => {
    const p = await project();
    await asAdmin((q) => q(`update public.memberships set permission_overrides = '{"grant":["quotes.manage","costs.view","purchases.view","purchases.manage"]}' where organization_id = $1 and user_id = $2`, [org, outsider]));
    const ad = await addendum(p);
    await accept(ad);
    await expectDenied(offer(outsider, p, ad));
    const id = await offer(owner, p, ad);
    await expectDenied(as({ userId: outsider }, (q) => q("select public.withdraw_sub_order($1,'سبب كافي')", [id])));
    expect(await as({ userId: outsider }, async (q) => (await q("select * from public.sub_order_list($1)", [org])).rows)).toHaveLength(0);
    expect(await as({ userId: outsider }, async (q) => (await q("select * from public.subcontractor_orders")).rows)).toHaveLength(0);
  });

  it("company registered, his price with VAT 1,495: his work 1,495, the estimate and the project's cost 1,300", async () => {
    const p = await project();
    await asAdmin((q) => q("update public.organizations set vat_number = '310000000000003' where id = $1", [org]));
    await asAdmin((q) => q("update public.subcontractors set vat_number = '310123456700003', vat_since = '2026-01-01' where id = $1", [p.sub.id]));
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad, 1495, true);
    expect((await asAdmin((q) => q<{ c: string }>("select other_cost::text as c from public.addendum_costs where addendum_id = $1", [ad]))).rows[0].c).toBe("1300.00");
    await answer(p, id, true);
    const o = await order(id);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,(now() at time zone 'Asia/Riyadh')::date,100,0)", [org, o.agreement_id]));
    expect((await asAdmin((q) => q<{ a: string }>("select amount::text as a from public.subcontractor_work where agreement_id = $1", [o.agreement_id]))).rows[0].a).toBe("1495.00");
    expect((await asAdmin((q) => q<{ s: string }>("select subcontractors::text as s from private.project_actuals($1)", [p.contract.id]))).rows[0].s).toBe("1300.00");
  });

  it("company NOT registered, he is (1,300 before VAT): the estimate is what it really costs, 1,495", async () => {
    const p = await project();
    await asAdmin((q) => q("update public.organizations set vat_number = null where id = $1", [org]));
    await asAdmin((q) => q("update public.subcontractors set vat_number = '310123456700003', vat_since = '2026-01-01' where id = $1", [p.sub.id]));
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad, 1300, false);
    const est = (await asAdmin((q) => q<{ c: string }>("select other_cost::text as c from public.addendum_costs where addendum_id = $1", [ad]))).rows[0].c;
    expect(est).toBe("1495.00");
    await answer(p, id, true);
    const o = await order(id);
    await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, work_date, percent, amount) values ($1,$2,(now() at time zone 'Asia/Riyadh')::date,100,0)", [org, o.agreement_id]));
    expect((await asAdmin((q) => q<{ s: string }>("select subcontractors::text as s from private.project_actuals($1)", [p.contract.id]))).rows[0].s).toBe(est);
    const listed = (await as({ userId: owner }, async (q) => (await q<{ cost: string }>("select cost::text from public.sub_order_list($1) where id = $2", [org, id])).rows))[0];
    expect(listed.cost).toBe("1495.00");
  });
});

describe("Sara's review of 4ز, round 1", () => {
  it("an order withdrawn after his WhatsApp stays on his page as withdrawn, with no answer asked", async () => {
    const p = await project();
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad);
    await as({ userId: owner }, (q) => q("select public.withdraw_sub_order($1,'تغيّر الموعد عند العميل')", [id]));
    const page = (await svc<{ j: Array<Record<string, unknown>> }>("select public.subcontractor_portal_orders($1,$2) as j", [p.sub.number, p.link]))[0].j;
    const mine = page.find((o) => o.id === id)!;
    expect(mine.status).toBe("withdrawn");
    expect(mine.answered_on).not.toBeNull();
    await expect(answer(p, id, true)).rejects.toThrow();
  });
});

describe("Munira's review of 4ز, round 2", () => {
  it("a closed request can't be priced as additional works", async () => {
    const p = await project();
    await asAdmin((q) => q("update public.maintenance_requests set status = 'closed', closed_at = now() where id = $1", [p.request.id]));
    await expect(addendum(p)).rejects.toThrow(/request closed/);
  });
});

describe("Abdulaziz's match of 4ز", () => {
  it("the agreement made when he accepts says he supplies the materials (his price is the whole cost)", async () => {
    const p = await project();
    const ad = await addendum(p);
    await accept(ad);
    const id = await offer(owner, p, ad);
    await answer(p, id, true);
    const o = await order(id);
    expect((await asAdmin((q) => q<{ s: string }>("select supplies as s from public.subcontractor_agreements where id = $1", [o.agreement_id]))).rows[0].s).toBe("sub");
  });
});
