import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * Registering for VAT (owner, Dec 2026: «العبرة بتاريخ توقيع العقد»): what was signed before stays
 * without VAT; a quote version priced without VAT before the registration can't be issued, turned
 * into a contract, accepted by the client, nor a contract from it sent / signed — a new version
 * (with VAT) goes on with the same link.
 */
let owner: string, org: string, client: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const PAY = JSON.stringify([{ label: "عند التوقيع", percent: 50, due_event: "signing" }, { label: "التسليم", percent: 50, due_event: "handover" }]);
const VAT_NO = "300000000000003";

async function newQuote(q: Q, total = 10000): Promise<{ id: string; number: string }> {
  const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id, number", [org, client]);
  await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}','{\"workTypes\":[]}',$3,0,0,$3)", [org, r.rows[0].id, total]);
  return r.rows[0];
}
async function newVersion(q: Q, quote: string, version: number, net = 10000) {
  const vat = Math.round(net * 15) / 100;
  await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,$3,'{}','{}','{\"workTypes\":[]}',$4,15,$5,$6)", [org, quote, version, net, vat, net + vat]);
  await asServer(q, "update public.quotes set current_version = $2 where id = $1", [quote, version]);
}
const issue = (q: Q, id: string) => q("select public.issue_quote($1, current_date + 7)", [id]);
const link = (quote: string, t: string) => as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [quote, hash(t)]));
const svc = <T extends Record<string, unknown>>(sql: string, params: unknown[]) => as("service_role", (q) => q<T>(sql, params));
const view = (n: string, t: string) => svc<{ v: { stage: string; before_vat: boolean } | null }>("select public.portal_view($1,$2) as v", [n, t]).then((r) => r.rows[0].v);
const accept = (n: string, t: string, version: number) => svc("select public.portal_accept_quote($1,$2,'أبو فهد','1.2.3.4','iPhone',$3) as ok", [n, t, version]);
const contract = (quote: string) => as({ userId: owner }, (q) => q<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date + 5, 20, 6, null, $2::jsonb) as r", [quote, PAY])).then((r) => r.rows[0].r);
const org$ = () => asAdmin((q) => q<{ vat_since: Date | null }>("select vat_since from public.organizations where id = $1", [org])).then((r) => r.rows[0]);

// before registration: an offer issued and linked, one accepted by the client, a contract sent
let open: { id: string; number: string }, accepted: { id: string; number: string }, sentQ: { id: string; number: string };
let optQ: { id: string; number: string }, itemsQ: { id: string; number: string };
let scoped: string, noQuotes: string;
let sentC: { id: string; number: string }, draftQ: { id: string; number: string }, signed: { id: string; number: string };

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009301");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org VAT') as id")).rows[0].id);
  client = await as({ userId: owner }, async (q) =>
    (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511119999','1000000008') returning id", [org])).rows[0].id);
  await as({ userId: owner }, async (q) => {
    open = await newQuote(q);
    await issue(q, open.id);
    accepted = await newQuote(q);
    await issue(q, accepted.id);
    sentQ = await newQuote(q);
    await issue(q, sentQ.id);
    draftQ = await newQuote(q);
    optQ = await newQuote(q);
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,2,'{}','{}','{\"workTypes\":[]}',9000,0,0,9000)", [org, optQ.id]);
    await asServer(q, "update public.quotes set current_version = 2, options = '[{\"version\":1,\"label\":\"جوتن\"},{\"version\":2,\"label\":\"الجزيرة\"}]' where id = $1", [optQ.id]);
    await issue(q, optQ.id);
    const s = await newQuote(q);
    await issue(q, s.id);
    signed = s;
    // an items quote (cameras): the client's acceptance opens its contract at once
    const sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مؤسسة عدسة', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
    const service = (await q<{ id: string }>("insert into public.services (organization_id, code, name_ar, pricing, subcontractor_id, order_days, warranty_months) values ($1,'cctv-v1','كاميرات','items',$2,5,12) returning id", [org, sub])).rows[0].id;
    const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service, service_id) values ($1,$2,'items',$3) returning id, number", [org, client, service]);
    const order = { days: 5, warrantyMonths: 12, payments: [{ label: "مقدم", percent: 100, event: "signing" }] };
    const v = await asServer<{ id: string }>(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}',$3,12000,0,0,12000) returning id", [org, r.rows[0].id, JSON.stringify({ service: "items", items: [], workTypes: [], order })]);
    await asServer(q, "insert into public.quote_version_costs (quote_version_id, organization_id, cost, cost_with_contingency, margin_percent, lines) values ($1,$2,8000,8000,28,'[]')", [v.rows[0].id, org]);
    await q("update public.quotes set current_version = 1 where id = $1", [r.rows[0].id]);
    await issue(q, r.rows[0].id);
    itemsQ = r.rows[0];
  });
  await link(itemsQ.id, tok("i"));
  // a member limited to some projects (sees none), and one without quotes.manage
  scoped = await createUser("966500009302");
  noQuotes = await createUser("966500009303");
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'supervisor','assigned')", [org, scoped]);
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, noQuotes]);
  });
  await link(open.id, tok("a"));
  await link(accepted.id, tok("b"));
  await accept(accepted.number, tok("b"), 1);
  await link(sentQ.id, tok("c"));
  sentC = await contract(sentQ.id);
  await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [sentC.id]));
  // a contract signed before the registration
  await link(signed.id, tok("d"));
  const sc = await contract(signed.id);
  await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [sc.id]));
  await svc("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','x')", [signed.number, tok("d")]);
  signed = sc;
  expect(await view(open.number, tok("a"))).toMatchObject({ before_vat: false });
  expect((await org$()).vat_since).toBeNull();
  // the company registers
  await as({ userId: owner }, (q) => q("update public.organizations set vat_number = $2 where id = $1", [org, VAT_NO]));
});
afterAll(closePool);

