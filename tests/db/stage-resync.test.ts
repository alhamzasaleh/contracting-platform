import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Owner, Dec 2026: «غيّرت المراحل لكن ما تظهر» — a project's stages are copied from the
 * service's stages once, when the client accepts. A project where nothing has started can take
 * the service's current stages («تحديث المراحل من إعدادات الخدمة»); once work started it keeps its own.
 */
let owner: string, viewer: string, outsider: string, restricted: string;
let org: string, contract: string, serviceId: string;
const year = new Date().getFullYear();
const TOKEN = "tok_" + "r".repeat(40);
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

type Row = { name: string; seq: number; is_final: boolean; payment_event: string | null; addendum_id: string | null };
const stages = () =>
  asAdmin(async (q) => (await q<Row>("select name, seq, is_final, payment_event, addendum_id from public.project_stages where contract_id = $1 order by seq", [contract])).rows);
const sync = (who: string) => as({ userId: who }, async (q) => (await q<{ s: { template: string[]; differs: boolean; started: boolean; lost_payments: unknown[]; open_notes: string[] } }>("select public.project_stage_sync($1) as s", [contract])).rows[0].s);
const resync = (who: string) => as({ userId: who }, async (q) => (await q<{ n: number }>("select public.resync_project_stages($1) as n", [contract])).rows[0].n);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500004101");
  viewer = await createUser("966500004102");
  outsider = await createUser("966500004103");
  restricted = await createUser("966500004104");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]));
  // a supervisor who sees only the projects assigned to him (none)
  await asAdmin((q) => q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'supervisor','assigned')", [org, restricted]));
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  await as({ userId: outsider }, (q) => q("select public.create_organization('Org B')"));
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    await q("select public.seed_starter_catalogue($1)", [org]);
    serviceId = (await q<{ id: string }>("select id from public.services where organization_id = $1 and code = 'exterior-paint'", [org])).rows[0].id;
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name, id_number) values ($1,'966500008866','عميل','1000000008') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'exterior') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'exterior',current_date,10,1000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'توقيع',40,400,'signing'),($1,$2,2,'بعد الأساس',20,200,'primer_done'),($1,$2,3,'التسليم',40,400,'handover')", [org, contract]);
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')", [org, contract, hash(TOKEN)]);
  });
  await as("service_role", (q) => q("select public.portal_accept($1,$2,'محمد',null,'1.1.1.1','x')", [`C-${year}-001`, TOKEN]));
});
afterAll(closePool);

describe("the project page knows when the service's stages changed", () => {
  it("right after acceptance the stages match the service's", async () => {
    const s = await sync(viewer);
    expect(s.differs).toBe(false);
    expect(s.started).toBe(false);
    expect(s.template).toEqual((await stages()).map((x) => x.name));
  });

  it("changing the service's stages doesn't touch the project, but it says they differ", async () => {
    const before = await stages();
    await as({ userId: owner }, async (q) => {
      await q("delete from public.service_stages where service_id = $1", [serviceId]);
      await q(
        "insert into public.service_stages (organization_id, service_id, sort_order, kind, name_ar) values ($1,$2,1,'prep','حماية الأرضيات'),($1,$2,2,'work','المعجون'),($1,$2,3,'work','طبقة الأساس'),($1,$2,4,'work','الدهان النهائي'),($1,$2,5,'handover','التسليم النهائي')",
        [org, serviceId],
      );
    });
    expect(await stages()).toEqual(before);
    const s = await sync(viewer);
    expect(s.differs).toBe(true);
    expect(s.template).toEqual(["حماية الأرضيات", "المعجون", "طبقة الأساس", "الدهان النهائي", "التسليم النهائي"]);
  });
});

