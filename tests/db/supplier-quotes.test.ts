import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Supplier prices, batch 3 (owner, Nov 2026): prices read from a supplier's quote keep their
 * validity and document, and the supplier's own names for our packs are remembered (costs.view).
 */
let owner: string, viewer: string, ownerB: string, org: string, orgB: string;
let product: string, pack: string, packB: string, sup: string;
const ins = (sql: string, params: unknown[], user = owner) => as({ userId: user }, (q) => q(sql, params));

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009501");
  viewer = await createUser("966500009502");
  ownerB = await createUser("966500009503");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  orgB = await as({ userId: ownerB }, async (q) => (await q<{ id: string }>("select public.create_organization('Org B') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    const line = (await q<{ id: string }>("insert into public.equivalence_groups (organization_id, role, name, category, purchase_unit, coverage_per_unit) values ($1,'wall_finish','دهان','finish_paint','L',8) returning id", [org])).rows[0].id;
    product = (await q<{ id: string }>("insert into public.products (organization_id, equivalence_group_id, name, category, purchase_unit) values ($1,$2,'دهان','finish_paint','L') returning id", [org, line])).rows[0].id;
    pack = (await q<{ id: string }>("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,18) returning id", [org, product])).rows[0].id;
    sup = (await q<{ id: string }>("insert into public.suppliers (organization_id, name, vat_number) values ($1,'مورد','300000000000013') returning id", [org])).rows[0].id;
  });
  packB = await as({ userId: ownerB }, async (q) => {
    const p = (await q<{ id: string }>("insert into public.products (organization_id, name, category, purchase_unit) values ($1,'دهان ثاني','finish_paint','L') returning id", [orgB])).rows[0].id;
    return (await q<{ id: string }>("insert into public.product_packs (organization_id, product_id, size) values ($1,$2,18) returning id", [orgB, p])).rows[0].id;
  });
});
afterAll(closePool);

describe("prices from a supplier's quote", () => {
  it("keep their validity and document; the current-price view shows them", async () => {
    const path = `${org}/00000000-0000-4000-8000-000000000001.pdf`;
    await ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, document_path, valid_until) values ($1,$2,$3,$4,170,'supplier_quote',$5,current_date + 30)", [org, product, pack, sup, path]);
    const r = await as({ userId: owner }, (q) => q<{ valid_until: string | null; document_path: string }>("select valid_until::text, document_path from public.product_current_prices where pack_id = $1", [pack]));
    expect(r.rows[0].document_path).toBe(path);
    expect(r.rows[0].valid_until).not.toBeNull();
  });

  it("a quote names its supplier; validity only on a quote and not before its date; the document in our folder", async () => {
    await expectDenied(ins("insert into public.product_prices (organization_id, product_id, pack_id, unit_price, source_kind) values ($1,$2,$3,10,'supplier_quote')", [org, product, pack]), /names its supplier/);
    await expectDenied(ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, valid_until) values ($1,$2,$3,$4,10,current_date + 5)", [org, product, pack, sup]), /valid_until/);
    await expectDenied(ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, valid_until) values ($1,$2,$3,$4,10,'supplier_quote',current_date - 1)", [org, product, pack, sup]), /valid_until/);
    await expectDenied(ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, document_path) values ($1,$2,$3,$4,10,'supplier_quote',$5)", [org, product, pack, sup, `${orgB}/00000000-0000-4000-8000-000000000001.pdf`]), /bad document path/);
    await expectDenied(ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, document_path) values ($1,$2,$3,$4,10,'supplier_quote',$5)", [org, product, pack, sup, `${org}/../x.pdf`]), /bad document path/);
  });

  it("an already-expired quote raises no price alert", async () => {
    await asAdmin((q) => q("delete from public.notifications"));
    // a new supplier's first price, far below the usual 170 → «cheaper than usual» — unless his quote has ended
    const sup2 = (await ins("insert into public.suppliers (organization_id, name, vat_number) values ($1,'مورد ثاني','300000000000023') returning id", [org])).rows[0].id as string;
    await ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, effective_from, valid_until) values ($1,$2,$3,$4,90,'supplier_quote',current_date - 40, current_date - 30)", [org, product, pack, sup2]);
    expect((await asAdmin((q) => q("select kind from public.notifications"))).rows).toEqual([]);
    // the same price still valid does alert (the rule above is what stopped it)
    await ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, effective_from, valid_until) values ($1,$2,$3,$4,90,'supplier_quote',current_date, current_date + 10)", [org, product, pack, sup2]);
    expect((await asAdmin((q) => q<{ kind: string }>("select distinct kind from public.notifications"))).rows.map((r) => r.kind)).toEqual(["price_drop"]);
    await asAdmin((q) => q("delete from public.product_prices where supplier_id = $1", [sup2]));
  });

  it("an expired quote counts in the monthly old-prices reminder", async () => {
    await asAdmin((q) => q("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, effective_from, valid_until) values ($1,$2,$3,$4,175,'supplier_quote',current_date - 20, current_date - 1)", [org, product, pack, sup]));
    // the newest price in force is still the one above (dated today) — not expired
    await as({ userId: owner }, (q) => asServer(q, "select public.run_price_reminders()"));
    expect((await asAdmin((q) => q("select 1 from public.notifications where kind = 'price_stale'"))).rows).toHaveLength(0);
    await asAdmin((q) => q("delete from public.product_prices where pack_id = $1 and effective_from = current_date", [pack]));
    await as({ userId: owner }, (q) => asServer(q, "select public.run_price_reminders()"));
    expect((await asAdmin((q) => q("select params from public.notifications where kind = 'price_stale' and user_id = $1", [owner]))).rows).toHaveLength(1);
  });
});

describe("the supplier's own names for our packs", () => {
  it("costs.view reads them, catalogue.manage + costs.view write them, one per name and supplier", async () => {
    await ins("insert into public.supplier_aliases (organization_id, supplier_id, alias, alias_key, pack_id) values ($1,$2,'جوتن فينو 18','جوتنفينو18',$3)", [org, sup, pack]);
    await expectDenied(ins("insert into public.supplier_aliases (organization_id, supplier_id, alias, alias_key, pack_id) values ($1,$2,'جوتن فينو 18 ','جوتنفينو18',$3)", [org, sup, pack]), /duplicate|unique/);
    expect((await as({ userId: viewer }, (q) => q("select * from public.supplier_aliases"))).rows).toEqual([]);
    await expectDenied(ins("insert into public.supplier_aliases (organization_id, supplier_id, alias, alias_key, pack_id) values ($1,$2,'x','x',$3)", [org, sup, pack], viewer));
    // another organization's pack is refused
    await expectDenied(ins("insert into public.supplier_aliases (organization_id, supplier_id, alias, alias_key, pack_id) values ($1,$2,'y','y',$3)", [org, sup, packB]));
    // one price per quote file and pack
    const path = `${org}/00000000-0000-4000-8000-000000000009.pdf`;
    await ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, document_path) values ($1,$2,$3,$4,170,'supplier_quote',$5)", [org, product, pack, sup, path]);
    await expectDenied(ins("insert into public.product_prices (organization_id, product_id, pack_id, supplier_id, unit_price, source_kind, document_path) values ($1,$2,$3,$4,171,'supplier_quote',$5)", [org, product, pack, sup, path]), /duplicate|unique/);
    const audit = await asAdmin((q) => q<{ n: number }>("select count(*)::int n from public.audit_log where table_name = 'supplier_aliases'"));
    expect(audit.rows[0].n).toBe(1);
  });
});
