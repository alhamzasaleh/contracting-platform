import type { Facade } from "@/lib/survey/facade";
import type { ClientDetail, ClientListItem, SurveyDetail } from "@/lib/data/clients";

/** Illustrative clients, survey and rooms for the design preview only. */
export const SAMPLE_CLIENTS: ClientListItem[] = [
  { id: "c1", number: "CL-2026-003", name: "أبو محمد العتيبي", phone: "966551234567", city: "الرياض", surveys: 1, quotes: 2, created_at: "2026-11-20T09:00:00Z" },
  { id: "c2", number: "CL-2026-002", name: "شركة البناء المتقن", phone: "966501112233", city: "الرياض", surveys: 2, quotes: 1, created_at: "2026-11-12T09:00:00Z" },
  { id: "c3", number: "CL-2026-001", name: "م. سارة القحطاني", phone: "966537000044", city: "الخرج", surveys: 0, quotes: 0, created_at: "2026-11-02T09:00:00Z" },
];

export const SAMPLE_CLIENT_DETAIL: ClientDetail = {
  pageAllowed: true,
  pageLink: { active: true, expires_at: "2027-12-07T00:00:00Z", first_seen_at: "2026-12-03T10:00:00Z" },
  client: { id: "c1", number: "CL-2026-003", name: "أبو محمد العتيبي", phone: "966551234567", city: "الرياض", district: "النرجس", id_number: "1012345678", location_url: "https://maps.app.goo.gl/example", latitude: 24.8031, longitude: 46.6105, notes: "فيلا دورين، يفضّل التواصل بالواتساب بعد العصر.", marketer_id: "mk1" },
  marketers: [{ id: "mk1", number: "MK-2026-001", name: "سعد بن فهد الدوسري", is_active: true, commission_percent: 5 }],
  canOpenPartners: true,
  surveys: [{ id: "s1", number: "SV-2026-004", title: "فيلا النرجس", mode: "rooms", visit_date: "2026-11-21", visit_time: "09:30:00", ownSite: true, rooms: 6 }],
  quotes: [
    { id: "q1", number: "Q-2026-007", service: "gypsum", status: "issued", version: 2, total: 31840, created_at: "2026-11-21T10:00:00Z" },
    { id: "q2", number: "Q-2026-008", service: "interior", status: "draft", version: 1, total: 28400, created_at: "2026-11-21T11:00:00Z" },
  ],
  contracts: [
    { number: "C-2026-003", service: "gypsum", status: "accepted", total: 31840, openMaintenance: 1 },
    { number: "C-2026-005", service: "interior", status: "sent", total: 28400, openMaintenance: 0 },
  ],
  balance: { billed: 33640, received: 12800, outstanding: 20840 },
  invoices: [
    { number: "INV-2026-004", total: 12000, issue_date: "2026-11-19" },
    { number: "INV-2026-006", total: 1800, issue_date: "2026-11-22" },
  ],
  canViewProjects: true,
  waThread: { id: "a0000000-0000-4000-8000-000000000001", unread: 2 },
};

const r = (id: string, name: string, L: number, W: number, extra: Partial<SurveyDetail["rooms"][number]> = {}) => ({
  id, name, unit_label: "الدور الأرضي", length_m: L, width_m: W, height_m: 3.2, openings_m2: 4,
  gypsum_ceiling: true, ceiling_board: "normal" as const, paint_walls: true, paint_ceiling: true, wall_zone: "normal" as const, c_along: null,
  parts: [], open_m: 0, area_m2: null, perimeter_m: null, ...extra,
});

