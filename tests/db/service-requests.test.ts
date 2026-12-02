import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, getPool, resetDatabase } from "./db";

/*
 * Service requests from the public site (owner, Nov 2026): a visitor asks for a service and
 * suggests a day for the survey visit. The server (service role) records it; staff with
 * clients.manage confirm it — the request becomes a client (or an existing one) + a booked
 * survey — or reject it. Visitors never read anything back.
 */
let owner: string, viewer: string, outsider: string, org: string, other: string;

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
const plusDays = (n: number) => {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** the next open slot on the default grid (10:00, 11:30, 13:00, 14:30; no Fridays), one per call */
const TIMES = ["10:00", "11:30", "13:00", "14:30"];
let slotN = 0;
const isFriday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() === 5;
function nextSlot(): { date: string; time: string } {
  for (;;) {
    const day = plusDays(1 + Math.floor(slotN / TIMES.length));
    const time = TIMES[slotN % TIMES.length];
    slotN++;
    if (!isFriday(day)) return { date: day, time };
  }
}
/**
 * A working day n days ahead (or later), never the same day twice: with a Friday at n, n + 1 used to
 * give the day of workday(n + 1) too, so two tests shared a day (failed on 3 Dec 2026, day 22 a Friday).
 */
const usedDays = new Set<string>();
const dayOf = new Map<number, string>();
const workday = (n: number) => {
  const known = dayOf.get(n);
  if (known) return known;
  let k = n;
  while (isFriday(plusDays(k)) || usedDays.has(plusDays(k))) k++;
  usedDays.add(plusDays(k));
  dayOf.set(n, plusDays(k));
  return plusDays(k);
};

type Req = { name?: string; phone?: string; city?: string | null; district?: string | null; services?: string[]; lat?: number | null; lng?: number | null; date?: string | null; time?: string | null; notes?: string | null; org?: string };
const submit = (r: Req = {}) => {
  const slot = r.date === undefined && r.time === undefined ? nextSlot() : { date: r.date ?? null, time: r.time ?? null };
  return as("service_role", async (q) =>
    (
      await q<{ n: string }>("select public.submit_service_request($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as n", [
        r.org ?? org,
        r.name ?? "أبو فهد",
        r.phone ?? "966537000901",
        r.city === undefined ? "الرياض" : r.city,
        r.district === undefined ? "الملقا" : r.district,
        r.services ?? ["interior-paint"],
        r.lat === undefined ? 24.8 : r.lat,
        r.lng === undefined ? 46.6 : r.lng,
        slot.date,
        slot.time,
        r.notes === undefined ? "فيلا دورين" : r.notes,
      ])
    ).rows[0].n,
  );
};
const idOf = async (n: string) => (await asAdmin((q) => q<{ id: string }>("select id from public.service_requests where number = $1", [n]))).rows[0].id;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500000971");
  viewer = await createUser("966500000972");
  outsider = await createUser("966500000973");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org SR') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  other = await as({ userId: outsider }, async (q) => (await q<{ id: string }>("select public.create_organization('Org X') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    await q("insert into public.services (organization_id, code, name_ar) values ($1,'interior-paint','دهانات داخلية'),($1,'gypsum','جبس')", [org]);
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
  });
});
afterAll(closePool);

describe("company WhatsApp number", () => {
  it("the owner sets it from settings; anything but digits is refused", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set whatsapp = '966552972200' where id = $1", [org]));
    await expectDenied(as({ userId: owner }, (q) => q("update public.organizations set whatsapp = '+966 55' where id = $1", [org])), /whatsapp/);
    // a landline (0…) can't receive WhatsApp: wa.me/0112345678 opens nothing
    await expectDenied(as({ userId: owner }, (q) => q("update public.organizations set whatsapp = '0112345678' where id = $1", [org])), /whatsapp/);
    const r = await asAdmin((q) => q<{ whatsapp: string }>("select whatsapp from public.organizations where id = $1", [org]));
    expect(r.rows[0].whatsapp).toBe("966552972200");
  });
});

