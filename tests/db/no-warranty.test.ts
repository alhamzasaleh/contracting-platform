import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asServer, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

// A contract with no warranty (warranty_months = 0, owner Dec 2026): nothing about a warranty
// exists — no warranty end, no maintenance requests, no warranty messages — and the client
// page stays open 90 days after the final handover so the client keeps his documents.
let owner: string;
let org: string, contract: string;
const TOKEN = "tok_" + "n".repeat(40);
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const year = new Date().getFullYear();
const C = `C-${year}-001`;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500001801");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
  await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل','966511113333','1000000008') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',10000,10000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, warranty_months) values ($1,$2,1,$3,'gypsum',current_date,10,10000,'sent',0) returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'عند التوقيع',100,10000,'signing')", [org, contract]);
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '1 day')", [org, contract, hash(TOKEN)]);
  });
  await as("service_role", (q) => q("select public.portal_accept($1,$2,'محمد',null,'1.1.1.1','x')", [C, TOKEN]));
});
afterAll(closePool);

describe("a contract without a warranty", () => {
  it("before handover the page stays open the planned time + 90 days (not 0 months)", async () => {
    const r = await asAdmin((q) => q<{ days: number }>("select (expires_at at time zone 'Asia/Riyadh')::date - (now() at time zone 'Asia/Riyadh')::date as days from public.client_portal_links where contract_id = $1", [contract]));
    expect(r.rows[0].days).toBeGreaterThanOrEqual(10 + 30 + 90 - 1) // start = UTC day, counted from the Riyadh day;
  });

  it("after the final handover: no warranty end, no maintenance, no warranty message; page open 90 days", async () => {
    await asAdmin((q) => q("update public.project_stages set status = 'confirmed', confirmed_at = now() where contract_id = $1", [contract]));
    const w = await as("service_role", (q) => q<{ w: { active: boolean; warranty_end: string | null; handover_at: string | null } }>("select public.portal_warranty($1,$2) as w", [C, TOKEN]));
    expect(w.rows[0].w).toMatchObject({ active: false, warranty_end: null });
    expect(w.rows[0].w.handover_at).not.toBeNull();
    await expectDenied(as("service_role", (q) => q("select public.portal_add_maintenance($1,$2,'تشقق',$3)", [C, TOKEN, []])));
    const link = await asAdmin((q) => q<{ days: number }>("select (expires_at at time zone 'Asia/Riyadh')::date - (now() at time zone 'Asia/Riyadh')::date as days from public.client_portal_links where contract_id = $1 and revoked_at is null", [contract]));
    expect(link.rows[0].days).toBe(91);
    // the handover message is sent without a warranty end (its template names none)
    const msgs = await asAdmin((q) => q<{ kind: string; params: { warranty_end: string | null } }>("select kind, params from public.client_messages where contract_id = $1 and kind = 'handover_done'", [contract]));
    expect(msgs.rows).toHaveLength(1);
    expect(msgs.rows[0].params.warranty_end).toBeNull();
    const list = await as({ userId: owner }, (q) => q<{ warranty_end: string | null; handover_at: string | null }>("select warranty_end, handover_at from public.contract_warranties($1)", [org]));
    expect(list.rows[0].warranty_end).toBeNull();
    expect(list.rows[0].handover_at).not.toBeNull();
  });

  it("a request staff open on it isn't «covered by the warranty» by default", async () => {
    const r = await as({ userId: owner }, (q) => q<{ covered: boolean }>("insert into public.maintenance_requests (organization_id, contract_id, body) values ($1,$2,'اتصال من العميل') returning covered", [org, contract]));
    expect(r.rows[0].covered).toBe(false);
  });

  it("the link can be reissued within the 90 days, not after", async () => {
    await as({ userId: owner }, (q) => q("select public.issue_portal_link($1, $2, now() + interval '1 day')", [contract, hash("tok_" + "p".repeat(40))]));
    await asAdmin((q) => q("update public.project_stages set confirmed_at = now() - interval '91 days' where contract_id = $1", [contract]));
    await expect(as({ userId: owner }, (q) => q("select public.issue_portal_link($1, $2, now() + interval '1 day')", [contract, hash("tok_" + "q".repeat(40))]))).rejects.toThrow(/warranty_ended/);
  });

  it("no warranty-ending reminder", async () => {
    await asAdmin((q) => q("update public.project_stages set confirmed_at = now() where contract_id = $1", [contract]));
    await as("service_role", (q) => q("select public.run_client_reminders()"));
    const msgs = await asAdmin((q) => q("select 1 from public.client_messages where kind = 'warranty_ending'"));
    expect(msgs.rowCount).toBe(0);
  });

  it("a later update of the handed-over contract never pushes the page past its 90 days", async () => {
    await asAdmin((q) => q("update public.contracts set duration_days = duration_days, warranty_months = 0 where id = $1", [contract]));
    const r = await asAdmin((q) => q<{ over: number }>(
      "select count(*)::int as over from public.client_portal_links where contract_id = $1 and revoked_at is null and expires_at > ((private.page_end($1) + 1)::timestamp at time zone 'Asia/Riyadh')", [contract]));
    expect(r.rows[0].over).toBe(0);
  });
});

describe("the quote stage of the client page", () => {
  it("states the warranty of the draft contract made from it (0 = none), not the company default", async () => {
    const T = "tok_" + "w".repeat(40);
    const { number, quote, client } = await as({ userId: owner }, async (q) => {
      const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل ثاني','966511113334','1000000008') returning id", [org])).rows[0].id;
      const quote = (await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id, number", [org, client])).rows[0];
      await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',10000,10000)", [org, quote.id]);
      await q("select public.issue_quote($1, null)", [quote.id]);
      await q("select public.issue_quote_link($1, $2)", [quote.id, hash(T)]);
      return { number: quote.number, quote: quote.id, client };
    });
    const before = await as("service_role", (s) => s<{ v: { quote: { warranty_months: number } } }>("select public.portal_view($1,$2) as v", [number, T]));
    expect(before.rows[0].v.quote.warranty_months).toBe(6);
    await as({ userId: owner }, (q) => q("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, warranty_months) values ($1,$2,1,$3,'gypsum',current_date,10,10000,'draft',0)", [org, quote, client]));
    const after = await as("service_role", (s) => s<{ v: { stage: string; quote: { warranty_months: number } } }>("select public.portal_view($1,$2) as v", [number, T]));
    expect(after.rows[0].v.stage).toBe("quote");
    expect(after.rows[0].v.quote.warranty_months).toBe(0);
  });
});
