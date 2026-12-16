import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, resetDatabase } from "./db";

/*
 * Piece 5ب (Abdulaziz's sheet, Dec 2026): the subcontractor's agreement is a numbered document (SA-) that he
 * signs on his own page. «إرسال للتوقيع» freezes a version; he signs that version (name, PNG signature, his ID
 * number only when he has no unified number and never gave it), or writes one remark. A staff edit before he
 * signs withdraws it; after he signs, the edited terms are marked. His warranty (the project's) is in it.
 */
let owner: string, field: string, scoped: string, org: string, contract: string, sent: string;
let sub: string, subNumber: string, coSub: string, coNumber: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const token = () => randomBytes(12).toString("base64url");
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
let tok: string, coTok: string;

const err = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
type Terms = { number: string; value: { net: number; vat: number; total: number } | null; supplies: string; warranty_months: number; starts_on: string; ends_on: string; registered: boolean; sub: { vat_number: string | null } };

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007301");
  field = await createUser("966500007303");
  scoped = await createUser("966500007304");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  const mk = async (name: string, status: "accepted" | "sent", warranty = 6) => as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,$2,'966511117778','1099999998') returning id", [org, name])).rows[0].id;
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',9000,9000)", [org, quote]);
    await q("select public.issue_quote($1, null)", [quote]);
    const c = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, warranty_months, total, status) values ($1,$2,1,$3,'gypsum','2027-01-01',20,$4,9000,'sent') returning id", [org, quote, client, warranty])).rows[0].id;
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,9000,'custom')", [org, c]);
    return c;
  }).then(async (c) => {
    if (status === "accepted") await asAdmin((a) => a("update public.contracts set status = 'accepted', accepted_at = now() where id = $1", [c]));
    return c;
  });
  contract = await mk("خالد العتيبي", "accepted");
  sent = await mk("سعد", "sent");
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field')", [org, field]);
    await q("insert into public.memberships (organization_id, user_id, role, project_scope) values ($1,$2,'finance','assigned')", [org, scoped]);
  });
  // «أبو فهد»: labour, not registered, no unified number
  const a = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'أبو فهد','966500009401') returning id, number", [org])).rows[0]);
  sub = a.id; subNumber = a.number;
  // «شركة الأمان»: registered since 1 Oct 2026, with a unified number
  const b = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone, vat_number, vat_since, cr_number) values ($1,'شركة الأمان','966500009402','300000000000003','2026-10-01','7001234567') returning id, number", [org])).rows[0]);
  coSub = b.id; coNumber = b.number;
  // automatic WhatsApp on (messages are queued only then)
  await asAdmin((q) => q("update public.organizations set whatsapp_auto = true where id = $1", [org]));
  tok = token();
  coTok = token();
  await as({ userId: owner }, async (q) => {
    await q("select public.issue_subcontractor_link($1,$2)", [sub, hash(tok)]);
    await q("select public.issue_subcontractor_link($1,$2)", [coSub, hash(coTok)]);
  });
});
afterAll(closePool);

const agree = (s: string, c: string, extra: Record<string, unknown> = {}) => as({ userId: owner }, async (q) => {
  const v = { basis: "per_m2", rate: 12, quantity_m2: 400, schedule: "weekly", ...extra };
  return (await q<{ id: string; number: string; supplies: string; starts_on: string; ends_on: string }>(
    "insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress, price_includes_vat) values ($1,$2,$3,'تركيب أسقف',$4,$5,$6,$7,false,$8) returning id, number, supplies, starts_on::text, ends_on::text",
    [org, s, c, v.basis, v.rate, v.quantity_m2, v.schedule, extra.price_includes_vat ?? false])).rows[0];
});
const send = (g: string, user = owner) => as({ userId: user }, async (q) => (await q<{ r: { id: string; version: number } }>("select public.send_sub_agreement($1) as r", [g])).rows[0].r);
const sign = (sa: string, version: number, o: { name?: string; sig?: string | null; id?: string | null; t?: string; n?: string; action?: string; remark?: string | null } = {}) =>
  as("service_role", async (q) => (await q<{ r: { status: string; signed_at: string | null; remark: string | null } | null }>(
    "select public.subcontractor_portal_sign_agreement($1,$2,$3,$4,$5,$6,$7,$8,$9,'203.0.113.9','Mozilla/5.0 (iPhone)') as r",
    [o.n ?? subNumber, o.t ?? tok, sa, version, o.action ?? "sign", o.name ?? "فهد سعد القحطاني", o.sig === undefined ? PNG : o.sig, o.id === undefined ? "1012345674" : o.id, o.remark ?? null])).rows[0].r);
