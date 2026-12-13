import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Saving a subcontractor's quote into a service's items (owner, Dec 2026): one locked
 * transaction; a plan made on a list that changed meanwhile is refused, so two saves at once
 * never add the same item twice; the user's own RLS applies.
 */
let owner: string, viewer: string, org: string, service: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009401");
  viewer = await createUser("966500009402");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    service = (await q<{ id: string }>("insert into public.services (organization_id, code, name_ar, pricing) values ($1,'cctv-b1','كاميرات','items') returning id", [org])).rows[0].id;
    await q("insert into public.service_items (organization_id, service_id, name, unit, cost, sort_order) values ($1,$2,'جهاز تسجيل 8 قنوات','pcs',650,4)", [org, service]);
  });
});
afterAll(closePool);

const apply = (user: string, seen: number, ops: unknown[]) =>
  as({ userId: user }, (q) => q<{ r: { added: number; updated: number } }>("select public.apply_service_items($1,$2,$3::jsonb) as r", [service, seen, JSON.stringify(ops)]));

describe("apply_service_items", () => {
  it("updates the cost (model / brand only where empty, never the name) and adds new items after the last", async () => {
    const { rows: [nvr] } = await as({ userId: owner }, (q) => q<{ id: string }>("select id from public.service_items where service_id = $1", [service]));
    const r = await apply(owner, 1, [
      { id: nvr.id, cost: 690, model: "DS-7608NXI-K1", brand: "Hikvision" },
      { name: "سويتش 8 منافذ", model: "DS-3E0510P", brand: null, unit: "pcs", cost: 320 },
    ]);
    expect(r.rows[0].r).toEqual({ added: 1, updated: 1 });
    const items = await as({ userId: owner }, (q) => q("select name, model, brand, cost, sort_order from public.service_items where service_id = $1 order by sort_order", [service]));
    expect(items.rows).toEqual([
      { name: "جهاز تسجيل 8 قنوات", model: "DS-7608NXI-K1", brand: "Hikvision", cost: "690.0000", sort_order: 4 },
      { name: "سويتش 8 منافذ", model: "DS-3E0510P", brand: null, cost: "320.0000", sort_order: 5 },
    ]);
    // a later update never overwrites the model already there
    await apply(owner, 2, [{ id: nvr.id, cost: 700, model: "OTHER" }]);
    expect((await as({ userId: owner }, (q) => q("select model, cost from public.service_items where id = $1", [nvr.id]))).rows[0]).toEqual({ model: "DS-7608NXI-K1", cost: "700.0000" });
  });

  it("keeps whether the subcontractor adds VAT: a new line's mark, an update's mark, and the saved one when not said", async () => {
    await apply(owner, 2, [{ name: "كاميرا خارجية", unit: "pcs", cost: 185.2174, sub_vat: true }]);
    const cam = (await as({ userId: owner }, (q) => q<{ id: string; sub_vat: boolean; cost: string }>("select id, sub_vat, cost from public.service_items where name = 'كاميرا خارجية'"))).rows[0];
    expect(cam).toMatchObject({ sub_vat: true, cost: "185.2174" });
    await apply(owner, 3, [{ id: cam.id, cost: 185.2174 }]);
    expect((await as({ userId: owner }, (q) => q("select sub_vat from public.service_items where id = $1", [cam.id]))).rows[0]).toEqual({ sub_vat: true });
    await apply(owner, 3, [{ id: cam.id, cost: 185.2174, sub_vat: false }]);
    expect((await as({ userId: owner }, (q) => q("select sub_vat from public.service_items where id = $1", [cam.id]))).rows[0]).toEqual({ sub_vat: false });
    await as({ userId: owner }, (q) => q("delete from public.service_items where id = $1", [cam.id]));
  });

  it("a plan made before another save is refused (no item added twice)", async () => {
    // both tabs planned on 2 items; the first adds the router, the second is stale
    await apply(owner, 2, [{ name: "راوتر", unit: "pcs", cost: 400 }]);
    await expectDenied(apply(owner, 2, [{ name: "راوتر", unit: "pcs", cost: 400 }]), /items changed/);
    expect((await as({ userId: owner }, (q) => q("select count(*)::int as n from public.service_items where name = 'راوتر'"))).rows[0]).toEqual({ n: 1 });
  });

  it("the user's own RLS applies: a member without costs.view can't write, nor another organization", async () => {
    await expectDenied(apply(viewer, 0, [{ name: "كيبل", unit: "m", cost: 3 }]), /not allowed|row-level security/);
    const outsider = await createUser("966500009403");
    await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
    await as({ userId: outsider }, (q) => q("select public.create_organization('Org B')"));
    await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
    await expectDenied(apply(outsider, 0, [{ name: "كيبل", unit: "m", cost: 3 }]), /not allowed/);
    expect((await as({ userId: owner }, (q) => q("select count(*)::int as n from public.service_items where name = 'كيبل'"))).rows[0]).toEqual({ n: 0 });
  });
});
