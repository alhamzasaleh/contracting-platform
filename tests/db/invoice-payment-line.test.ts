import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asServer, closePool, createUser, resetDatabase, type Q } from "./db";

/**
 * The client page's invoices carry the payment they bill (owner, Dec 2026): its place in the
 * schedule, its name and when it is due — the invoice line reads «الدفعة 1 من 2 — … تستحق …».
 */
let owner: string, org: string, client: string;
const OLD = "SA0380000000608010167519";
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const PAY = JSON.stringify([{ label: "الأولى", percent: 40, due_event: "signing" }, { label: "الأخيرة", percent: 60, due_event: "handover" }]);
const setBank = (name: string, iban: string) =>
  as({ userId: owner }, (q) => q("update public.organizations set bank_name = $2, bank_account_name = 'مؤسسة لاست كوت', bank_iban = $3 where id = $1", [org, name, iban]));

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


describe("the client page's invoice names its payment", () => {
  it("place in the schedule, name and due event; never the payment's id", async () => {
    await setBank("مصرف الراجحي", OLD);
    const c = await contract("a");
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','ua')", [c.number, tok("a")]));
    const docs = await as("service_role", (q) => q<{ d: { payment: unknown }[] }>("select public.portal_invoice_docs($1,$2) as d", [c.number, tok("a")])).then((r) => r.rows[0].d);
    expect(docs).toHaveLength(1);
    expect(docs[0].payment).toEqual({ seq: 1, count: 2, label: "الأولى", due_event: "signing", kind: "schedule" });
  });
});
