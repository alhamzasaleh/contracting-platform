import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * The company's bank account (owner, Nov 2026): one account, in the company's own name, shown in the
 * contract's payments clause, on the client page next to the payments asked for, and on invoices —
 * never on the quote, never in the WhatsApp texts. Settings → Company (settings.manage); the client page
 * reads it through public.portal_bank (service role, same token check as the page, contract links only).
 */
let owner: string, viewer: string, org: string, client: string;
const IBAN = "SA0380000000608010167519"; // a valid test IBAN (mod-97)
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const PAY = JSON.stringify([{ label: "عند التوقيع", percent: 100, due_event: "signing" }]);

async function issuedQuote(q: Q): Promise<{ id: string; number: string }> {
  const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id, number", [org, client]);
  await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}','{\"workTypes\":[]}',10000,0,0,10000)", [org, r.rows[0].id]);
  await q("select public.issue_quote($1, current_date + 7)", [r.rows[0].id]);
  return r.rows[0];
}
const bank = (n: string, t: string) =>
  as("service_role", (q) => q<{ b: { bank_name: string; account_name: string; iban: string; due: { label: string; amount: number }[] } | null }>("select public.portal_bank($1,$2) as b", [n, t])).then((r) => r.rows[0].b);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009501");
  viewer = await createUser("966500009502");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511119501','1000000008') returning id", [org])).rows[0].id;
  });
});
afterAll(closePool);

describe("the company's bank account", () => {
  it("settings.manage saves it; a viewer can't", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set bank_name = 'مصرف الراجحي', bank_account_name = 'مؤسسة لاست كوت', bank_iban = $2 where id = $1", [org, IBAN]));
    const r = await asAdmin((q) => q<{ bank_iban: string }>("select bank_iban from public.organizations where id = $1", [org]));
    expect(r.rows[0].bank_iban).toBe(IBAN);
    const before = r.rows[0].bank_iban;
    await as({ userId: viewer }, (q) => q("update public.organizations set bank_iban = 'SA4420000001234567891234' where id = $1", [org])).catch(() => undefined);
    const after = await asAdmin((q) => q<{ bank_iban: string }>("select bank_iban from public.organizations where id = $1", [org]));
    expect(after.rows[0].bank_iban).toBe(before);
  });

  it("only a Saudi IBAN (SA + 22 digits) with a valid check digit is kept", async () => {
    for (const bad of ["SA03800000006080101675", "GB0380000000608010167519", "sa0380000000608010167519", "SA0380000000608010167518"]) {
      await expectDenied(as({ userId: owner }, (q) => q("update public.organizations set bank_iban = $2 where id = $1", [org, bad])));
    }
    await as({ userId: owner }, (q) => q("update public.organizations set bank_name = null, bank_account_name = null, bank_iban = null where id = $1", [org]));
    await as({ userId: owner }, (q) => q("update public.organizations set bank_name = 'مصرف الراجحي', bank_account_name = 'مؤسسة لاست كوت', bank_iban = $2 where id = $1", [org, IBAN]));
  });

  it("the client page of a contract reads it; a quote-only link, a wrong token and signed-in users don't", async () => {
    const qt = await as({ userId: owner }, issuedQuote);
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok("a"))]));
    // the quote stage never shows the account
    expect(await bank(qt.number, tok("a"))).toBeNull();
    const c = await as({ userId: owner }, (q) => q<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date + 5, 20, 6, null, $2::jsonb) as r", [qt.id, PAY])).then((r) => r.rows[0].r);
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    expect(await bank(c.number, tok("a"))).toEqual({ bank_name: "مصرف الراجحي", account_name: "مؤسسة لاست كوت", iban: IBAN, due: [], proofs: [] });
    expect(await bank(c.number, tok("x"))).toBeNull();
    // a view-only link (someone other than the client) never gets the account nor his transfers (منيرة, Dec 2026)
    await as({ userId: owner }, (q) => q("select public.issue_share_link(null, $1, $2)", [c.id, hash(tok("s"))]));
    expect(await bank(c.number, tok("s"))).toBeNull();
    await expectDenied(as({ userId: owner }, (q) => q("select public.portal_bank($1,$2)", [c.number, tok("a")])), /permission denied/);
    await expectDenied(as("anon", (q) => q("select public.portal_bank($1,$2)", [c.number, tok("a")])), /permission denied/);
  });

  it("no account saved → nothing to show", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set bank_name = null, bank_account_name = null, bank_iban = null where id = $1", [org]));
    const qt = await as({ userId: owner }, issuedQuote);
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok("b"))]));
    const c = await as({ userId: owner }, (q) => q<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date + 5, 20, 6, null, $2::jsonb) as r", [qt.id, PAY])).then((r) => r.rows[0].r);
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    expect(await bank(c.number, tok("b"))).toBeNull();
  });
});

describe("what the client page asks him to transfer", () => {
  it("is what is left of each payment asked for (a partial payment counts), from the database", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set bank_name = 'مصرف الراجحي', bank_account_name = 'مؤسسة لاست كوت', bank_iban = $2 where id = $1", [org, IBAN]));
    const qt = await as({ userId: owner }, issuedQuote);
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok("d"))]));
    const c = await as({ userId: owner }, (q) => q<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date + 5, 20, 6, null, $2::jsonb) as r", [qt.id, PAY])).then((r) => r.rows[0].r);
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    // before acceptance nothing is asked for yet
    expect((await bank(c.number, tok("d")))?.due ?? []).toEqual([]);
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','ua')", [c.number, tok("d")]));
    const due1 = (await bank(c.number, tok("d")))!.due;
    const pay = await asAdmin((q) => q<{ id: string }>("select id from public.contract_payments where contract_id = $1 and seq = 1", [c.id])).then((r) => r.rows[0].id);
    // each line names what it pays (the payment's id), so the client's receipt is filed against it
    // + the payment's parts, so the page writes the line in its own language (Dec 2026)
    expect(due1).toEqual([{ label: "عند التوقيع", amount: 10000, kind: "schedule", target: pay, seq: 1, due_event: "signing", name: "عند التوقيع" }]);
    await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, 4000, 'transfer', null)", [pay]));
    expect((await bank(c.number, tok("d")))!.due).toEqual([{ label: "عند التوقيع", amount: 6000, kind: "schedule", target: pay, seq: 1, due_event: "signing", name: "عند التوقيع" }]);
    await as({ userId: owner }, (q) => q("select public.record_client_payment($1, current_date, 6000, 'transfer', null)", [pay]));
    expect((await bank(c.number, tok("d")))!.due).toEqual([]);
  });

  it("the three account fields go together in the database too", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("update public.organizations set bank_name = null where id = $1", [org])));
  });
});

describe("each line says what it is", () => {
  it("carries the payment's kind so the page can name a settlement in the client's language", async () => {
    const qt = await as({ userId: owner }, issuedQuote);
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok("e"))]));
    const c = await as({ userId: owner }, (q) => q<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date + 5, 20, 6, null, $2::jsonb) as r", [qt.id, PAY])).then((r) => r.rows[0].r);
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','ua')", [c.number, tok("e")]));
    const due = (await as("service_role", (q) => q<{ b: { due: { kind: string }[] } }>("select public.portal_bank($1,$2) as b", [c.number, tok("e")]))).rows[0].b.due;
    expect(due[0].kind).toBe("schedule");
  });
});