describe("submitting a request (public site, server only)", () => {
  it("is numbered R-, stored as new, and notifies who can manage clients — not viewers", async () => {
    const n = await submit();
    expect(n).toMatch(/^R-\d{4}-\d{3}$/);
    const row = await asAdmin((q) => q<{ status: string; services: string[]; visit_time: string }>("select status, services, visit_time::text from public.service_requests where number = $1", [n]));
    expect(row.rows[0]).toMatchObject({ status: "new", services: ["interior-paint"] });
    expect(TIMES.map((x) => `${x}:00`)).toContain(row.rows[0].visit_time);
    const notes = await asAdmin((q) => q<{ user_id: string; kind: string; link: string }>("select user_id, kind, link from public.notifications where kind = 'service_request'"));
    expect(notes.rows.map((x) => x.user_id)).toEqual([owner]);
    expect(notes.rows[0].link).toBe(`/clients/requests?r=${n}`);
  });

  it("a second request from the same number within a day updates the open one (no duplicates)", async () => {
    const a = await submit({ phone: "966537000902", notes: "أول" });
    const b = await submit({ phone: "966537000902", notes: "ثاني", services: ["gypsum"] });
    expect(b).toBe(a);
    const row = await asAdmin((q) => q<{ notes: string; services: string[]; c: string }>("select notes, services, (select count(*) from public.service_requests where phone = '966537000902')::text c from public.service_requests where number = $1", [a]));
    expect(row.rows[0]).toEqual({ notes: "ثاني", services: ["gypsum"], c: "1" });
  });

  it("refuses unknown services, a day in the past or too far ahead, and a half pin", async () => {
    await expectDenied(submit({ phone: "966537000903", services: ["pool"] }), /invalid service/);
    await expectDenied(submit({ phone: "966537000903", services: [] }), /invalid service/);
    await expectDenied(submit({ phone: "966537000903", date: workday(-2), time: "10:00" }), /slot taken/);
    await expectDenied(submit({ phone: "966537000903", date: workday(40), time: "10:00" }), /slot taken/);
    await expectDenied(submit({ phone: "966537000903", lng: null }), /pin/);
    await expectDenied(submit({ phone: "12" }), /phone/);
  });

  it("a request needs a booked slot", async () => {
    await expectDenied(submit({ phone: "966537000904", date: null, time: null }), /invalid date/);
  });

  it("only the server can submit: visitors and signed-in users can't call it or write the table", async () => {
    await expectDenied(as("anon", (q) => q("select public.submit_service_request($1,'x','966537000905','a',null,array['gypsum'],null,null,null,null::time,null)", [org])), /permission denied/);
    await expectDenied(as({ userId: owner }, (q) => q("select public.submit_service_request($1,'x','966537000905','a',null,array['gypsum'],null,null,null,null::time,null)", [org])), /permission denied/);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.service_requests (organization_id, name, phone, services) values ($1,'x','966537000905',array['gypsum'])", [org])), /permission denied|row-level security/);
    await expectDenied(as("anon", (q) => q("select * from public.service_requests")), /permission denied/);
  });
});

describe("reading requests", () => {
  it("staff with clients.view see their organization's requests only", async () => {
    const seen = await as({ userId: viewer }, (q) => q("select number from public.service_requests"));
    expect(seen.rows.length).toBeGreaterThan(0);
    const none = await as({ userId: outsider }, (q) => q("select number from public.service_requests where organization_id = $1", [org]));
    expect(none.rows).toHaveLength(0);
  });
  it("nobody edits a request directly", async () => {
    const id = await idOf(await submit({ phone: "966537000906" }));
    const r = await as({ userId: owner }, async (q) => {
      try {
        return await q("update public.service_requests set status = 'confirmed' where id = $1", [id]);
      } catch (e) {
        return { rowCount: -1, error: (e as Error).message };
      }
    });
    expect(r.rowCount === 0 || r.rowCount === -1).toBe(true);
    const row = await asAdmin((q) => q<{ status: string }>("select status from public.service_requests where id = $1", [id]));
    expect(row.rows[0].status).toBe("new");
  });
});

