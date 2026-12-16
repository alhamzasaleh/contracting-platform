import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";

/*
 * Piece 4c (Abdulaziz's sheet, Dec 2026; display only, no money): the subcontractor's warranty follows the
 * project's — back to back: the contract's months, from the final handover, to the same end as the
 * client's page (private.warranty_end). A contract without a warranty or cancelled says nothing.
 */
let owner: string, buyer: string, scoped: string, field: string, org: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007201");
  buyer = await createUser("966500007202");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org W') as id")).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, buyer]));
  scoped = await createUser("966500007203");
  field = await createUser("966500007204");
  // both permissions, but only the projects given to him (Munira)
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, scoped]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]));
});
afterAll(closePool);

/** an accepted contract with its warranty and an agreement of a new subcontractor on it */
async function project(months: number) {
  const ids = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'خالد العتيبي','966511119999','1099999997') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, warranty_months) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'sent',$4) returning id", [org, quote, client, months])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, contract]);
    const sub = (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,$2,$3) returning id, number", [org, `أبو فهد ${months}-${Math.random().toString(36).slice(2, 6)}`, `96655${Math.floor(1e6 + Math.random() * 8e6)}`])).rows[0];
    return { contract, sub };
  });
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = $1", [ids.contract]));
  const agreement = await as({ userId: owner }, async (q) =>
    (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'أسقف','per_m2',20,100,'weekly',false) returning id", [org, ids.sub.id, ids.contract])).rows[0].id,
  );
  const t = token();
  await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [ids.sub.id, hash(t)]));
  // staff read it (his page no longer says it — Saleh, 16 Dec 2026: not in the agreement he signed yet)
  const view = async () => {
    const r = await as({ userId: owner }, async (q) => (await q<{ months: number; handover_on: string | null; ends_on: string | null }>("select months, handover_on::text, ends_on::text from public.sub_agreement_warranties($1) where agreement_id = $2", [org, agreement])).rows);
    return r[0] ?? null;
  };
  const page = async () => (await as("service_role", async (q) => (await q<{ v: { agreements: Record<string, unknown>[] } }>("select public.subcontractor_portal_view($1,$2) as v", [ids.sub.number, t])).rows[0].v)).agreements[0];
  const handOver = (at: string) => asAdmin((q) => q("update public.project_stages set status = 'confirmed', confirmed_at = $2 where contract_id = $1 and is_final", [ids.contract, at]));
  return { ...ids, agreement, view, page, handOver };
}

describe("his warranty follows the project's", () => {
  it("his own page never says the months before he signs his agreement (Saleh, 16 Dec 2026: «لين تنكتب في اتفاقيته»; piece 5ب)", async () => {
    const p = await project(6);
    await p.handOver("2027-01-14T10:00:00+03:00");
    const page = p.page ? await p.page() : {};
    expect((page as { warranty?: unknown }).warranty ?? null).toBeNull();
  });
  it("before the handover: the months only; after it: from the handover to the client's own end", async () => {
    const p = await project(6);
    expect(await p.view()).toEqual({ months: 6, handover_on: null, ends_on: null });
    // Thursday 14 Jan 2027, Riyadh
    await p.handOver("2027-01-14T10:00:00+03:00");
    expect(await p.view()).toEqual({ months: 6, handover_on: "2027-01-14", ends_on: "2027-07-14" });
    const client = await asAdmin((q) => q<{ e: string }>("select private.warranty_end($1)::text as e", [p.contract]));
    expect(client.rows[0].e).toBe("2027-07-14");
  });
  it("the end of a month as the client's page: 31 Aug 2027 + 6 months = 29 Feb 2028", async () => {
    const p = await project(6);
    await p.handOver("2027-08-31T10:00:00+03:00");
    expect(await p.view()).toEqual({ months: 6, handover_on: "2027-08-31", ends_on: "2028-02-29" });
  });
  it("no warranty: nothing is said", async () => {
    const p = await project(0);
    expect(await p.view()).toBeNull();
  });
  it("staff read it through sub_agreement_warranties (purchases.view + costs.view only)", async () => {
    const p = await project(12);
    const rows = await as({ userId: owner }, async (q) => (await q<{ agreement_id: string; months: number }>("select agreement_id, months from public.sub_agreement_warranties($1)", [org])).rows);
    expect(rows.find((r) => r.agreement_id === p.agreement)?.months).toBe(12);
    const none = await as({ userId: buyer }, async (q) => (await q("select * from public.sub_agreement_warranties($1)", [org])).rows);
    expect(none).toEqual([]);
  });
  it("a cancelled contract: nothing is said, on his page nor to staff (Munira)", async () => {
    const p = await project(6);
    await asAdmin((q) => q("update public.contracts set status = 'cancelled' where id = $1", [p.contract]));
    expect(await p.view()).toBeNull();
    const rows = await as({ userId: owner }, async (q) => (await q<{ agreement_id: string }>("select agreement_id from public.sub_agreement_warranties($1)", [org])).rows);
    expect(rows.find((r) => r.agreement_id === p.agreement)).toBeUndefined();
  });
  it("a member limited to other projects and a field supervisor read none of it (Munira)", async () => {
    const p = await project(6);
    const perms = await as({ userId: scoped }, async (q) => (await q<{ a: boolean; b: boolean }>("select private.has_permission($1,'purchases.view') as a, private.has_permission($1,'costs.view') as b", [org])).rows[0]);
    expect(perms).toEqual({ a: true, b: true });
    const scopedRows = await as({ userId: scoped }, async (q) => (await q<{ agreement_id: string }>("select agreement_id from public.sub_agreement_warranties($1)", [org])).rows);
    expect(scopedRows.find((r) => r.agreement_id === p.agreement)).toBeUndefined();
    const fieldRows = await as({ userId: field }, async (q) => (await q("select * from public.sub_agreement_warranties($1)", [org])).rows);
    expect(fieldRows).toEqual([]);
  });
});
