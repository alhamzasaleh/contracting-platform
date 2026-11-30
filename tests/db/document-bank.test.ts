import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase, type Q } from "./db";

/**
 * Each document keeps the bank account it was issued with (owner, Nov 2026): a contract and an
 * additional-works addendum take the company's account when they are sent to the client, an invoice
 * when it is issued. Changing the company's account later never changes them; a draft follows it.
 */
let owner: string, org: string, client: string;
const OLD = "SA0380000000608010167519";
const NEW = "SA9210000001400039096906";
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const PAY = JSON.stringify([{ label: "عند التوقيع", percent: 100, due_event: "signing" }]);
const setBank = (name: string, iban: string) =>
  as({ userId: owner }, (q) => q("update public.organizations set bank_name = $2, bank_account_name = 'مؤسسة لاست كوت', bank_iban = $3 where id = $1", [org, name, iban]));
const bankOf = (table: string, id: string) => asAdmin((q) => q<{ bank: { bank_name: string; account_name: string; iban: string } | null }>(`select bank from public.${table} where id = $1`, [id])).then((r) => r.rows[0].bank);

async function contract(letter: string): Promise<{ id: string; number: string }> {
  const qt = await as({ userId: owner }, async (q: Q) => {
    const r = await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client]);
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}','{\"workTypes\":[]}',10000,0,0,10000)", [org, r.rows[0].id]);
    await q("select public.issue_quote($1, current_date + 7)", [r.rows[0].id]);
    return r.rows[0].id;
  });
  await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt, hash(tok(letter))]));
  return as({ userId: owner }, (q) => q<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date + 5, 20, 6, null, $2::jsonb) as r", [qt, PAY])).then((r) => r.rows[0].r);
}

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009701");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  client = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511119701','1000000008') returning id", [org])).rows[0].id);
});
afterAll(closePool);

describe("a document keeps the account it was issued with", () => {
  it("a contract: none while a draft, the account of the day it is sent — kept after the company changes it", async () => {
    await setBank("مصرف الراجحي", OLD);
    const c = await contract("a");
    expect(await bankOf("contracts", c.id)).toBeNull();
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    expect(await bankOf("contracts", c.id)).toEqual({ bank_name: "مصرف الراجحي", account_name: "مؤسسة لاست كوت", iban: OLD });
    await setBank("البنك الأهلي السعودي", NEW);
    expect((await bankOf("contracts", c.id))!.iban).toBe(OLD);
    // accepted: still the account it was sent with
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','ua')", [c.number, tok("a")]));
    expect((await bankOf("contracts", c.id))!.iban).toBe(OLD);
    // its invoice (issued now) takes today's account
    const inv = await asAdmin((q) => q<{ id: string }>("select id from public.invoices where contract_id = $1", [c.id])).then((r) => r.rows[0].id);
    expect((await bankOf("invoices", inv))!.iban).toBe(NEW);
  });

  it("users can't set or change it", async () => {
    await setBank("مصرف الراجحي", OLD);
    const c = await contract("b");
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    // the update itself goes through; the value it sent is replaced
    await as({ userId: owner }, (q) => q("update public.contracts set bank = '{\"iban\":\"SA4420000001234567891234\"}'::jsonb, notes = 'x' where id = $1", [c.id]));
    expect((await bankOf("contracts", c.id))!.iban).toBe(OLD);
    // back to a draft: it follows the company's account again
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'draft' where id = $1", [c.id]));
    expect(await bankOf("contracts", c.id)).toBeNull();
    // an invoice's account never changes after it is issued
    const inv = await asAdmin((q) => q<{ id: string }>("select id from public.invoices limit 1")).then((r) => r.rows[0].id);
    const before = await bankOf("invoices", inv);
    await asAdmin((q) => q("update public.invoices set bank = null where id = $1", [inv]));
    expect(await bankOf("invoices", inv)).toEqual(before);
  });

  it("an addendum takes the account when it is sent", async () => {
    await setBank("مصرف الراجحي", OLD);
    const c = await contract("c");
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','ua')", [c.number, tok("c")]));
    const ad = await as({ userId: owner }, async (q) => {
      const a = (await q<{ id: string }>("insert into public.addenda (organization_id, contract_id, title, description, amount, vat, total) values ($1,$2,'غرفة','غرفة',500,0,500) returning id", [org, c.id])).rows[0].id;
      await q("select public.submit_addendum($1)", [a]);
      return a;
    });
    expect(await bankOf("addenda", ad)).toBeNull();
    await as({ userId: owner }, (q) => q("update public.addenda set status = 'sent' where id = $1", [ad]));
    await setBank("البنك الأهلي السعودي", NEW);
    expect((await bankOf("addenda", ad))!.iban).toBe(OLD);
    // the client page's addendum reads the account it was sent with
    const b = await as("service_role", (q) => q<{ b: { addenda: Record<string, { iban: string }> } }>("select public.portal_doc_banks($1,$2) as b", [c.number, tok("c")])).then((r) => r.rows[0].b);
    expect(Object.values(b.addenda).map((x) => x.iban)).toEqual([OLD]);
  });

  it("issued without an account: stays without one (a later account isn't added to it)", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set bank_name = null, bank_account_name = null, bank_iban = null where id = $1", [org]));
    const c = await contract("d");
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    await setBank("مصرف الراجحي", OLD);
    expect(await bankOf("contracts", c.id)).toBeNull();
  });

  it("the client page reads each document's own account", async () => {
    await setBank("مصرف الراجحي", OLD);
    const c = await contract("e");
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','ua')", [c.number, tok("e")]));
    await setBank("البنك الأهلي السعودي", NEW);
    const b = await as("service_role", (q) => q<{ b: { contract: { iban: string }; invoices: Record<string, { iban: string }> } }>("select public.portal_doc_banks($1,$2) as b", [c.number, tok("e")])).then((r) => r.rows[0].b);
    expect(b.contract.iban).toBe(OLD);
    expect(Object.values(b.invoices).map((x) => x.iban)).toEqual([OLD]);
    // a wrong token reads nothing
    expect(await as("service_role", (q) => q<{ b: unknown }>("select public.portal_doc_banks($1,$2) as b", [c.number, tok("z")])).then((r) => r.rows[0].b)).toBeNull();
    // the transfer card says where to transfer today
    const card = await as("service_role", (q) => q<{ b: { iban: string } }>("select public.portal_bank($1,$2) as b", [c.number, tok("e")])).then((r) => r.rows[0].b);
    expect(card.iban).toBe(NEW);
  });
});