describe("confirming a request", () => {
  it("creates the client and a survey booked on the chosen day; the request links both", async () => {
    const id = await idOf(await submit({ phone: "966537000910", name: "سعد", city: "الرياض", district: "النرجس" }));
    const out = await as({ userId: owner }, async (q) => (await q<{ r: { client: string; survey: string } }>("select public.confirm_service_request($1, null, $2, '16:30') as r", [id, plusDays(3)])).rows[0].r);
    expect(out.client).toMatch(/^CL-/);
    expect(out.survey).toMatch(/^SV-/);
    const c = await asAdmin((q) => q<{ name: string; phone: string; city: string; district: string; latitude: string }>("select name, phone, city, district, latitude::text from public.clients where number = $1", [out.client]));
    expect(c.rows[0]).toEqual({ name: "سعد", phone: "966537000910", city: "الرياض", district: "النرجس", latitude: "24.800000" });
    const s = await asAdmin((q) => q<{ visit_date: string; visit_time: string; latitude: string | null; created_by: string }>("select visit_date::text, visit_time::text, latitude::text, created_by from public.surveys where number = $1", [out.survey]));
    expect(s.rows[0]).toEqual({ visit_date: plusDays(3), visit_time: "16:30:00", latitude: null, created_by: owner });
    const r = await asAdmin((q) => q<{ status: string; decided_by: string; client: string; survey: string }>("select status, decided_by, (select number from public.clients where id = client_id) client, (select number from public.surveys where id = survey_id) survey from public.service_requests where id = $1", [id]));
    expect(r.rows[0]).toEqual({ status: "confirmed", decided_by: owner, client: out.client, survey: out.survey });
  });

  it("an existing client with the same number is reused; a different site goes on the survey", async () => {
    const existing = (await as({ userId: owner }, (q) => q<{ id: string; number: string }>("insert into public.clients (organization_id, name, phone, latitude, longitude) values ($1,'خالد','966537000911',21.5,39.2) returning id, number", [org]))).rows[0];
    const id = await idOf(await submit({ phone: "966537000911", name: "خالد ع", city: "جدة", district: null, lat: 24.8, lng: 46.6 }));
    const out = await as({ userId: owner }, async (q) => (await q<{ r: { client: string; survey: string } }>("select public.confirm_service_request($1, null, $2, null) as r", [id, plusDays(1)])).rows[0].r);
    expect(out.client).toBe(existing.number);
    const s = await asAdmin((q) => q<{ latitude: string; site_city: string }>("select latitude::text, site_city from public.surveys where number = $1", [out.survey]));
    expect(s.rows[0]).toEqual({ latitude: "24.800000", site_city: "جدة" });
    const count = await asAdmin((q) => q<{ c: string }>("select count(*)::text c from public.clients where phone = '966537000911'"));
    expect(count.rows[0].c).toBe("1");
  });

  it("an existing client's pin is never changed from the visitor's phone: the survey keeps it", async () => {
    const existing = (await as({ userId: owner }, (q) => q<{ number: string }>("insert into public.clients (organization_id, name, phone, location_url, pin_pending) values ($1,'ماجد','966537000912','https://maps.app.goo.gl/x',true) returning number", [org]))).rows[0];
    const id = await idOf(await submit({ phone: "966537000912" }));
    const out = await as({ userId: owner }, async (q) => (await q<{ r: { client: string; survey: string } }>("select public.confirm_service_request($1, null, $2, null) as r", [id, plusDays(1)])).rows[0].r);
    expect(out.client).toBe(existing.number);
    const c = await asAdmin((q) => q<{ latitude: string | null; pin_pending: boolean }>("select latitude::text, pin_pending from public.clients where number = $1", [existing.number]));
    expect(c.rows[0]).toEqual({ latitude: null, pin_pending: true });
    const s = await asAdmin((q) => q<{ latitude: string; site_city: string }>("select latitude::text, site_city from public.surveys where number = $1", [out.survey]));
    expect(s.rows[0]).toEqual({ latitude: "24.800000", site_city: "الرياض" });
  });

  it("a request confirmed while the visitor sends again is never overwritten: a new request follows", async () => {
    const n = await submit({ phone: "966537000917", name: "الأول", notes: "أول" });
    const id = await idOf(n);
    const a = await getPool().connect();
    try {
      await a.query("begin");
      await a.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: owner, role: "authenticated" })]);
      await a.query("set local role authenticated");
      await a.query("select public.confirm_service_request($1, null, $2, null)", [id, plusDays(1)]);
      // the visitor's second send waits on the confirmed row, then must not touch it
      const second = submit({ phone: "966537000917", name: "تغيّر", notes: "تغيّر" });
      await new Promise((r) => setTimeout(r, 300));
      await a.query("commit");
      expect(await second).not.toBe(n);
    } finally {
      a.release();
    }
    const row = await asAdmin((q) => q<{ status: string; name: string; notes: string }>("select status, name, notes from public.service_requests where id = $1", [id]));
    expect(row.rows[0]).toEqual({ status: "confirmed", name: "الأول", notes: "أول" });
  });

  it("staff may pick the client themselves (same organization only)", async () => {
    const mine = (await as({ userId: owner }, (q) => q<{ id: string; number: string }>("insert into public.clients (organization_id, name, phone) values ($1,'أخوه','966537000913') returning id, number", [org]))).rows[0];
    const theirs = (await as({ userId: outsider }, (q) => q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'غريب','966537000914') returning id", [other]))).rows[0];
    const id = await idOf(await submit({ phone: "966537000915" }));
    await expectDenied(as({ userId: owner }, (q) => q("select public.confirm_service_request($1, $2, $3, null)", [id, theirs.id, plusDays(1)])), /client/);
    const out = await as({ userId: owner }, async (q) => (await q<{ r: { client: string } }>("select public.confirm_service_request($1, $2, $3, null) as r", [id, mine.id, plusDays(1)])).rows[0].r);
    expect(out.client).toBe(mine.number);
  });

  it("the request keeps the time it was finally booked for", async () => {
    const id = await idOf(await submit({ phone: "966537000925" }));
    await as({ userId: owner }, (q) => q("select public.confirm_service_request($1, null, $2, '17:15')", [id, workday(5)]));
    const r = await asAdmin((q) => q<{ d: string; t: string }>("select visit_date::text d, visit_time::text t from public.service_requests where id = $1", [id]));
    expect(r.rows[0]).toEqual({ d: workday(5), t: "17:15:00" });
  });

  it("needs clients.manage, a request still new, and a day that isn't past", async () => {
    const id = await idOf(await submit({ phone: "966537000916" }));
    await expectDenied(as({ userId: viewer }, (q) => q("select public.confirm_service_request($1, null, $2, null)", [id, plusDays(1)])), /not allowed/);
    await expectDenied(as({ userId: outsider }, (q) => q("select public.confirm_service_request($1, null, $2, null)", [id, plusDays(1)])), /not allowed/);
    await expectDenied(as({ userId: owner }, (q) => q("select public.confirm_service_request($1, null, $2, null)", [id, plusDays(-1)])), /invalid date/);
    await as({ userId: owner }, (q) => q("select public.confirm_service_request($1, null, $2, null)", [id, plusDays(1)]));
    await expectDenied(as({ userId: owner }, (q) => q("select public.confirm_service_request($1, null, $2, null)", [id, plusDays(1)])), /not new/);
  });
});

