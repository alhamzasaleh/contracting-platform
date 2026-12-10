import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * «The client opened the quote / contract» (owner, Nov 2026, §3.18): public.portal_seen is called
 * by the client page once it runs in a real browser (link previews never run it). One notification
 * per document stage: the quote (per issued version) and the contract once sent.
 */
let owner: string, sup: string, other: string, org: string, client: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const PAY = JSON.stringify([{ label: "عند التوقيع", percent: 100, due_event: "signing" }]);

async function issuedQuote(q: Q): Promise<{ id: string; number: string }> {
  const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id, number", [org, client]);
  await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}','{\"workTypes\":[]}',10000,0,0,10000)", [org, r.rows[0].id]);
  await q("select public.issue_quote($1, current_date + 7)", [r.rows[0].id]);
  return r.rows[0];
}
const seen = (n: string, t: string) => as("service_role", (q) => q<{ ok: boolean }>("select public.portal_seen($1,$2) as ok", [n, t])).then((r) => r.rows[0].ok);
const notes = (kind: string, user = owner) =>
  asAdmin((q) => q<{ link: string; params: Record<string, string> }>("select link, params from public.notifications where kind = $1 and user_id = $2 order by created_at", [kind, user])).then((r) => r.rows);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009301");
  sup = await createUser("966500009302");
  other = await createUser("966500009303");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, sup]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511119999','1000000008') returning id", [org])).rows[0].id;
  });
});
afterAll(closePool);

describe("client opened the quote", () => {
  it("first open of the issued quote tells quotes.view holders once, linked to the quote", async () => {
    const qt = await as({ userId: owner }, issuedQuote);
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok("a"))]));
    expect(await seen(qt.number, tok("a"))).toBe(true);
    expect(await seen(qt.number, tok("a"))).toBe(true);
    const n = await notes("quote_opened");
    expect(n).toHaveLength(1);
    expect(n[0].link).toBe(`/quotations/${qt.number}`);
    expect(n[0].params).toMatchObject({ number: qt.number, name: "أبو فهد" });
    // a viewer without quotes.view? the viewer role holds quotes.view → also told
    expect(await notes("quote_opened", sup)).toHaveLength(1);
    // the link stamps when the client first saw it
    const l = await asAdmin((q) => q<{ seen: Date | null }>("select first_seen_at as seen from public.client_portal_links where token_hash = $1", [hash(tok("a"))]));
    expect(l.rows[0].seen).not.toBeNull();
  });

  it("a wrong token or number tells nobody; only the service role may call it", async () => {
    const qt = await as({ userId: owner }, issuedQuote);
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok("b"))]));
    const before = (await notes("quote_opened")).length;
    expect(await seen(qt.number, tok("x"))).toBe(false);
    expect(await seen("Q-1999-001", tok("b"))).toBe(false);
    expect((await notes("quote_opened")).length).toBe(before);
    await expectDenied(as({ userId: owner }, (q) => q("select public.portal_seen($1,$2)", [qt.number, tok("b")])), /permission denied/);
    await expectDenied(as({ userId: other }, (q) => q("select public.portal_seen($1,$2)", [qt.number, tok("b")])), /permission denied/);
  });

  it("the contract sent on the same link: opening it tells once more (contract_opened); a draft contract still reads as the quote", async () => {
    const qt = await as({ userId: owner }, issuedQuote);
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok("c"))]));
    expect(await seen(qt.number, tok("c"))).toBe(true);
    const c = await as({ userId: owner }, (q) => q<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date + 5, 20, 6, null, $2::jsonb) as r", [qt.id, PAY])).then((r) => r.rows[0].r);
    // draft: still the quote on the page → nothing new
    expect(await seen(qt.number, tok("c"))).toBe(true);
    expect((await notes("contract_opened")).length).toBe(0);
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    // the quote was opened before: once the contract is sent, «opened» starts again (the file says «ما فتحه للحين»)
    const before = await asAdmin((q) => q<{ seen: Date | null }>("select first_seen_at as seen from public.client_portal_links where token_hash = $1", [hash(tok("c"))]));
    expect(before.rows[0].seen).toBeNull();
    expect(await seen(c.number, tok("c"))).toBe(true);
    const after = await asAdmin((q) => q<{ seen: Date | null }>("select first_seen_at as seen from public.client_portal_links where token_hash = $1", [hash(tok("c"))]));
    expect(after.rows[0].seen).not.toBeNull();
    expect(await seen(c.number, tok("c"))).toBe(true);
    const n = await notes("contract_opened");
    expect(n).toHaveLength(1);
    expect(n[0].link).toBe(`/contracts/${c.number}`);
    expect(n[0].params).toMatchObject({ number: c.number, name: "أبو فهد" });
  });
});