describe("registering for VAT", () => {
  it("the database stamps when; correcting the number keeps it, removing it clears it", async () => {
    const since = (await org$()).vat_since;
    expect(since).toBeTruthy();
    await as({ userId: owner }, (q) => q("update public.organizations set vat_number = '300000000000013' where id = $1", [org]));
    expect((await org$()).vat_since?.getTime()).toBe(since?.getTime());
    // a user can't write it
    await as({ userId: owner }, (q) => q("update public.organizations set vat_since = now() - interval '30 days' where id = $1", [org])).catch(() => null);
    expect((await org$()).vat_since?.getTime()).toBe(since?.getTime());
    await as({ userId: owner }, (q) => q("update public.organizations set vat_number = $2 where id = $1", [org, VAT_NO]));
    expect((await org$()).vat_since?.getTime()).toBe(since?.getTime());
  });

  it("the owner is told which offers and unsigned contracts need a new version (once each)", async () => {
    const n = await asAdmin((q) => q<{ link: string }>("select link from public.notifications where organization_id = $1 and kind = 'quote_needs_vat' and user_id = $2 order by link", [org, owner]));
    const links = n.rows.map((r) => r.link);
    expect(links).toContain(`/quotations/${open.number}`);
    expect(links).toContain(`/quotations/${accepted.number}`);
    expect(links).toContain(`/projects/${sentC.number}?tab=contract`);
    // a signed contract and a draft offer of a quote never issued are not listed twice / at all
    expect(links.filter((l) => l.startsWith(`/projects/${signed.number}`))).toHaveLength(0);
    expect(links.filter((l) => l === `/quotations/${open.number}`)).toHaveLength(1);
    expect(links).not.toContain(`/quotations/${sentQ.number}`);
  });

  it("only quotes.manage holders who see the project are told", async () => {
    const n = await asAdmin((q) => q<{ user_id: string; link: string }>("select user_id, link from public.notifications where organization_id = $1 and kind = 'quote_needs_vat'", [org]));
    expect(n.rows.some((r) => r.user_id === noQuotes)).toBe(false);
    expect(n.rows.some((r) => r.user_id === scoped && r.link.startsWith("/projects/"))).toBe(false);
  });

  it("an items quote priced before: the client's acceptance opens no contract", async () => {
    expect(await view(itemsQ.number, tok("i"))).toMatchObject({ before_vat: true });
    await expectDenied(accept(itemsQ.number, tok("i"), 1), /priced before VAT/);
    const c = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.contracts where quote_id = $1", [itemsQ.id]));
    expect(c.rows[0].n).toBe(0);
  });

  it("an offer priced before can't be issued, turned into a contract, nor accepted by the client", async () => {
    await expectDenied(as({ userId: owner }, (q) => issue(q, draftQ.id)), /priced before VAT/);
    await expectDenied(contract(open.id), /priced before VAT/);
    expect(await view(open.number, tok("a"))).toMatchObject({ stage: "quote", before_vat: true });
    await expectDenied(accept(open.number, tok("a"), 1), /priced before VAT/);
    const q = await asAdmin((x) => x<{ client_decision: string | null }>("select client_decision from public.quotes where id = $1", [open.id]));
    expect(q.rows[0].client_decision).toBeNull();
  });

  it("his projects list knows it is being updated (review, Dec 2026)", async () => {
    const r = await svc<{ v: { projects: { number: string; before_vat: boolean }[] } }>("select public.portal_view($1,$2) as v", [open.number, tok("a")]);
    expect(r.rows[0].v.projects.find((p) => p.number === open.number)).toMatchObject({ before_vat: true });
    // every row says it: anything else on his list reads false, never missing
    for (const p of r.rows[0].v.projects) expect(typeof p.before_vat).toBe("boolean");
  });

  it("the client opening it tells whoever prices it, once; a view-only link tells nobody", async () => {
    await svc("select public.portal_seen($1,$2)", [open.number, tok("a")]);
    await svc("select public.portal_seen($1,$2)", [open.number, tok("a")]);
    const n = await asAdmin((q) => q<{ c: number }>("select count(*)::int as c from public.notifications where organization_id = $1 and kind = 'quote_needs_vat' and user_id = $2 and (params ->> 'opened')::boolean", [org, owner]));
    expect(n.rows[0].c).toBe(1);
    const o = await asAdmin((q) => q<{ c: number }>("select count(*)::int as c from public.notifications where organization_id = $1 and kind = 'quote_opened'", [org]));
    expect(o.rows[0].c).toBe(0);
  });

  it("re-issuing it, a new client link for it and its old answer: refused / being updated; a view-only link is fine", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 20)", [open.id])), /priced before VAT/);
    await expectDenied(link(open.id, tok("x")), /priced before VAT/);
    await as({ userId: owner }, (q) => q("select public.issue_share_link($1, null, $2)", [open.id, hash(tok("y"))]));
    // accepted before the registration (no contract): the page says it is being updated
    expect(await view(accepted.number, tok("b"))).toMatchObject({ before_vat: true });
  });

  it("a new version with VAT goes on with the same link", async () => {
    await as({ userId: owner }, async (q) => {
      await newVersion(q, open.id, 2);
      await issue(q, open.id);
    });
    expect(await view(open.number, tok("a"))).toMatchObject({ stage: "quote", before_vat: false });
    await accept(open.number, tok("a"), 2);
    const c = await contract(open.id);
    const t = await asAdmin((q) => q<{ total: string; quote_version: number }>("select total, quote_version from public.contracts where id = $1", [c.id]));
    expect(t.rows[0]).toMatchObject({ total: "11500.00", quote_version: 2 });
  });

  it("an offer the client accepted before can be priced again; his acceptance is cleared", async () => {
    await as({ userId: owner }, (q) => newVersion(q, accepted.id, 2));
    const q = await asAdmin((x) => x<{ client_decision: string | null; status: string }>("select client_decision, status from public.quotes where id = $1", [accepted.id]));
    expect(q.rows[0]).toMatchObject({ client_decision: null, status: "draft" });
    await as({ userId: owner }, (x) => issue(x, accepted.id));
    await accept(accepted.number, tok("b"), 2);
  });

  it("a contract sent before can't be signed; cancelled, a new version makes a new one", async () => {
    expect(await view(sentC.number, tok("c"))).toMatchObject({ stage: "contract", before_vat: true });
    await expectDenied(svc("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','x')", [sentC.number, tok("c")]), /priced before VAT/);
    // draft again → sending refused too
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'draft' where id = $1", [sentC.id]));
    await expectDenied(as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [sentC.id])), /priced before VAT/);
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'cancelled' where id = $1", [sentC.id]));
    await as({ userId: owner }, async (q) => {
      await newVersion(q, sentQ.id, 2);
      await issue(q, sentQ.id);
    });
    const c = await contract(sentQ.id);
    expect(c.number).not.toBe(sentC.number);
    // the client's same link follows the new contract
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    expect(await view(sentQ.number, tok("c"))).toMatchObject({ stage: "contract", before_vat: false });
  });

  it("options priced before: a new version makes it a single quote that can be issued", async () => {
    await expectDenied(as({ userId: owner }, async (q) => {
      await asServer(q, "update public.quotes set status = 'draft' where id = $1", [optQ.id]);
      await issue(q, optQ.id);
    }), /priced before VAT/);
    await as({ userId: owner }, async (q) => {
      await newVersion(q, optQ.id, 3);
      await issue(q, optQ.id);
    });
    const r = await asAdmin((q) => q<{ options: unknown; status: string }>("select options, status from public.quotes where id = $1", [optQ.id]));
    expect(r.rows[0]).toMatchObject({ options: null, status: "issued" });
  });

  it("additional works priced without VAT before: not sent nor accepted after; with VAT they are", async () => {
    const ids = await asAdmin(async (q) => {
      const a = await q<{ id: string }>("insert into public.addenda (organization_id, contract_id, title, description, amount, vat_percent, vat, total, extra_days, status) values ($1,$2,'رف','رف',1000,0,0,1000,1,'approved') returning id", [org, signed.id]);
      const b = await q<{ id: string }>("insert into public.addenda (organization_id, contract_id, title, description, amount, vat_percent, vat, total, extra_days, status) values ($1,$2,'رف','رف',1000,15,150,1150,1,'approved') returning id", [org, signed.id]);
      return [a.rows[0].id, b.rows[0].id];
    });
    await expectDenied(as({ userId: owner }, (q) => q("update public.addenda set status = 'sent' where id = $1", [ids[0]])), /priced before VAT/);
    await as({ userId: owner }, (q) => q("update public.addenda set status = 'sent' where id = $1", [ids[1]]));
    // nothing to charge: no VAT to add, it goes
    const zero = await asAdmin((q) => q<{ id: string }>("insert into public.addenda (organization_id, contract_id, title, description, amount, vat_percent, vat, total, extra_days, status) values ($1,$2,'تمديد','تمديد',0,0,0,0,3,'approved') returning id", [org, signed.id]));
    await as({ userId: owner }, (q) => q("update public.addenda set status = 'sent' where id = $1", [zero.rows[0].id]));
  });

  it("a contract signed before keeps issuing invoices without VAT", async () => {
    await asAdmin((q) => q("update public.contract_payments set status = 'requested' where contract_id = $1 and seq = 2", [signed.id]));
    const i = await asAdmin((q) => q<{ kind: string; vat: string }>("select kind, vat from public.invoices where contract_id = $1 order by number", [signed.id]));
    expect(i.rows.length).toBeGreaterThan(0);
    for (const r of i.rows) expect(r).toMatchObject({ kind: "simple", vat: "0.00" });
  });
});

describe("removing the VAT number and entering it again", () => {
  it("clears and stamps again; a 0 % version priced while it was removed is held back again", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set vat_number = null where id = $1", [org]));
    expect((await org$()).vat_since).toBeNull();
    const qt = await as({ userId: owner }, async (q) => {
      const x = await newQuote(q);
      await issue(q, x.id);
      return x;
    });
    await as({ userId: owner }, (q) => q("update public.organizations set vat_number = $2 where id = $1", [org, VAT_NO]));
    expect((await org$()).vat_since).toBeTruthy();
    await expectDenied(contract(qt.id), /priced before VAT/);
    const n = await asAdmin((q) => q<{ c: number }>("select count(*)::int as c from public.notifications where organization_id = $1 and kind = 'quote_needs_vat' and link = $2 and user_id = $3 and params ->> 'opened' is null", [org, `/quotations/${open.number}`, owner]));
    expect(n.rows[0].c).toBe(1);
  });
});
