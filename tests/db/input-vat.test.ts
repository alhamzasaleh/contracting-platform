import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * Purchase VAT (owner, Dec 2026): whether a purchase's VAT is part of its cost is fixed when it is
 * recorded (`purchases.vat_in_cost`) — registering later never changes past projects' cost — and a
 * quarter closed as «حصّلتها» (`input_vat_periods`, only through close / reopen functions) lowers the
 * cost of the projects whose purchases carried that tax as cost.
 */
let owner: string, fin: string, viewer: string, org: string, client: string, contract: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = `tok_${"v".repeat(20)}`;
const SUPPLIER_VAT = "300000000000003";

async function recorded(opts: { vat: number; subtotal: number; date: string; supplierVat?: string | null; contract?: string | null }) {
  return as({ userId: owner }, async (q) => {
    const total = opts.subtotal + opts.vat;
    const p = (await q<{ id: string }>(
      "insert into public.purchases (organization_id, contract_id, supplier_name, supplier_vat, invoice_date, subtotal, vat, total) values ($1,$2,'مورد',$3,$4,$5,$6,$7) returning id",
      [org, opts.contract === undefined ? contract : opts.contract, opts.supplierVat === undefined ? SUPPLIER_VAT : opts.supplierVat, opts.date, opts.subtotal, opts.vat, total],
    )).rows[0];
    await q("insert into public.purchase_lines (organization_id, purchase_id, seq, kind, description, quantity, unit_price, amount) values ($1,$2,1,'expense','نقل',1,$3,$3)", [org, p.id, opts.subtotal]);
    await q("select public.submit_purchase($1)", [p.id]);
    return p.id;
  });
}
const vatInCost = (id: string) => asAdmin((q) => q<{ v: boolean | null }>("select vat_in_cost as v from public.purchases where id = $1", [id])).then((r) => r.rows[0].v);
const materials = () => asAdmin((q) => q<{ m: string }>("select materials as m from private.project_actuals($1)", [contract])).then((r) => Number(r.rows[0].m));
const close = (u: string, period: string, amount: number, on = "2026-11-20") =>
  as({ userId: u }, (q) => q<{ id: string }>("select public.close_input_vat_period($1,$2,$3,$4,null) as id", [org, period, amount, on])).then((r) => r.rows[0].id);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009801");
  fin = await createUser("966500009802");
  viewer = await createUser("966500009803");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q: Q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance'), ($1,$3,'viewer')", [org, fin, viewer]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'أبو فهد','966511119801','1000000008') returning id", [org])).rows[0].id;
    const qt = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'interior') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}','{\"workTypes\":[]}',10000,0,0,10000)", [org, qt]);
    await q("select public.issue_quote($1, current_date + 7)", [qt]);
    await q("select public.issue_quote_link($1,$2)", [qt, hash(tok)]);
    const c = (await q<{ r: { id: string; number: string } }>("select public.create_contract($1, current_date, 20, 6, null, $2::jsonb) as r", [qt, JSON.stringify([{ label: "الأولى", percent: 100, due_event: "signing" }])])).rows[0].r;
    contract = c.id;
    await q("update public.contracts set status = 'sent' where id = $1", [c.id]);
  });
  const number = await asAdmin((q) => q<{ n: string }>("select number as n from public.contracts where id = $1", [contract])).then((r) => r.rows[0].n);
  await as("service_role", (q) => q("select public.portal_accept($1,$2,'أبو فهد',null,'1.1.1.1','ua')", [number, tok]));
});
afterAll(closePool);

describe("whether VAT is cost is fixed when the purchase is recorded", () => {
  it("without a VAT number: part of the cost; registering later doesn't change it; users can't set it", async () => {
    const before = await recorded({ vat: 150, subtotal: 1000, date: "2026-07-15" });
    expect(await vatInCost(before)).toBe(true);
    expect(await materials()).toBe(1150);
    await as({ userId: owner }, (q) => q("update public.organizations set vat_number = '311111111111113' where id = $1", [org]));
    // the old purchase keeps its tax as cost
    expect(await materials()).toBe(1150);
    const after = await recorded({ vat: 30, subtotal: 200, date: "2026-07-20" });
    expect(await vatInCost(after)).toBe(false);
    expect(await materials()).toBe(1350);
    await as({ userId: owner }, (q) => q("update public.organizations set vat_number = null where id = $1", [org]));
    // a user can't write it
    const d = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.purchases (organization_id, supplier_name, subtotal, vat, total, vat_in_cost) values ($1,'x',10,0,10,true) returning id", [org])).rows[0].id);
    expect(await vatInCost(d)).toBeNull();
  });
});

