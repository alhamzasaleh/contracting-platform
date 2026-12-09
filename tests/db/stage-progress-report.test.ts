import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";

/**
 * Owner, Dec 2026: a 50 % report sent with «إرسال للعميل» handed the stage over — the client was
 * told «انتهينا من المرحلة، أكّد الاستلام». A progress report is not a handover: only a stage at
 * 100 % goes to the client to confirm; a report on an unfinished stage shows on his page and sends
 * «تحديث على مراحل العمل» (at most once per stage a day), with no deadline.
 */
let owner: string;
let org: string, contract: string;
let stage: string;
const year = new Date().getFullYear();
const TOKEN = "tok_" + "r".repeat(40);
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const msgs = (kind: string) =>
  asAdmin(async (q) => (await q<{ params: Record<string, unknown> }>("select params from public.client_messages where organization_id = $1 and kind = $2", [org, kind])).rows);
const row = () =>
  asAdmin(async (q) => (await q<{ status: string; progress: number; report: string | null; report_sent_at: string | null; sent_at: string | null; deemed_at: string | null }>("select status, progress, report, report_sent_at, sent_at, deemed_at from public.project_stages where id = $1", [stage])).rows[0]);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500006001");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("select public.seed_starter_catalogue($1)", [org]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name, id_number) values ($1,'966500007778','عبدالله','1000000008') returning id", [org])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',1000,1000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,1000,'sent') returning id", [org, quote, client])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'الأولى',100,1000,'signing')", [org, contract]);
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '30 days')", [org, contract, hash(TOKEN)]);
    await q("update public.organizations set whatsapp_auto = true where id = $1", [org]);
  });
  await as("service_role", (q) => q("select public.portal_accept($1,$2,'عبدالله',null,'1.1.1.1','x')", [`C-${year}-001`, TOKEN]));
  stage = (await asAdmin((q) => q<{ id: string }>("select id from public.project_stages where contract_id = $1 and not is_final order by seq limit 1", [contract]))).rows[0].id;
});
afterAll(closePool);

describe("a progress report is not a handover", () => {
  it("an unfinished stage can't be sent to the client to confirm", async () => {
    await expect(as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 50 where id = $1", [stage]))).rejects.toThrow(/stage not complete/);
    expect((await row()).status).toBe("pending");
    expect(await msgs("stage_done")).toEqual([]);
  });

  it("a report at 50 %: shown on the client's page, «update» message, no deadline", async () => {
    await as({ userId: owner }, (q) => q("update public.project_stages set status = 'in_progress', progress = 50, report = 'تم توريد المواد', report_sent_at = '2000-01-01' where id = $1", [stage]));
    const r = await row();
    expect(r).toMatchObject({ status: "in_progress", progress: 50, sent_at: null, deemed_at: null });
    // the database's clock, never a typed time
    expect(Date.now() - new Date(r.report_sent_at!).getTime()).toBeLessThan(60_000);
    const m = await msgs("stage_update");
    expect(m).toHaveLength(1);
    expect(m[0].params).toMatchObject({ contract: `C-${year}-001`, name: "عبدالله" });
    expect(await msgs("stage_done")).toEqual([]);
    const page = await as("service_role", async (q) => (await q<{ v: { stages: { id: string; report: string | null }[] } }>("select public.portal_execution($1,$2) as v", [`C-${year}-001`, TOKEN])).rows[0].v);
    expect(page.stages.find((s) => s.id === stage)!.report).toBe("تم توريد المواد");
  });

  it("a second report the same day updates the page but sends no second message", async () => {
    await as({ userId: owner }, (q) => q("update public.project_stages set progress = 70, report = 'تم تركيب الحماية', report_sent_at = now() where id = $1", [stage]));
    expect((await row()).report).toBe("تم تركيب الحماية");
    expect(await msgs("stage_update")).toHaveLength(1);
  });

  it("at 100 % it is handed over, and a sent stage can't drop below 100 %", async () => {
    await as({ userId: owner }, (q) => q("update public.project_stages set status = 'awaiting_client', progress = 100, report = 'اكتملت', sent_at = now() where id = $1", [stage]));
    expect(await msgs("stage_done")).toHaveLength(1);
    await expect(as({ userId: owner }, (q) => q("update public.project_stages set progress = 80 where id = $1", [stage]))).rejects.toThrow(/stage not complete/);
    // never pulled back to «under way» by a report
    await expect(as({ userId: owner }, (q) => q("update public.project_stages set status = 'in_progress', progress = 50, report_sent_at = now() where id = $1", [stage]))).rejects.toThrow(/stage sent/);
    // no progress report on a stage with the client: the stamp stays
    const before = (await row()).report_sent_at;
    await as({ userId: owner }, (q) => q("update public.project_stages set report_sent_at = now() where id = $1", [stage]));
    expect((await row()).report_sent_at).toEqual(before);
    expect(await msgs("stage_update")).toHaveLength(1);
  });
});
