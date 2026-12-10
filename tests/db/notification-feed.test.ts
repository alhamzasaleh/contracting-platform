import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * The bell names the project next to its number in one call (owner, Dec 2026: «اصلحها»), and the
 * same as push / WhatsApp: `notification_feed` reads the title of the contract / quote a notification
 * names — only the caller's own notifications, only his organization's documents.
 */
let owner: string, other: string, org: string, org2: string, contract: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009501");
  other = await createUser("966500009502");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org N') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  org2 = await as({ userId: other }, async (q) => (await q<{ id: string }>("select public.create_organization('Org M') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  const make = (u: string, o: string, title: string) => as({ userId: u }, async (q) => {
    const cl = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'خالد','966549770001') returning id", [o])).rows[0].id;
    const s = (await q<{ id: string }>("insert into public.surveys (organization_id, client_id, title) values ($1,$2,$3) returning id", [o, cl, title])).rows[0].id;
    return (await q<{ number: string }>("insert into public.quotes (organization_id, client_id, service, survey_id) values ($1,$2,'gypsum',$3) returning number", [o, cl, s])).rows[0].number;
  });
  contract = await make(owner, org, "فلة الدكتور خالد");
  await make(other, org2, "مشروع منظمة ثانية"); // the same number in another organization
});
afterAll(closePool);