describe("place and deletion", () => {
  it("an existing client asking for another city without a pin: the place is written on the survey", async () => {
    await as({ userId: owner }, (q) => q("insert into public.clients (organization_id, name, phone, city) values ($1,'تركي','966537000918','الرياض')", [org]));
    const id = await idOf(await submit({ phone: "966537000918", city: "جدة", district: "الشاطئ", lat: null, lng: null, notes: "فيلا ثانية" }));
    const out = await as({ userId: owner }, async (q) => (await q<{ r: { survey: string } }>("select public.confirm_service_request($1, null, $2, null) as r", [id, plusDays(1)])).rows[0].r);
    const s = await asAdmin((q) => q<{ notes: string }>("select notes from public.surveys where number = $1", [out.survey]));
    expect(s.rows[0].notes).toBe("جدة، الشاطئ\nفيلا ثانية");
  });

  it("deleting a client deletes the website requests that made him (PDPL)", async () => {
    const id = await idOf(await submit({ phone: "966537000919" }));
    const out = await as({ userId: owner }, async (q) => (await q<{ r: { client: string } }>("select public.confirm_service_request($1, null, $2, null) as r", [id, plusDays(1)])).rows[0].r);
    const cid = (await asAdmin((q) => q<{ id: string }>("select id from public.clients where number = $1", [out.client]))).rows[0].id;
    await as({ userId: owner }, (q) => q("select public.delete_client($1)", [cid]));
    const left = await asAdmin((q) => q<{ c: string }>("select count(*)::text c from public.service_requests where id = $1", [id]));
    expect(left.rows[0].c).toBe("0");
  });
});

