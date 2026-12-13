import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Owner's decision (Dec 2026): a quote the owner saves himself needs no approval from him — its
 * margin / discount approvals are stored approved, under his name and time, and nobody is
 * notified. Anyone else (a supervisor, a finance member who may decide approvals) still raises
 * them for the owner as before. Only quote approvals; purchases / addenda keep their flow.
 */
let owner: string, sup: string, fin: string, org: string, client: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500021001");
  sup = await createUser("966500021002");
  fin = await createUser("966500021003");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'supervisor')", [org, sup]);
    await q("insert into public.memberships (organization_id, user_id, role, permission_overrides) values ($1,$2,'supervisor','{\"grant\":[\"approvals.decide\"],\"deny\":[]}')", [org, fin]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name, id_number) values ($1,'966500028888','عميل','1000000008') returning id", [org])).rows[0].id;
  });
});
afterAll(closePool);

async function newQuote(): Promise<string> {
  return as({ userId: sup }, async (q) => (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id);
}

async function raise(user: string, quote: string, kind = "quote_margin") {
  return as({ userId: user }, async (q) =>
    (await q<{ id: string; status: string }>(
      "insert into public.approvals (organization_id, kind, entity, entity_id, details) values ($1,$2,'quote',$3,'{\"version\":1}') returning id, status",
      [org, kind, quote],
    )).rows[0],
  );
}

const notices = (approval: string) =>
  asAdmin(async (q) => Number((await q<{ n: string }>("select count(*) as n from public.notifications where kind = 'approval' and params ->> 'approval_id' = $1", [approval])).rows[0].n));

describe("approvals of a quote the owner saves", () => {
  it("are stored approved by him, at once, with no notification", async () => {
    const quote = await newQuote();
    for (const kind of ["quote_margin", "quote_discount"]) {
      const a = await raise(owner, quote, kind);
      expect(a.status).toBe("approved");
      const row = (await asAdmin((q) => q<{ decided_by: string; decided_at: string | null; details: { auto?: boolean } }>("select decided_by, decided_at, details from public.approvals where id = $1", [a.id]))).rows[0];
      expect(row.decided_by).toBe(owner);
      expect(row.decided_at).not.toBeNull();
      expect(row.details.auto).toBe(true);
      expect(await notices(a.id)).toBe(0);
    }
  });

  it("someone else's stay pending for the owner — even one who may decide approvals", async () => {
    const quote = await newQuote();
    for (const user of [sup, fin]) {
      const a = await raise(user, quote);
      expect(a.status).toBe("pending");
      expect(await notices(a.id)).toBeGreaterThan(0);
    }
  });

  it("a user still can't insert an approval already decided, nor mark it automatic", async () => {
    const quote = await newQuote();
    await expectDenied(
      as({ userId: sup }, (q) => q("insert into public.approvals (organization_id, kind, entity, entity_id, details, status) values ($1,'quote_margin','quote',$2,'{\"version\":1}','approved')", [org, quote])),
      /row-level security|policy/,
    );
    const a = await as({ userId: sup }, async (q) =>
      (await q<{ status: string; details: { auto?: boolean } }>("insert into public.approvals (organization_id, kind, entity, entity_id, details) values ($1,'quote_margin','quote',$2,'{\"version\":1,\"auto\":true}') returning status, details", [org, quote])).rows[0],
    );
    expect(a.status).toBe("pending");
    expect(a.details.auto).toBeUndefined();
  });

  it("a purchase approval the owner raises keeps its own flow", async () => {
    const a = await as({ userId: owner }, async (q) =>
      (await q<{ status: string }>("insert into public.approvals (organization_id, kind, entity, entity_id, details) values ($1,'purchase_limit','purchase',gen_random_uuid(),'{}') returning status", [org])).rows[0],
    );
    expect(a.status).toBe("pending");
  });
});
