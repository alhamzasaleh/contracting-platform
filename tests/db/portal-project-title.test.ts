import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, resetDatabase } from "./db";

/**
 * The project's name on the subcontractor's and the success partner's own pages (owner, Dec 2026: «عشان يفرقون»):
 * one client with two projects must read as two lines.
 */
let owner: string, org: string, client: string, marketer: string, mkNo: string, mkToken: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = () => randomBytes(12).toString("base64url");

async function project(title: string | null) {
  return as({ userId: owner }, async (q) => {
    const s = (await q<{ id: string }>("insert into public.surveys (organization_id, client_id, title) values ($1,$2,$3) returning id", [org, client, title])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service, survey_id) values ($1,$2,'gypsum',$3) returning id", [org, client, s])).rows[0].id;
    // saved as the server does, with the partner on it (his page lists the quotes of his)
    await q("set local role service_role");
    const payload = {
      version: { selection: {}, quantities: {}, client_view: { workTypes: [] }, subtotal: 5000, discount: 0, vat_percent: 0, vat: 0, total: 5000, problems: 0 },
      costs: { cost: 1000, cost_with_contingency: 1050, margin_percent: 30, lines: [], purchase_list: [], marketer_id: marketer, commission_percent: 5 },
    };
    await q("select * from public.save_quote_version($1,$2,$3::jsonb)", [owner, quote, JSON.stringify(payload)]);
    await q("set local role authenticated");
    await q("select public.issue_quote($1, null)", [quote]);
    const c = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, c]);
    return c;
  });
}

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009401");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org T') as id")).rows[0].id);
  const m = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.marketers (organization_id, name, phone, commission_percent, iban) values ($1,'سعد','966500000778',5,'SA0380000000608010167519') returning id, number", [org])).rows[0]);
  marketer = m.id;
  mkNo = m.number;
  mkToken = tok();
  await as({ userId: owner }, (q) => q("select public.issue_marketer_link($1,$2)", [marketer, hash(mkToken)]));
  client = await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number, marketer_id) values ($1,'عبدالله السهلي','966549773344','1000000008',$2) returning id", [org, marketer])).then((r) => r.rows[0].id);
});
afterAll(closePool);

describe("the subcontractor's page names each project", () => {
  it("his agreements and his voucher carry the project's name", async () => {
    const a = await project("فلة الدكتور خالد");
    const b = await project("مجلس السهلي");
    await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = any($1)", [[a, b]]));
    const s = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مقاول الجبس','966500009192') returning id, number", [org])).rows[0]);
    const ag = await as({ userId: owner }, async (q) => {
      const ids: string[] = [];
      for (const c of [a, b]) ids.push((await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'أسقف','per_m2',20,100,'weekly',false) returning id", [org, s.id, c])).rows[0].id);
      return ids;
    });
    const t = tok();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [s.id, hash(t)]));
    const v = await as("service_role", async (q) => (await q<{ v: { agreements: { client: string; title: string | null }[] } }>("select public.subcontractor_portal_view($1,$2) as v", [s.number, t])).rows[0].v);
    expect(v.agreements.map((g) => g.title).sort()).toEqual(["فلة الدكتور خالد", "مجلس السهلي"]);
    expect(v.agreements.every((g) => g.client === "عبدالله السهلي")).toBe(true);
    const sp = await as({ userId: owner }, async (q) => (await q<{ number: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,100,'transfer') returning number", [org, ag[1]])).rows[0].number);
    const vv = await as("service_role", async (q) => (await q<{ v: { agreement: { title: string | null } } }>("select public.subcontractor_portal_voucher($1,$2,$3) as v", [s.number, t, sp])).rows[0].v);
    expect(vv.agreement.title).toBe("مجلس السهلي");
  });
});

describe("the partner's page names each project", () => {
  it("a deal carries its project's name; a client with nothing priced his survey's", async () => {
    const view = () => as("service_role", (q) => q<{ v: { deals: { client: string; title: string | null }[] } }>("select public.marketer_portal_view($1,$2) as v", [mkNo, mkToken])).then((r) => r.rows[0].v);
    const titles = (await view()).deals.filter((d) => d.client === "عبدالله السهلي").map((d) => d.title).sort();
    expect(titles).toEqual(["فلة الدكتور خالد", "مجلس السهلي"]);
    const other = await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number, marketer_id) values ($1,'عميل جديد','966549773355','1000000016',$2) returning id", [org, marketer])).then((r) => r.rows[0].id);
    await as({ userId: owner }, (q) => q("insert into public.surveys (organization_id, client_id, title) values ($1,$2,'استراحة الشمال')", [org, other]));
    expect((await view()).deals.find((d) => d.client === "عميل جديد")?.title).toBe("استراحة الشمال");
  });
});