describe("rejecting a request", () => {
  it("records who and why; it can't be confirmed afterwards; a new request from that number starts fresh", async () => {
    const n = await submit({ phone: "966537000920" });
    const id = await idOf(n);
    await expectDenied(as({ userId: viewer }, (q) => q("select public.reject_service_request($1, 'x')", [id])), /not allowed/);
    await as({ userId: owner }, (q) => q("select public.reject_service_request($1, 'خارج نطاق عملنا')", [id]));
    const r = await asAdmin((q) => q<{ status: string; reject_reason: string; decided_by: string }>("select status, reject_reason, decided_by from public.service_requests where id = $1", [id]));
    expect(r.rows[0]).toEqual({ status: "rejected", reject_reason: "خارج نطاق عملنا", decided_by: owner });
    await expectDenied(as({ userId: owner }, (q) => q("select public.confirm_service_request($1, null, $2, null)", [id, plusDays(1)])), /not new/);
    expect(await submit({ phone: "966537000920" })).not.toBe(n);
  });

  it("the owner may delete a rejected request (personal data on request); a confirmed one stays", async () => {
    const id = await idOf(await submit({ phone: "966537000921" }));
    await as({ userId: owner }, (q) => q("select public.reject_service_request($1, null)", [id]));
    await as({ userId: owner }, (q) => q("delete from public.service_requests where id = $1", [id]));
    const conf = await idOf(await submit({ phone: "966537000922" }));
    await as({ userId: owner }, (q) => q("select public.confirm_service_request($1, null, $2, null)", [conf, plusDays(1)]));
    await as({ userId: owner }, (q) => q("delete from public.service_requests where id = $1", [conf]));
    const left = await asAdmin((q) => q<{ c: string }>("select count(*)::text c from public.service_requests where id = $1", [conf]));
    expect(left.rows[0].c).toBe("1");
  });
});

describe("limits", () => {
  it("an open request of any age is updated in place: a number holds one slot at most", async () => {
    const n = await submit({ phone: "966537000930" });
    await asAdmin((q) => q("update public.service_requests set created_at = now() - interval '5 days' where number = $1", [n]));
    expect(await submit({ phone: "966537000930" })).toBe(n);
    const c = await asAdmin((q) => q<{ c: string }>("select count(*)::text c from public.service_requests where phone = '966537000930' and status = 'new'"));
    expect(c.rows[0].c).toBe("1");
  });
  it("the organization takes at most 40 new requests a day (made-up numbers can't lock every slot)", async () => {
    await asAdmin(async (q) => {
      const have = Number((await q<{ c: string }>("select count(*)::text c from public.service_requests where organization_id = $1 and created_at > now() - interval '1 day'", [org])).rows[0].c);
      for (let i = have; i < 40; i++) await q("insert into public.service_requests (organization_id, name, phone, city, services) values ($1,'زائر',$2,'الرياض','{gypsum}')", [org, `96653800${String(i).padStart(4, "0")}`]);
    });
    await expectDenied(submit({ phone: "966537000931" }), /too many requests/);
    await asAdmin((q) => q("update public.service_requests set created_at = now() - interval '2 days' where organization_id = $1 and phone like '96653800%'", [org]));
  });
});

