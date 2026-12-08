import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase, type Q } from "./db";

/**
 * «اسم المشروع» (owner, Dec 2026): typed once as the survey's title, carried by every quote built on
 * it (following renames until a contract is sent), shown on the client page.
 */
let owner: string, org: string, client: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const PAY = JSON.stringify([{ label: "عند التوقيع", percent: 100, due_event: "signing" }]);

async function survey(title: string | null) {
  return as({ userId: owner }, (q) => q<{ id: string }>("insert into public.surveys (organization_id, client_id, title) values ($1,$2,$3) returning id", [org, client, title])).then((r) => r.rows[0].id);
}
async function quote(surveyId: string | null, title: string | null = null) {
  return as({ userId: owner }, async (q: Q) => {
    const r = await q<{ id: string; number: string; title: string | null }>("insert into public.quotes (organization_id, client_id, service, survey_id, title) values ($1,$2,'interior',$3,$4) returning id, number, title", [org, client, surveyId, title]);
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,'{}','{}','{\"workTypes\":[]}',1000,0,0,1000)", [org, r.rows[0].id]);
    return r.rows[0];
  });
}
const titleOf = (id: string) => asAdmin((q) => q<{ title: string | null }>("select title from public.quotes where id = $1", [id])).then((r) => r.rows[0].title);
const rename = (id: string, title: string | null) => as({ userId: owner }, (q) => q("update public.surveys set title = $2 where id = $1", [id, title]));

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009301");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  client = await as({ userId: owner }, (q) => q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عبدالله السهلي','966549773333','1000000008') returning id", [org])).then((r) => r.rows[0].id);
});
afterAll(closePool);

describe("the project's name", () => {
  it("a quote built on a survey takes its title; one typed on the quote stays", async () => {
    const s = await survey("مجلس السهلي");
    expect((await quote(s)).title).toBe("مجلس السهلي");
    expect((await quote(s, "ملحق المجلس")).title).toBe("ملحق المجلس");
    expect((await quote(await survey(null))).title).toBeNull();
    expect((await quote(null)).title).toBeNull();
  });

  it("renaming the survey renames its quotes — until a contract is sent from one", async () => {
    const s = await survey("مجلس");
    const a = await quote(s);
    const b = await quote(s);
    await rename(s, "مجلس السهلي");
    expect(await titleOf(a.id)).toBe("مجلس السهلي");
    await as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [b.id]));
    const c = await as({ userId: owner }, (q) => q<{ r: { id: string } }>("select public.create_contract($1, current_date, 10, 6, null, $2::jsonb) as r", [b.id, PAY])).then((r) => r.rows[0].r);
    // a draft contract still follows
    await rename(s, "مجلس آل السهلي");
    expect(await titleOf(b.id)).toBe("مجلس آل السهلي");
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    await rename(s, "اسم آخر");
    expect(await titleOf(b.id)).toBe("مجلس آل السهلي");
    expect(await titleOf(a.id)).toBe("اسم آخر");
  });

  it("the client page carries it", async () => {
    const s = await survey("فيلا النرجس");
    const qt = await quote(s);
    await as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [qt.id]));
    const t = "tok_" + "p".repeat(20);
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(t)]));
    const v = await as("service_role", (q) => q<{ v: { project: string | null; stage: string } }>("select public.portal_view($1,$2) as v", [qt.number, t])).then((r) => r.rows[0].v);
    expect(v.stage).toBe("quote");
    expect(v.project).toBe("فيلا النرجس");
    // a wrong token: nothing at all
    const none = await as("service_role", (q) => q<{ v: unknown }>("select public.portal_view($1,$2) as v", [qt.number, "tok_" + "x".repeat(20)])).then((r) => r.rows[0].v);
    expect(none).toBeNull();
  });
});

describe("the contract keeps the project's name", () => {
  it("taken from its quote, following it while a draft, frozen once sent; users can't write it", async () => {
    const s = await survey("فيلا الياسمين");
    const qt = await quote(s);
    await as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [qt.id]));
    const c = await as({ userId: owner }, (q) => q<{ r: { id: string } }>("select public.create_contract($1, current_date, 10, 6, null, $2::jsonb) as r", [qt.id, PAY])).then((r) => r.rows[0].r);
    const ct = () => asAdmin((q) => q<{ title: string | null }>("select title from public.contracts where id = $1", [c.id])).then((r) => r.rows[0].title);
    expect(await ct()).toBe("فيلا الياسمين");
    await rename(s, "فيلا الياسمين ٢");
    expect(await ct()).toBe("فيلا الياسمين ٢");
    await as({ userId: owner }, (q) => q("update public.contracts set title = 'تلاعب' where id = $1", [c.id]));
    expect(await ct()).toBe("فيلا الياسمين ٢");
    await as({ userId: owner }, (q) => q("update public.contracts set status = 'sent' where id = $1", [c.id]));
    await rename(s, "اسم ثالث");
    expect(await ct()).toBe("فيلا الياسمين ٢");
  });
});

describe("the name is frozen once the client accepted the offer on his page", () => {
  it("renaming the survey leaves an accepted offer alone", async () => {
    const s = await survey("قبل القبول");
    const qt = await quote(s);
    await as({ userId: owner }, (q) => q("select public.issue_quote($1, current_date + 7)", [qt.id]));
    await asAdmin((q) => q("update public.quotes set client_decision = 'accepted', client_version = 1, client_decided_at = now() where id = $1", [qt.id]));
    await rename(s, "بعد القبول");
    expect(await titleOf(qt.id)).toBe("قبل القبول");
  });
});

describe("users never write the name directly", () => {
  it("quotes.title is set only from the survey; the client page reads the contract's own name once there is a contract", async () => {
    const s = await survey("الاسم الأصلي");
    const qt = await quote(s);
    await as({ userId: owner }, (q) => q("update public.quotes set title = 'تلاعب' where id = $1", [qt.id]));
    expect(await titleOf(qt.id)).toBe("الاسم الأصلي");
  });
});