describe("closing a quarter", () => {
  it("finance.manage closes an ended quarter with what came back; expected = the claimable tax then; the projects' cost goes down by the share carried as cost", async () => {
    // no supplier VAT number: not claimable, not in the expected
    await recorded({ vat: 60, subtotal: 400, date: "2026-08-01", supplierVat: null });
    await expectDenied(close(viewer, "2026-07-01", 100), /not allowed/);
    await expectDenied(close(fin, "2026-08-01", 100), /quarter/);
    await expectDenied(close(fin, "2026-10-01", 100), /quarter/);
    await expectDenied(close(fin, "2026-07-01", 999), /more than/);
    const id = await close(fin, "2026-07-01", 180);
    const row = await asAdmin((q) => q<{ expected: string; recovered: string }>("select expected, recovered from public.input_vat_periods where id = $1", [id])).then((r) => r.rows[0]);
    expect([Number(row.expected), Number(row.recovered)]).toEqual([180, 180]);
    // 150 of it was carried as cost → the project's cost goes down by 150 (the 30 after registration never was a cost)
    expect(await materials()).toBe(1350 + 460 - 150);
    await expectDenied(close(fin, "2026-07-01", 10), /closed/);
  });

  it("reading: finance.view / costs.view; nobody writes directly; reopening puts the cost back", async () => {
    expect((await as({ userId: viewer }, (q) => q("select 1 from public.input_vat_periods"))).rowCount).toBe(0);
    expect((await as({ userId: fin }, (q) => q("select 1 from public.input_vat_periods"))).rowCount).toBe(1);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.input_vat_periods (organization_id, period, expected, recovered, recovered_on) values ($1,'2026-04-01',1,1,'2026-11-01')", [org])), /permission denied|row-level/);
    const id = await asAdmin((q) => q<{ id: string }>("select id from public.input_vat_periods limit 1")).then((r) => r.rows[0].id);
    await expectDenied(as({ userId: viewer }, (q) => q("select public.reopen_input_vat_period($1)", [id])), /not allowed/);
    await as({ userId: fin }, (q) => q("select public.reopen_input_vat_period($1)", [id]));
    expect(await materials()).toBe(1350 + 460);
  });
});

describe("review fixes", () => {
  it("material moved out of the project takes its share of the recovered tax with it (never deducted twice)", async () => {
    const item = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.inventory_items (organization_id, name, unit, is_general) values ($1,'لوح','board',true) returning id", [org])).rows[0].id);
    await as({ userId: owner }, async (q) => {
      const p = (await q<{ id: string }>(
        "insert into public.purchases (organization_id, contract_id, supplier_name, supplier_vat, invoice_date, subtotal, vat, total) values ($1,$2,'مورد',$3,'2026-04-10',1000,150,1150) returning id",
        [org, contract, SUPPLIER_VAT],
      )).rows[0];
      await q("insert into public.purchase_lines (organization_id, purchase_id, seq, kind, item_id, description, quantity, unit_price, amount) values ($1,$2,1,'material',$3,'لوح',10,100,1000)", [org, p.id, item]);
      await q("select public.submit_purchase($1)", [p.id]);
      // 6 of the 10 boards go back to general stock (with their tax in the cost)
      await q("select public.move_stock($1, 6, $2, null)", [item, contract]);
    });
    const before = await materials();
    await close(fin, "2026-04-01", 150);
    // only the 4 boards still on the project: 150 × 4/10
    expect(Math.round((before - (await materials())) * 100) / 100).toBe(60);
    const rows = await as({ userId: fin }, (q) => q<{ contract_id: string; amount: string }>("select * from public.project_vat_recovered($1)", [org]));
    expect(rows.rows.map((r) => [r.contract_id, Number(r.amount)])).toEqual([[contract, 60]]);
    await expectDenied(as({ userId: viewer }, (q) => q("select * from public.project_vat_recovered($1)", [org])), /not allowed/);
  });

  it("the recovered amount enters the bank on its day", async () => {
    const m = await as({ userId: fin }, (q) => q<{ day: string; account: string; amount: string; kind: string }>("select day::text, account, amount, kind from public.cash_movements($1, '2026-01-01') where kind = 'vat_refund'", [org]));
    expect(m.rows.map((r) => [r.day, r.account, Number(r.amount)])).toEqual([["2026-11-20", "bank", 150]]);
  });

  it("only someone who sees every project closes or reopens; the day can't be before the quarter ends", async () => {
    const scoped = await createUser("966500009804");
    await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, scoped]));
    await expectDenied(close(scoped, "2026-01-01", 0), /every project/);
    const id = await asAdmin((q) => q<{ id: string }>("select id from public.input_vat_periods where period = '2026-04-01'")).then((r) => r.rows[0].id);
    await expectDenied(as({ userId: scoped }, (q) => q("select public.reopen_input_vat_period($1)", [id])), /every project/);
    await expectDenied(close(fin, "2026-01-01", 0, "2026-03-15"), /invalid input/);
  });
});