describe("notification_feed", () => {
  it("gives the caller's own notifications with the project's name", async () => {
    await asAdmin(async (q) => {
      await q("insert into public.notifications (organization_id, user_id, kind, params) values ($1,$2,'quote_accepted',$3::jsonb)", [org, owner, JSON.stringify({ number: contract, name: "خالد" })]);
      await q("insert into public.notifications (organization_id, user_id, kind, params) values ($1,$2,'maintenance_request',$3::jsonb)", [org, owner, JSON.stringify({ number: "MR-2026-001", contract, body: "x" })]);
      await q("insert into public.notifications (organization_id, user_id, kind, params) values ($1,$2,'price_stale',$3::jsonb)", [org, owner, JSON.stringify({ count: 1, days: 90 })]);
      await q("insert into public.notifications (organization_id, user_id, kind, params) values ($1,$2,'quote_accepted',$3::jsonb)", [org2, other, JSON.stringify({ number: contract, name: "x" })]);
    });
    const rows = await as({ userId: owner }, (q) => q<{ kind: string; project: string | null; unread: number }>("select kind, project, unread from public.notification_feed($1, 20)", [org])).then((r) => r.rows);
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.project === "فلة الدكتور خالد").map((r) => r.kind).sort()).toEqual(["maintenance_request", "quote_accepted"]);
    expect(rows.find((r) => r.kind === "price_stale")?.project).toBeNull();
    expect(rows.every((r) => Number(r.unread) === 3)).toBe(true);
    // the other organization's user sees his own, with his own organization's name
    const mine = await as({ userId: other }, (q) => q<{ project: string | null }>("select project from public.notification_feed($1, 20)", [org2])).then((r) => r.rows);
    expect(mine.map((r) => r.project)).toEqual(["مشروع منظمة ثانية"]);
    // nobody reads another organization's feed
    expect((await as({ userId: other }, (q) => q("select * from public.notification_feed($1, 20)", [org]))).rows).toHaveLength(0);
    await expectDenied(as("anon", (q) => q("select * from public.notification_feed($1, 20)", [org])));
  });

  it("additional works and purchases name their contract's project; push / WhatsApp read the same", async () => {
    const { c, ad, po, cl } = await asAdmin(async (q) => {
      await q("set local session_replication_role = replica"); // fixture rows without the contract workflow
      const cl = (await q<{ id: string }>("select id from public.clients where organization_id = $1 limit 1", [org])).rows[0].id;
      const qt = (await q<{ id: string }>("select id from public.quotes where organization_id = $1 limit 1", [org])).rows[0].id;
      const c = (await q<{ id: string }>("insert into public.contracts (organization_id, number, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, title) values ($1,'C-2026-077',$3,1,$2,'gypsum',current_date,10,1000,'accepted','مجلس السهلي') returning id", [org, cl, qt])).rows[0].id;
      await q("insert into public.addenda (organization_id, number, contract_id, title, description, amount, total) values ($1,'AD-2026-077',$2,'أعمال','أعمال إضافية',100,100)", [org, c]);
      await q("insert into public.purchases (organization_id, number, contract_id) values ($1,'PO-2026-077',$2)", [org, c]);
      return { c, ad: "AD-2026-077", po: "PO-2026-077", cl };
    });
    expect(c && cl).toBeTruthy();
    const ids = await asAdmin(async (q) => {
      const out: string[] = [];
      for (const params of [{ number: ad, title: "أعمال" }, { kind: "purchase_limit", number: po }, { number: "R-2026-001" }])
        out.push((await q<{ id: string }>("insert into public.notifications (organization_id, user_id, kind, params) values ($1,$2,$3,$4::jsonb) returning id", [org, owner, "number" in params && String(params.number).startsWith("AD-") ? "addendum_accepted" : "approval", JSON.stringify(params)])).rows[0].id);
      return out;
    });
    const of = (id: string) => as("service_role", (q) => q<{ p: string | null }>("select public.notification_project_of($1) as p", [id])).then((r) => r.rows[0].p);
    expect(await of(ids[0])).toBe("مجلس السهلي");
    expect(await of(ids[1])).toBe("مجلس السهلي");
    expect(await of(ids[2])).toBeNull();
    await expectDenied(as({ userId: owner }, (q) => q("select public.notification_project_of($1)", [ids[0]])));
  });

  it("only for a member who may see it now: project access and the page's permission", async () => {
    const sup = await createUser("966500009503");
    await asAdmin((q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'supervisor','assigned')", [org, sup]));
    const c = (await asAdmin((q) => q<{ id: string }>("select id from public.contracts where organization_id = $1 and number = 'C-2026-077'", [org]))).rows[0].id;
    const ids = await asAdmin(async (q) => {
      const out: string[] = [];
      for (const [kind, params] of [["payment_late", { number: "C-2026-077" }], ["approval", { number: "PO-2026-077" }], ["quote_accepted", { number: contract }]] as const)
        out.push((await q<{ id: string }>("insert into public.notifications (organization_id, user_id, kind, params) values ($1,$2,$3,$4::jsonb) returning id", [org, sup, kind, JSON.stringify(params)])).rows[0].id);
      return out;
    });
    const feed = () => as({ userId: sup }, (q) => q<{ kind: string; project: string | null }>("select kind, project from public.notification_feed($1, 20)", [org])).then((r) => r.rows);
    const of = (id: string) => as("service_role", (q) => q<{ p: string | null }>("select public.notification_project_of($1) as p", [id])).then((r) => r.rows[0].p);
    // not one of his projects: the contract's name stays hidden on every channel; the quote (quotes.view) shows
    expect((await feed()).filter((r) => r.project).map((r) => r.kind)).toEqual(["quote_accepted"]);
    expect(await of(ids[0])).toBeNull();
    // given the project: shown
    await asAdmin((q) => q("insert into public.project_members (organization_id, contract_id, user_id) values ($1,$2,$3)", [org, c, sup]));
    expect((await feed()).filter((r) => r.project === "مجلس السهلي").map((r) => r.kind).sort()).toEqual(["approval", "payment_late"]);
    expect(await of(ids[0])).toBe("مجلس السهلي");
    // without quotes.view, finance.view and projects.view: numbers only
    await asAdmin((q) => q("update public.memberships set permission_overrides = '{\"deny\":[\"quotes.view\",\"finance.view\",\"projects.view\"]}' where organization_id = $1 and user_id = $2", [org, sup]));
    expect((await feed()).every((r) => r.project === null)).toBe(true);
    expect(await of(ids[2])).toBeNull();
  });
});
