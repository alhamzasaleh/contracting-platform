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
let optQ: { id: string; number: string };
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
    // a user can't move it
    await as({ userId: owner }, (q) => q("update public.organizations set vat_number = $2 where id = $1", [org, VAT_NO])).catch(() => null);
    expect((await org$()).vat_since?.getTime()).toBe(since?.getTime());
  });

  it("the owner is told which offers and unsigned contracts need a new version (once each)", async () => {
    const n = await asAdmin((q) => q<{ link: string }>("select link from public.notifications where organization_id = $1 and kind = 'quote_needs_vat' order by link", [org]));
    const links = n.rows.map((r) => r.link);
    expect(links).toContain(`/quotations/${open.number}`);
    expect(links).toContain(`/quotations/${accepted.number}`);
    expect(links).toContain(`/projects/${sentC.number}?tab=contract`);
    // a signed contract and a draft offer of a quote never issued are not listed twice / at all
    expect(links.filter((l) => l.startsWith(`/projects/${signed.number}`))).toHaveLength(0);
    expect(links.filter((l) => l === `/quotations/${open.number}`)).toHaveLength(1);
    expect(links).not.toContain(`/quotations/${sentQ.number}`);
  });

  it("an offer priced before can't be issued, turned into a contract, nor accepted by the client", async () => {
    await expectDenied(as({ userId: owner }, (q) => issue(q, draftQ.id)), /priced before VAT/);
    await expectDenied(contract(open.id), /priced before VAT/);
    expect(await view(open.number, tok("a"))).toMatchObject({ stage: "quote", before_vat: true });
    await expectDenied(accept(open.number, tok("a"), 1), /priced before VAT/);
    const q = await asAdmin((x) => x<{ client_decision: string | null }>("select client_decision from public.quotes where id = $1", [open.id]));
    expect(q.rows[0].client_decision).toBeNull();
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
  });

  it("a contract signed before keeps issuing invoices without VAT", async () => {
    await asAdmin((q) => q("update public.contract_payments set status = 'requested' where contract_id = $1 and seq = 2", [signed.id]));
    const i = await asAdmin((q) => q<{ kind: string; vat: string }>("select kind, vat from public.invoices where contract_id = $1 order by number", [signed.id]));
    expect(i.rows.length).toBeGreaterThan(0);
    for (const r of i.rows) expect(r).toMatchObject({ kind: "simple", vat: "0.00" });
  });
});