export const SAMPLE_SURVEY: SurveyDetail = {
  survey: { id: "s1", number: "SV-2026-004", title: "فيلا النرجس", mode: "rooms", visit_date: "2026-11-21", visit_time: "09:30:00", latitude: 24.8031, longitude: 46.6105, site_city: "الرياض", site_district: "النرجس", notes: null, totals: { partitions: 24, troughM: 30, shadowM: 40, hatches: { "40x40": 2 }, colours: 2, facade: 420 } },
  client: { id: "c1", number: "CL-2026-003", name: "أبو محمد العتيبي", latitude: 24.7136, longitude: 46.6753, city: "الرياض", district: "العليا" },
  rooms: [
    r("r1", "المجلس", 8, 6, { openings_m2: 8 }),
    r("r2", "الصالة", 7, 6, { c_along: "width" }),
    r("r3", "المطبخ", 5, 4, { ceiling_board: "fire" }),
    r("r4", "حمام الضيوف", 2.5, 2, { ceiling_board: "moisture", wall_zone: "wet", openings_m2: 2 }),
    r("r5", "غرفة النوم", 5, 4.5, { unit_label: "الدور الأول", wall_zone: "decorative" }),
    // one room with its closet recess (owner, Dec 2026): the shared side is no wall
    r("r7", "غرفة نوم الضيوف (F1-08)", 4.4, 3.9, { unit_label: "الدور الأول", parts: [{ kind: "add", length: 1.3, width: 0.55, open: 1.3 }] }),
    r("r6", "المخزن", 3, 2, { gypsum_ceiling: false, paint_ceiling: false }),
  ],
};

/** Design preview: the façades read from sample elevation sheets (review step of «قراءة الواجهات من المخطط»). */
export const SAMPLE_FACADES: Facade[] = [
  {
    code: "E01", dir: "east", include: true,
    parts: [
      { id: "e1", name: "الكتلة الرئيسية — الأرضي والأول", material: "paint", width_m: 10.86, height_m: 9.3, count: 1, include: true },
      { id: "e2", name: "دروة السطح", material: "paint", width_m: 10.86, height_m: 1.1, count: 1, include: true },
      { id: "e3", name: "الملحق", material: "paint", width_m: 5.4, height_m: 3.3, count: 1, include: true },
      { id: "e4", name: "السور", material: "paint", width_m: 12.2, height_m: 2.2, count: 1, include: false },
    ],
    openings: [
      { id: "eo1", part: "e1", kind: "window", width_m: 1.6, height_m: 1.8, count: 3 },
      { id: "eo2", part: "e1", kind: "window", width_m: 0.6, height_m: 1.8, count: 1 },
      // the fence gate: subtracted only while the fence is counted
      { id: "eo3", part: "e4", kind: "door", width_m: 3, height_m: 2, count: 1 },
    ],
    notes: [],
  },
  {
    code: "E02", dir: "west", include: true,
    parts: [
      { id: "w1", name: "الكتلة الرئيسية", material: "paint", width_m: 13.05, height_m: 9.3, count: 1, include: true },
      { id: "w2", name: "تكسية حجر — المدخل", material: "stone", width_m: 2.8, height_m: 9.3, count: 1, include: true },
      { id: "w3", name: "واجهة زجاج", material: "glass", width_m: 3.6, height_m: 6.1, count: 1, include: true },
    ],
    openings: [{ id: "wo1", part: "w1", kind: "door", width_m: 1.2, height_m: 2.4, count: 1 }, { id: "wo2", part: "w1", kind: "window", width_m: null, height_m: 1.8, count: 2 }],
    notes: ["عرض شباكين ما انقرى من المخطط."],
  },
];

/** The client's own page (/c/<CL>/<token>) with sample projects at every step. */
export const SAMPLE_CLIENT_PAGE: import("@/lib/client-page-shared").ClientPageData = {
  org: { name: "مؤسسة لاست كوت", legal_name: null, phone: "966551234567", whatsapp: "966552972200", brand: { primary: "#B5653E", accent: "#D9CBB5" } },
  client: { number: "CL-2026-004", name: "عبدالله بدر السهلي" },
  expires_at: "2027-12-07T00:00:00Z",
  projects: [
    { number: "Q-2026-002", kind: "quote", title: "مجلس السهلي", service: "exterior", status: "issued", decision: null, date: "2026-12-14", handover_at: null, warranty_end: null },
    { number: "C-2026-004", kind: "contract", title: "فيلا النرجس", service: "interior", status: "sent", decision: "accepted", date: "2026-12-20", handover_at: null, warranty_end: null },
    { number: "C-2026-003", kind: "contract", title: "ملحق الاستراحة", service: "gypsum", status: "accepted", decision: "accepted", date: "2026-11-21", handover_at: null, warranty_end: null },
    { number: "C-2026-001", kind: "contract", title: null, service: "interior", status: "accepted", decision: null, date: "2026-06-01", handover_at: "2026-07-01T10:00:00Z", warranty_end: "2099-01-01" },
  ],
};