describe("«تحديث المراحل من إعدادات الخدمة»", () => {
  it("needs projects.manage and the project", async () => {
    await expectDenied(resync(viewer), /not allowed/);
    await expectDenied(resync(restricted), /not allowed/);
    await expectDenied(resync(outsider), /not allowed/);
    await expectDenied(sync(restricted), /not allowed/);
    await expectDenied(sync(outsider), /not allowed/);
  });

  it("replaces the stages with the service's, the last one the final handover, additional works kept before it", async () => {
    // an accepted additional work's stage sits before the final handover
    const ad = await asAdmin(async (q) => {
      const id = (await q<{ id: string }>("insert into public.addenda (organization_id, contract_id, title, description, amount, total) values ($1,$2,'مظلة','مظلة خارجية',100,100) returning id", [org, contract])).rows[0].id;
      const max = (await q<{ m: number }>("select max(seq) as m from public.project_stages where contract_id = $1", [contract])).rows[0].m;
      await q("update public.project_stages set seq = $2 + 1 where contract_id = $1 and seq = $2", [contract, max]);
      await q("insert into public.project_stages (organization_id, contract_id, seq, name, addendum_id) values ($1,$2,$3,'AD — مظلة',$4)", [org, contract, max, id]);
      return id;
    });
    expect(await resync(owner)).toBe(6);
    const rows = await stages();
    expect(rows.map((r) => r.name)).toEqual(["حماية الأرضيات", "المعجون", "طبقة الأساس", "الدهان النهائي", "AD — مظلة", "التسليم النهائي"]);
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rows.filter((r) => r.is_final).map((r) => r.name)).toEqual(["التسليم النهائي"]);
    expect(rows.find((r) => r.name === "طبقة الأساس")!.payment_event).toBe("primer_done");
    expect(rows.at(-1)!.payment_event).toBe("handover");
    expect(rows.find((r) => r.addendum_id)!.addendum_id).toBe(ad);
    expect((await sync(viewer)).differs).toBe(false);
  });

  it("warns when a stage payment would lose its stage (asked by hand after the update)", async () => {
    expect((await sync(viewer)).lost_payments).toEqual([]);
    await as({ userId: owner }, (q) => q("update public.service_stages set name_ar = 'البرايمر' where service_id = $1 and name_ar = 'طبقة الأساس'", [serviceId]));
    const s = await sync(viewer);
    expect(s.differs).toBe(true);
    expect(s.lost_payments).toEqual([{ seq: 2, label: "بعد الأساس", due_event: "primer_done" }]);
    await as({ userId: owner }, (q) => q("update public.service_stages set name_ar = 'طبقة الأساس' where service_id = $1 and name_ar = 'البرايمر'", [serviceId]));
  });

  it("a client's note on a stage follows the new stage of the same name, else stays as a general note", async () => {
    const ids = await asAdmin(async (q) => (await q<{ id: string; name: string }>("select id, name from public.project_stages where contract_id = $1 order by seq", [contract])).rows);
    const kept = ids.find((r) => r.name === "المعجون")!;
    const gone = ids.find((r) => r.name === "الدهان النهائي")!;
    const note = (stage: string) => asAdmin(async (q) => (await q<{ id: string }>("insert into public.client_notes (organization_id, contract_id, stage_id, body) values ($1,$2,$3,'ملاحظة') returning id", [org, contract, stage])).rows[0].id);
    const [n1, n2] = [await note(kept.id), await note(gone.id)];
    await as({ userId: owner }, (q) => q("update public.service_stages set name_ar = 'الدهان النهائي طبقتين' where service_id = $1 and name_ar = 'الدهان النهائي'", [serviceId]));
    // an open remark on a stage the new list doesn't have: answer it first (it would lose its stage
    // and stop holding back that stage's «taken as received»)
    expect((await sync(viewer)).open_notes).toEqual(["الدهان النهائي"]);
    await expectDenied(resync(owner), /client notes open/);
    await asAdmin((q) => q("update public.client_notes set status = 'resolved' where id = $1", [n2]));
    expect((await sync(viewer)).open_notes).toEqual([]);
    await resync(owner);
    const stageOf = (id: string) => asAdmin(async (q) => (await q<{ name: string | null }>("select s.name from public.client_notes n left join public.project_stages s on s.id = n.stage_id where n.id = $1", [id])).rows[0].name);
    expect(await stageOf(n1)).toBe("المعجون");
    expect(await stageOf(n2)).toBeNull();
    await as({ userId: owner }, (q) => q("update public.service_stages set name_ar = 'الدهان النهائي' where service_id = $1 and name_ar = 'الدهان النهائي طبقتين'", [serviceId]));
    await resync(owner);
  });

  it("the client's page opened before the update can't put a note on a stage that's gone", async () => {
    const gone = "00000000-0000-4000-8000-000000000001";
    await expectDenied(as("service_role", (q) => q("select public.portal_add_note($1,$2,$3,'ملاحظة',null)", [`C-${year}-001`, TOKEN, gone])), /stages changed/);
    const live = await asAdmin(async (q) => (await q<{ id: string }>("select id from public.project_stages where contract_id = $1 and seq = 1", [contract])).rows[0].id);
    const id = await as("service_role", async (q) => (await q<{ id: string }>("select public.portal_add_note($1,$2,$3,'ملاحظة',null) as id", [`C-${year}-001`, TOKEN, live])).rows[0].id);
    expect(id).toBeTruthy();
    await asAdmin((q) => q("delete from public.client_notes where id = $1", [id]));
  });

  it("a change of the payment a stage carries counts as a difference (same names)", async () => {
    expect((await sync(viewer)).differs).toBe(false);
    await as({ userId: owner }, (q) => q("update public.service_stages set kind = 'handover' where service_id = $1 and name_ar = 'المعجون'", [serviceId]));
    expect((await sync(viewer)).differs).toBe(true);
    await as({ userId: owner }, (q) => q("update public.service_stages set kind = 'work' where service_id = $1 and name_ar = 'المعجون'", [serviceId]));
    expect((await sync(viewer)).differs).toBe(false);
  });

  it("is in the audit log", async () => {
    const n = await asAdmin(async (q) => (await q<{ n: number }>("select count(*)::int as n from public.audit_log where table_name = 'project_stages' and action = 'delete'")).rows[0].n);
    expect(n).toBeGreaterThan(0);
  });

  it("is refused once work started (progress on a stage)", async () => {
    const first = await asAdmin(async (q) => (await q<{ id: string }>("select id from public.project_stages where contract_id = $1 and seq = 1", [contract])).rows[0].id);
    await as({ userId: owner }, (q) => q("insert into public.progress_updates (organization_id, contract_id, stage_id, progress) values ($1,$2,$3,0)", [org, contract, first]));
    expect((await sync(viewer)).started).toBe(true);
    await expectDenied(resync(owner), /work started/);
    await asAdmin((q) => q("delete from public.progress_updates where contract_id = $1", [contract]));
    await as({ userId: owner }, (q) => q("update public.project_stages set progress = 10, status = 'in_progress' where id = $1", [first]));
    await expectDenied(resync(owner), /work started/);
  });
});