const doc = (sa: string, t = tok, n = subNumber) =>
  as("service_role", async (q) => (await q<{ r: { terms: Terms; version: number; status: string; id_needed: boolean; changed: { field: string; from: unknown; to: unknown }[] } | null }>("select public.subcontractor_portal_agreement($1,$2,$3) as r", [n, t, sa])).rows[0].r);
const notes = (user: string) => asAdmin(async (q) => Number((await q<{ n: string }>("select count(*) n from public.notifications where user_id = $1 and kind = 'sub_agreement_signed'", [user])).rows[0].n));

describe("number, materials side and dates", () => {
  it("every agreement takes an SA- number from the database, never from the user", async () => {
    const g = await agree(sub, contract);
    expect(g.number).toMatch(/^SA-\d{4}-\d{3}$/);
    expect(await err(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set number = 'SA-2026-999' where id = $1", [g.id])))).toContain("document numbers cannot change");
    expect(await err(as({ userId: owner }, (q) => q("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, schedule, number) values ($1,$2,$3,'x','lump',1,'weekly','SA-2026-500')", [org, sub, contract])))).toContain("numbers are given by the database");
    // labour only by default; dates from the contract (start + 20 days) when no team of his is booked
    expect(g).toMatchObject({ supplies: "us", starts_on: "2027-01-01", ends_on: "2027-01-21" });
  });
  it("dates from his team's booking on the project", async () => {
    const c = await as({ userId: owner }, async (q) => {
      const client = (await q<{ id: string }>("select client_id id from public.contracts where id = $1", [contract])).rows[0].id;
      return client;
    });
    expect(c).toBeTruthy();
    const team = (await asAdmin((q) => q<{ id: string }>("select id from public.teams where subcontractor_id = $1", [sub]))).rows[0].id;
    await as({ userId: owner }, (q) => q("insert into public.schedule_entries (organization_id, team_id, contract_id, kind, start_date, end_date) values ($1,$2,$3,'work','2027-01-03','2027-01-21')", [org, team, contract]));
    const g = await agree(sub, contract);
    expect(g).toMatchObject({ starts_on: "2027-01-03", ends_on: "2027-01-21" });
  });
});

describe("what the document says", () => {
  it("(أ) per m², not registered: 12.00 × 400 = 4,800.00, no VAT; warranty 6 months", async () => {
    const g = await agree(sub, contract);
    const t = await as({ userId: owner }, async (q) => (await q<{ r: Terms }>("select public.sub_agreement_draft($1) as r", [g.id])).rows[0].r);
    expect(t.value).toEqual({ net: 4800, vat: 0, total: 4800 });
    expect(t.registered).toBe(false);
    expect(t.warranty_months).toBe(6);
  });
  it("registered, before VAT: 12.35 × 137.5 → 1,698.13 + 254.72 = 1,952.85 (half a halala up)", async () => {
    const g = await agree(coSub, contract, { rate: 12.35, quantity_m2: 137.5 });
    const t = await as({ userId: owner }, async (q) => (await q<{ r: Terms }>("select public.sub_agreement_draft($1) as r", [g.id])).rows[0].r);
    expect(t.value).toEqual({ net: 1698.13, vat: 254.72, total: 1952.85 });
    expect(t.sub.vat_number).toBe("300000000000003");
  });
  it("(ب) a lump sum with his VAT in it: 6,382.50 = 5,550.00 + 832.50", async () => {
    const g = await agree(coSub, contract, { basis: "lump", rate: 6382.5, quantity_m2: null, price_includes_vat: true });
    const t = await as({ userId: owner }, async (q) => (await q<{ r: Terms }>("select public.sub_agreement_draft($1) as r", [g.id])).rows[0].r);
    expect(t.value).toEqual({ net: 5550, vat: 832.5, total: 6382.5 });
  });
  it("the draft is staff's with purchases.view + costs.view only", async () => {
    const g = await agree(sub, contract);
    expect(await err(as({ userId: field }, (q) => q("select public.sub_agreement_draft($1)", [g.id])))).toContain("not allowed");
  });
});

describe("sending it for his signature", () => {
  it("freezes version 1, opens his link 90 days, queues «بانتظار توقيعك»; no message when an agreement is added", async () => {
    const before = await asAdmin(async (q) => Number((await q<{ n: string }>("select count(*) n from public.client_messages where kind in ('sub_agreement', 'sub_agreement_sign')")).rows[0].n));
    const g = await agree(sub, contract);
    const added = await asAdmin(async (q) => Number((await q<{ n: string }>("select count(*) n from public.client_messages where kind in ('sub_agreement', 'sub_agreement_sign')")).rows[0].n));
    expect(added).toBe(before);
    await asAdmin((q) => q("update public.subcontractor_portal_links set expires_at = now() + interval '5 days' where subcontractor_id = $1 and revoked_at is null", [sub]));
    const v = await send(g.id);
    expect(v.version).toBe(1);
    const m = (await asAdmin((q) => q<{ kind: string; dedupe_key: string }>("select kind, dedupe_key from public.client_messages where kind = 'sub_agreement_sign' and dedupe_key like $1", [`%:${g.id}`]))).rows;
    expect(m).toHaveLength(1);
    const exp = (await asAdmin((q) => q<{ d: number }>("select extract(day from expires_at - now())::int d from public.subcontractor_portal_links where subcontractor_id = $1 and revoked_at is null", [sub]))).rows[0].d;
    expect(exp).toBeGreaterThanOrEqual(89);
    const d = await doc(g.number);
    expect(d).toMatchObject({ version: 1, status: "sent", id_needed: true });
    expect(d!.terms.value!.total).toBe(4800);
  });
  it("refused: the client hasn't accepted, the VAT question is open, no live link, stopped — nothing made", async () => {
    const a = await agree(sub, sent);
    expect(await err(send(a.id))).toContain("project not signed");
    const b = await agree(coSub, contract, { basis: "lump", rate: 5000, quantity_m2: null });
    await asAdmin((q) => q("update public.subcontractor_agreements set vat_review = true where id = $1", [b.id]));
    expect(await err(send(b.id))).toContain("vat question open");
    const s3 = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'بلا رابط','966500009403') returning id", [org])).rows[0].id);
    const c = await agree(s3, contract);
    expect(await err(send(c.id))).toContain("no link");
    await asAdmin((q) => q("update public.subcontractor_agreements set ends_on = starts_on where id = $1", [c.id]));
    expect(await err(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set ends_on = starts_on - 1 where id = $1", [c.id])))).toContain("subcontractor_agreements_dates");
    const n = await asAdmin(async (q) => Number((await q<{ n: string }>("select count(*) n from public.subcontractor_agreement_versions where agreement_id = any($1)", [[a.id, b.id, c.id]])).rows[0].n));
    expect(n).toBe(0);
    expect(await err(send(a.id, field))).toContain("not allowed");
  });
});

describe("his signature", () => {
  it("signs once (name, PNG, ID); a second signature returns the first; staff hear of it once; his money doesn't move", async () => {
    const g = await agree(sub, contract);
    const v = await send(g.id);
    expect(await err(sign(g.number, v.version, { name: "ف" }))).toContain("invalid name");
    expect(await err(sign(g.number, v.version, { sig: null }))).toContain("invalid signature");
    expect(await err(sign(g.number, v.version, { sig: "data:image/jpeg;base64,AAAA" }))).toContain("invalid signature");
    expect(await err(sign(g.number, v.version, { id: "123456789" }))).toContain("invalid id");
    const first = await sign(g.number, v.version);
    expect(first?.status).toBe("signed");
    const again = await sign(g.number, v.version);
    expect(again?.signed_at).toBe(first?.signed_at);
    const audit = await asAdmin(async (q) => Number((await q<{ n: string }>("select count(*) n from public.audit_log where action = 'subcontractor_agreement_signed' and after ->> 'agreement' = $1", [g.number])).rows[0].n));
    expect(audit).toBe(1);
    expect(await notes(owner)).toBeGreaterThanOrEqual(1);
    expect(await notes(field)).toBe(0);
    // the ID number is kept on the version, the IP only as evidence nobody reads
    const row = (await asAdmin((q) => q<{ id_number: string; user_agent: string }>("select id_number, user_agent from public.subcontractor_agreement_versions where id = $1", [v.id]))).rows[0];
    expect(row).toMatchObject({ id_number: "1012345674", user_agent: "Mozilla/5.0 (iPhone)" });
    expect(await err(as({ userId: owner }, (q) => q("select ip from private.subcontractor_agreement_evidence")))).toContain("permission denied");
    // never asked twice: his next agreement doesn't need it
    const g2 = await agree(sub, contract);
    const v2 = await send(g2.id);
    expect((await doc(g2.number))!.id_needed).toBe(false);
    expect((await sign(g2.number, v2.version, { id: null }))?.status).toBe("signed");
  });
  it("a company with a unified number is never asked for an ID", async () => {
    const g = await agree(coSub, contract);
    const v = await send(g.id);
    expect((await doc(g.number, coTok, coNumber))!.id_needed).toBe(false);
    expect((await sign(g.number, v.version, { id: null, t: coTok, n: coNumber }))?.status).toBe("signed");
  });
  it("a remark instead: 3–500 letters, once; it stays waiting for his signature", async () => {
    const g = await agree(sub, contract);
    const v = await send(g.id);
    expect(await err(sign(g.number, v.version, { action: "remark", remark: "اب" }))).toContain("invalid remark");
    expect(await err(sign(g.number, v.version, { action: "remark", remark: "ا".repeat(501) }))).toContain("invalid remark");
    expect((await sign(g.number, v.version, { action: "remark", remark: "المساحة أكثر من 400" }))?.remark).toBe("المساحة أكثر من 400");
    expect(await err(sign(g.number, v.version, { action: "remark", remark: "مرة ثانية" }))).toContain("already remarked");
    expect((await doc(g.number))!.status).toBe("sent");
    expect((await sign(g.number, v.version, { id: null }))?.status).toBe("signed");
  });
  it("another's agreement, a draft never sent, a bad link: nothing", async () => {
    const g = await agree(sub, contract);
    expect(await err(doc(g.number))).toContain("agreement not found");
    const co = await agree(coSub, contract);
    await send(co.id);
    expect(await err(doc(co.number))).toContain("agreement not found");
    expect(await doc(g.number, token())).toBeNull();
    expect(await sign(g.number, 1, { t: token() })).toBeNull();
  });
});

describe("staff edits", () => {
  it("before he signs: the version is withdrawn and his signature on it refused; a new send makes version 2", async () => {
    const g = await agree(sub, contract);
    const v = await send(g.id);
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set quantity_m2 = 450 where id = $1", [g.id]));
    expect(await err(sign(g.number, v.version))).toContain("agreement changed");
    const r = (await asAdmin((q) => q<{ status: string; withdrawn_reason: string }>("select status, withdrawn_reason from public.subcontractor_agreement_versions where id = $1", [v.id]))).rows[0];
    expect(r).toEqual({ status: "withdrawn", withdrawn_reason: "edited" });
    const v2 = await send(g.id);
    expect(v2.version).toBe(2);
    expect((await doc(g.number))!.terms.value!.total).toBe(5400);
  });
  it("after he signs: allowed, the changed term is marked on his page; the system's own changes mark nothing", async () => {
    const g = await agree(sub, contract);
    const v = await send(g.id);
    await sign(g.number, v.version, { id: null });
    // a measurement sheet changing his m² is the database's, not a staff edit
    await asAdmin((q) => q("update public.subcontractor_agreements set quantity_m2 = 385 where id = $1", [g.id]));
    expect((await doc(g.number))!.changed).toEqual([]);
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set rate = 13 where id = $1", [g.id]));
    const d = await doc(g.number);
    expect(d!.status).toBe("signed");
    expect(d!.changed).toEqual([{ field: "rate", from: 12, to: 13 }]);
    expect(d!.terms.value!.total).toBe(4800);
    // the edit sent and signed: the new version is the one in force, nothing marked
    const v2 = await send(g.id);
    await sign(g.number, v2.version, { id: null });
    expect((await doc(g.number))!.changed).toEqual([]);
  });
  it("withdrawing the request, or the project cancelled, withdraws the version waiting; a signed one stays", async () => {
    const g = await agree(sub, contract);
    await send(g.id);
    expect(await as({ userId: owner }, async (q) => (await q<{ n: number }>("select public.withdraw_sub_agreement($1) as n", [g.id])).rows[0].n)).toBe(1);
    expect(await err(doc(g.number))).toContain("agreement not found");
    const other = await as({ userId: owner }, async (q) => {
      const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'ملغى','966511117779','1099999998') returning id", [org])).rows[0].id;
      const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
      await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',9000,9000)", [org, quote]);
      await q("select public.issue_quote($1, null)", [quote]);
      const c = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum','2027-01-01',20,9000,'sent') returning id", [org, quote, client])).rows[0].id;
      await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,9000,'custom')", [org, c]);
      return c;
    });
    await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id = $1", [other]));
    const a = await agree(sub, other);
    const b = await agree(sub, other);
    await send(a.id);
    const vb = await send(b.id);
    await sign(b.number, vb.version, { id: null });
    await asAdmin((q) => q("update public.contracts set status = 'cancelled' where id = $1", [other]));
    const st = (await asAdmin((q) => q<{ number: string; status: string }>("select g.number, v.status from public.subcontractor_agreement_versions v join public.subcontractor_agreements g on g.id = v.agreement_id where g.contract_id = $1 order by g.number", [other]))).rows;
    expect(st).toEqual([{ number: a.number, status: "withdrawn" }, { number: b.number, status: "signed" }]);
  });
});

describe("his page and who reads the versions", () => {
  it("his page lists number, signature state and, once signed, his warranty — never his ID or IP", async () => {
    const g = await agree(sub, contract);
    const v = await send(g.id);
    const view = async () => (await as("service_role", async (q) => (await q<{ r: { agreements: Record<string, unknown>[] } }>("select public.subcontractor_portal_view($1,$2) as r", [subNumber, tok])).rows[0].r)).agreements.find((x) => x.number === g.number)!;
    let a = await view();
    expect(a.sign).toMatchObject({ status: "sent", version: 1 });
    expect(a.warranty).toBeNull();
    await sign(g.number, v.version, { id: null });
    a = await view();
    expect(a.warranty).toMatchObject({ months: 6 });
    const text = JSON.stringify(a);
    expect(text).not.toContain("id_number");
    expect(text).not.toContain("203.0.113.9");
    expect(Object.keys(a.sign as object).sort()).toEqual(["remarked", "sent_at", "signed_at", "signed_name", "status", "version"]);
  });
  it("the field supervisor reads no version; a member limited to other projects neither; nobody writes", async () => {
    const g = await agree(sub, contract);
    await send(g.id);
    const read = (u: string) => as({ userId: u }, async (q) => (await q("select id from public.subcontractor_agreement_versions")).rowCount);
    expect(await read(owner)).toBeGreaterThan(0);
    expect(await read(field)).toBe(0);
    expect(await read(scoped)).toBe(0);
    expect(await err(as({ userId: owner }, (q) => q("update public.subcontractor_agreement_versions set status = 'signed' where agreement_id = $1", [g.id])))).toContain("permission denied");
    expect(await err(as({ userId: owner }, (q) => q("select public.subcontractor_portal_sign_agreement($1,$2,$3,1,'sign','x',null,null,null,null,null)", [subNumber, tok, g.number])))).toContain("permission denied");
    expect(await err(as({ userId: owner }, (q) => q("select public.subcontractor_portal_agreement($1,$2,$3)", [subNumber, tok, g.number])))).toContain("permission denied");
  });
});

describe("review round 1 (Munira, Dec 2026)", () => {
  it("an agreement sent for his signature never moves to another subcontractor or project; one never sent may", async () => {
    const g = await agree(sub, contract);
    await send(g.id);
    expect(await err(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set subcontractor_id = $2 where id = $1", [g.id, coSub])))).toContain("agreement sent for signature");
    expect(await err(as({ userId: owner }, (q) => q("update public.subcontractor_agreements set contract_id = $2 where id = $1", [g.id, sent])))).toContain("agreement sent for signature");
    // the database's own functions too
    expect(await err(asAdmin((q) => q("update public.subcontractor_agreements set subcontractor_id = $2 where id = $1", [g.id, coSub])))).toContain("agreement sent for signature");
    const fresh = await agree(sub, contract);
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set subcontractor_id = $2 where id = $1", [fresh.id, coSub]));
  });

  it("no unified number: the ID he gave on his last signature is printed on his next agreement, never asked again; his copy carries his own", async () => {
    const solo = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'أبو ناصر','966500009409') returning id, number", [org])).rows[0]);
    const soloTok = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [solo.id, hash(soloTok)]));
    const first = await agree(solo.id, contract);
    await send(first.id);
    expect((await doc(first.number, soloTok, solo.number))!.id_needed).toBe(true);
    await sign(first.number, 1, { n: solo.number, t: soloTok, id: "1012345674" });
    const mine = await as("service_role", async (q) => (await q<{ r: { id_number: string | null } }>("select public.subcontractor_portal_agreement($1,$2,$3) as r", [solo.number, soloTok, first.number])).rows[0].r);
    expect(mine.id_number).toBe("1012345674");
    const second = await agree(solo.id, contract, { rate: 14 });
    await send(second.id);
    const v2 = (await doc(second.number, soloTok, solo.number))!;
    expect(v2.id_needed).toBe(false);
    expect((v2.terms as unknown as { sub: { id_number: string | null } }).sub.id_number).toBe("1012345674");
    // a company with a unified number never carries an ID
    const co = await agree(coSub, contract, { basis: "lump", rate: 5000, quantity_m2: null, price_includes_vat: true });
    await send(co.id);
    expect(((await doc(co.number, coTok, coNumber))!.terms as unknown as { sub: { id_number: string | null } }).sub.id_number).toBe(null);
  });

  it("two agreements sent together before his first signature: the second, signed without asking, carries the ID he gave on the first (Munira, round 2)", async () => {
    const solo = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'أبو سالم','966500009499') returning id, number", [org])).rows[0]);
    const soloTok = token();
    await as({ userId: owner }, (q) => q("select public.issue_subcontractor_link($1,$2)", [solo.id, hash(soloTok)]));
    const a = await agree(solo.id, contract);
    const b = await agree(solo.id, contract, { rate: 14 });
    await send(a.id);
    await send(b.id);
    await sign(a.number, 1, { n: solo.number, t: soloTok, id: "1012345674" });
    // the second no longer asks: he gave it already
    expect((await doc(b.number, soloTok, solo.number))!.id_needed).toBe(false);
    await sign(b.number, 1, { n: solo.number, t: soloTok, id: null });
    const ids = await asAdmin(async (q) => (await q<{ id_number: string | null }>("select v.id_number from public.subcontractor_agreement_versions v where v.agreement_id = any($1) and v.status = 'signed'", [[a.id, b.id]])).rows.map((r) => r.id_number));
    expect(ids).toEqual(["1012345674", "1012345674"]);
    const mine = await as("service_role", async (q) => (await q<{ r: { id_number: string | null } }>("select public.subcontractor_portal_agreement($1,$2,$3) as r", [solo.number, soloTok, b.number])).rows[0].r);
    expect(mine.id_number).toBe("1012345674");
  });

  it("signed before its «ready for your signature» message left the queue: the message never goes", async () => {
    const g = await agree(sub, contract);
    await send(g.id);
    const queued = () => asAdmin(async (q) => Number((await q<{ n: string }>("select count(*) n from public.client_messages where kind = 'sub_agreement_sign' and status = 'queued' and dedupe_key like $1", [`%:${g.id}`])).rows[0].n));
    expect(await queued()).toBe(1);
    await sign(g.number, 1);
    expect(await queued()).toBe(0);
  });

  it("a signed agreement paid by the order's stages: its end date moved through the send, marked, and his new version waits (Sara م2)", async () => {
    const g = await agree(sub, contract);
    await send(g.id);
    await sign(g.number, 1);
    await asAdmin((q) => q("update public.subcontractor_agreements set schedule = 'stages' where id = $1", [g.id]));
    const ends = await asAdmin(async (q) => (await q<{ d: string }>("select (ends_on + 6)::text d from public.subcontractor_agreements where id = $1", [g.id])).rows[0].d);
    const r = await as({ userId: owner }, async (q) => (await q<{ r: { version: number } }>("select public.send_sub_agreement($1, null, null, $2::date) as r", [g.id, ends])).rows[0].r);
    expect(r.version).toBe(2);
    const row = await asAdmin(async (q) => (await q<{ ends_on: string; terms_edited: string[] }>("select ends_on::text, terms_edited from public.subcontractor_agreements where id = $1", [g.id])).rows[0]);
    expect(row.ends_on).toBe(ends);
    expect((await doc(g.number))!.version).toBe(2);
  });

  it("the send dialog's choices are written by the send itself: a refused send changes nothing", async () => {
    const g = await agree(sub, sent);
    const before = await asAdmin(async (q) => (await q<{ supplies: string; ends_on: string }>("select supplies, ends_on::text from public.subcontractor_agreements where id = $1", [g.id])).rows[0]);
    expect(await err(as({ userId: owner }, (q) => q("select public.send_sub_agreement($1,'sub','2027-01-02','2027-03-01')", [g.id])))).toContain("project not signed");
    const after = await asAdmin(async (q) => (await q<{ supplies: string; ends_on: string }>("select supplies, ends_on::text from public.subcontractor_agreements where id = $1", [g.id])).rows[0]);
    expect(after).toEqual(before);
    // accepted: written and frozen into the version
    const ok = await agree(sub, contract);
    await as({ userId: owner }, (q) => q("select public.send_sub_agreement($1,'sub','2027-01-03','2027-01-15')", [ok.id]));
    const v = await asAdmin(async (q) => (await q<{ terms: Terms }>("select terms from public.subcontractor_agreement_versions where agreement_id = $1", [ok.id])).rows[0].terms);
    expect([v.supplies, v.starts_on, v.ends_on]).toEqual(["sub", "2027-01-03", "2027-01-15"]);
    expect(await err(as({ userId: owner }, (q) => q("select public.send_sub_agreement($1,null,'2027-01-10','2027-01-05')", [ok.id])))).toContain("invalid dates");
  });

  it("the project's delivery for the send dialog's warning: staff who read agreements only", async () => {
    const g = await agree(sub, contract);
    const rows = (u: string) => as({ userId: u }, async (q) => (await q<{ agreement_id: string; delivery: string }>("select agreement_id, delivery::text from public.sub_agreement_deliveries($1)", [org])).rows);
    expect((await rows(owner)).find((r) => r.agreement_id === g.id)?.delivery).toBe("2027-01-21");
    expect(await rows(field)).toEqual([]);
  });

  it("a version no longer waiting never sends its «ready for your signature» message: replaced, edited, cancelled", async () => {
    const g = await agree(sub, contract);
    const queued = () => asAdmin(async (q) => (await q<{ dedupe_key: string }>("select dedupe_key from public.client_messages where kind = 'sub_agreement_sign' and status = 'queued' and dedupe_key like $1", [`%:${g.id}`])).rows.map((r) => r.dedupe_key));
    await send(g.id);
    await send(g.id);
    expect(await queued()).toEqual([`agreement_sign:2:${g.id}`]);
    await as({ userId: owner }, (q) => q("update public.subcontractor_agreements set rate = 13 where id = $1", [g.id]));
    expect(await queued()).toEqual([]);
  });

  it("a member limited to his projects reads the versions of the project given to him", async () => {
    const g = await agree(sub, contract);
    await send(g.id);
    await as({ userId: owner }, (q) => q("insert into public.project_members (organization_id, contract_id, user_id) values ($1,$2,$3)", [org, contract, scoped]));
    const n = await as({ userId: scoped }, async (q) => (await q("select id from public.subcontractor_agreement_versions where agreement_id = $1", [g.id])).rowCount);
    expect(n).toBe(1);
    await as({ userId: owner }, (q) => q("delete from public.project_members where user_id = $1", [scoped]));
  });
});