/** The additional-works document on the client page: one addendum with the client's signature, by the same token. */
describe("portal_addendum_doc", () => {
  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  let contract: { id: string; number: string; token: string };
  let sentId: string, draftNo: string, sentNo: string;
  beforeAll(async () => {
    const token = "tok_" + "z".repeat(30);
    contract = await as({ userId: owner }, async (q) => {
      const qt = await issuedQuote(q);
      const c = (await q<{ id: string; number: string }>(
        "insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, warranty_months, total, status) values ($1,$2,1,$3,'interior',current_date,10,6,10000,'sent') returning id, number",
        [org, qt.id, client],
      )).rows[0];
      await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'دفعة',100,10000,'signing')", [org, c.id]);
      await q("select public.issue_portal_link($1,$2, now() + interval '30 days')", [c.id, hash(token)]);
      return { ...c, token };
    });
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','x')", [contract.number, contract.token]));
    const made = await as({ userId: owner }, async (q) => {
      const ins = (title: string) => q<{ id: string; number: string }>("insert into public.addenda (organization_id, contract_id, title, description, amount, vat, total, extra_days) values ($1,$2,$3,'وصف الأعمال',1000,0,1000,3) returning id, number", [org, contract.id, title]).then((r) => r.rows[0]);
      const sent = await ins("بيت إنارة");
      await q("select public.submit_addendum($1)", [sent.id]);
      await q("update public.addenda set status = 'sent' where id = $1", [sent.id]);
      const draft = await ins("مسودة");
      return { sent, draft };
    });
    sentId = made.sent.id;
    sentNo = made.sent.number;
    draftNo = made.draft.number;
    await as("service_role", (q) => q("select public.portal_accept_addendum($1,$2,$3,'أبو فهد',$4,'1.1.1.1','x')", [contract.number, contract.token, sentId, PNG]));
  });
  const doc = (n: string, t: string, ad: string) => as("service_role", (q) => q<{ d: Record<string, unknown> | null }>("select public.portal_addendum_doc($1,$2,$3) as d", [n, t, ad])).then((r) => r.rows[0].d);

  it("an accepted addendum comes with the client's name, time and signature", async () => {
    const d = await doc(contract.number, contract.token, sentNo);
    expect(d).toMatchObject({ number: sentNo, title: "بيت إنارة", status: "accepted", accepted_name: "أبو فهد", accepted_signature: PNG, extra_days: 3 });
  });
  it("never a draft, another token or a number of another contract; service role only", async () => {
    expect(await doc(contract.number, contract.token, draftNo)).toBeNull();
    expect(await doc(contract.number, "tok_" + "y".repeat(30), sentNo)).toBeNull();
    await expectDenied(as({ userId: owner }, (q) => q("select public.portal_addendum_doc($1,$2,$3)", [contract.number, contract.token, sentNo])), /permission denied/);
  });
});

describe("first_seen_at", () => {
  it("is stamped once by the client's first open and staff can't write it", async () => {
    const qt = await as({ userId: owner }, issuedQuote);
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok("f"))]));
    await seen(qt.number, tok("f"));
    const first = await asAdmin((q) => q<{ s: Date }>("select first_seen_at as s from public.client_portal_links where token_hash = $1", [hash(tok("f"))])).then((r) => r.rows[0].s);
    await seen(qt.number, tok("f"));
    const again = await asAdmin((q) => q<{ s: Date }>("select first_seen_at as s from public.client_portal_links where token_hash = $1", [hash(tok("f"))])).then((r) => r.rows[0].s);
    expect(again.getTime()).toBe(first.getTime());
    await expectDenied(as({ userId: owner }, (q) => q("update public.client_portal_links set first_seen_at = now() - interval '9 days' where token_hash = $1", [hash(tok("f"))])), /only be revoked|first_seen/);
  });
});