/* Booking from the site (owner, Nov 2026): only open slots, held while the request is new. */
describe("survey slots", () => {
  const day = () => workday(20);
  it("a held slot is taken for everyone else, and so is anything closer than the gap (90 min)", async () => {
    const d = day();
    await submit({ phone: "966537000940", date: d, time: "11:30" });
    await expectDenied(submit({ phone: "966537000941", date: d, time: "11:30" }), /slot taken/);
    // 10:00 and 13:00 are exactly 90 minutes away: open
    await submit({ phone: "966537000942", date: d, time: "10:00" });
    await submit({ phone: "966537000943", date: d, time: "13:00" });
  });
  it("refuses a time off the grid, after hours, a Friday or a day beyond the window", async () => {
    const d = workday(21);
    await expectDenied(submit({ phone: "966537000944", date: d, time: "10:30" }), /slot taken/);
    await expectDenied(submit({ phone: "966537000944", date: d, time: "16:00" }), /slot taken/);
    let f = plusDays(1);
    while (!isFriday(f)) f = new Date(new Date(`${f}T12:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);
    await expectDenied(submit({ phone: "966537000944", date: f, time: "10:00" }), /slot taken/);
    await expectDenied(submit({ phone: "966537000944", date: workday(31), time: "10:00" }), /slot taken/);
  });
  it("a survey booked by staff blocks its time too", async () => {
    const d = workday(22);
    await as({ userId: owner }, async (q) => {
      const c = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'حجز','966537000945') returning id", [org])).rows[0].id;
      // staff book at any time, off the grid too: 12:15 is within 90 minutes of 11:30 and 13:00
      await q("insert into public.surveys (organization_id, client_id, visit_date, visit_time) values ($1,$2,$3,'12:15')", [org, c, d]);
    });
    await expectDenied(submit({ phone: "966537000946", date: d, time: "11:30" }), /slot taken/);
    await expectDenied(submit({ phone: "966537000946", date: d, time: "13:00" }), /slot taken/);
    await submit({ phone: "966537000946", date: d, time: "14:30" });
  });
  it("rejecting a request frees its slot", async () => {
    const d = workday(23);
    const id = await idOf(await submit({ phone: "966537000947", date: d, time: "14:30" }));
    await expectDenied(submit({ phone: "966537000948", date: d, time: "14:30" }), /slot taken/);
    await as({ userId: owner }, (q) => q("select public.reject_service_request($1, null)", [id]));
    await submit({ phone: "966537000948", date: d, time: "14:30" });
  });
  it("moving the time tells staff again; keeping it doesn't", async () => {
    const d = workday(25);
    const n = await submit({ phone: "966537000952", date: d, time: "10:00" });
    await submit({ phone: "966537000952", date: d, time: "10:00", notes: "تصحيح" });
    await submit({ phone: "966537000952", date: d, time: "13:00" });
    const k = await asAdmin((q) => q<{ moved: boolean | null }>("select (params->>'moved')::boolean moved from public.notifications where kind = 'service_request' and params->>'number' = $1 order by created_at", [n]));
    expect(k.rows.map((x) => !!x.moved)).toEqual([false, true]);
  });
  it("the visitor changing his own open request may keep or move his slot", async () => {
    const d = workday(24);
    const n = await submit({ phone: "966537000949", date: d, time: "10:00" });
    expect(await submit({ phone: "966537000949", date: d, time: "10:00", notes: "تعديل" })).toBe(n);
    expect(await submit({ phone: "966537000949", date: d, time: "11:30" })).toBe(n);
    // 10:00 is free again
    await submit({ phone: "966537000950", date: d, time: "10:00" });
  });
  it("the page reads the settings and busy times only — no names or phones", async () => {
    const r = await as("service_role", async (q) => (await q<{ b: Record<string, unknown> }>("select public.site_booking($1) as b", [org])).rows[0].b);
    expect(r).toMatchObject({ day_start: "10:00", day_end: "16:00", slot_minutes: 90, days_ahead: 30, work_days: [6, 0, 1, 2, 3, 4] });
    expect(JSON.stringify(r)).not.toMatch(/9665|أبو فهد/);
    expect((r.busy as { date: string; time: string }[]).some((x) => x.time === "11:30")).toBe(true);
    await expectDenied(as({ userId: owner }, (q) => q("select public.site_booking($1)", [org])), /permission denied/);
  });
});

describe("booking settings", () => {
  it("settings.manage edits them; a viewer only reads", async () => {
    await expectDenied(as({ userId: viewer }, (q) => q("update public.booking_settings set slot_minutes = 60 where organization_id = $1", [org])).then((r) => {
      if (!r.rowCount) throw new Error("denied by RLS");
    }), /denied|permission/);
    const read = await as({ userId: viewer }, (q) => q("select slot_minutes from public.booking_settings where organization_id = $1", [org]));
    expect(read.rows).toHaveLength(1);
  });
  it("with service cities set, a request from another city is refused", async () => {
    await as({ userId: owner }, (q) => q("update public.booking_settings set cities = '{الرياض,الخرج}' where organization_id = $1", [org]));
    await expectDenied(submit({ phone: "966537000951", city: "جدة" }), /invalid city/);
    await submit({ phone: "966537000951", city: "الخرج" });
    await as({ userId: owner }, (q) => q("update public.booking_settings set cities = '{}' where organization_id = $1", [org]));
  });
  it("refuses an end before the start and a gap outside 30–300 minutes", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("update public.booking_settings set day_end = '09:00' where organization_id = $1", [org])), /booking_settings_hours/);
    await expectDenied(as({ userId: owner }, (q) => q("update public.booking_settings set slot_minutes = 10 where organization_id = $1", [org])), /slot_minutes/);
  });
});

describe("services on the site", () => {
  it("settings.manage picks which services the site shows; a hidden one can't be requested", async () => {
    await expectDenied(as({ userId: viewer }, (q) => q("select public.set_site_services($1, array['gypsum'])", [org])), /not allowed/);
    await as({ userId: owner }, (q) => q("select public.set_site_services($1, array['gypsum'])", [org]));
    const shown = await asAdmin((q) => q<{ code: string; show_on_site: boolean }>("select code, show_on_site from public.services where organization_id = $1 order by code", [org]));
    expect(shown.rows).toEqual([{ code: "gypsum", show_on_site: true }, { code: "interior-paint", show_on_site: false }]);
    await expectDenied(submit({ phone: "966537000960", services: ["interior-paint"] }), /invalid service/);
    await submit({ phone: "966537000960", services: ["gypsum"] });
    await as({ userId: owner }, (q) => q("select public.set_site_services($1, array['gypsum','interior-paint'])", [org]));
  });
  it("a paused service keeps its choice; nobody flips it outside the settings", async () => {
    await as({ userId: owner }, (q) => q("update public.services set is_active = false where organization_id = $1 and code = 'interior-paint'", [org]));
    await as({ userId: owner }, (q) => q("select public.set_site_services($1, array['gypsum'])", [org]));
    await as({ userId: owner }, (q) => q("update public.services set is_active = true where organization_id = $1 and code = 'interior-paint'", [org]));
    const r = await asAdmin((q) => q<{ show_on_site: boolean }>("select show_on_site from public.services where organization_id = $1 and code = 'interior-paint'", [org]));
    expect(r.rows[0].show_on_site).toBe(true);
    await expectDenied(as({ userId: owner }, (q) => q("update public.services set show_on_site = false where organization_id = $1 and code = 'gypsum'", [org])), /company settings/);
  });
});
