import type { ServiceRequestRow } from "@/components/clients/requests-view";
import { DEFAULT_BOOKING, type BookingConfig, type SiteService } from "@/lib/site";

/** Sample data for the public site and «طلبات الموقع» previews. No real data. */
export const SAMPLE_SITE_SERVICES: SiteService[] = [
  { code: "gypsum", name_ar: "أسقف وجدران جبس بورد", name_en: "Gypsum board ceilings & partitions" },
  { code: "interior-paint", name_ar: "دهانات داخلية", name_en: "Interior paint" },
  { code: "exterior-paint", name_ar: "دهانات خارجية", name_en: "Exterior paint" },
  { code: "plaster", name_ar: "لياسة", name_en: "Plaster" },
  { code: "tiling", name_ar: "بلاط وسيراميك", name_en: "Tiling" },
];

export const SAMPLE_SERVICE_NAMES = Object.fromEntries(SAMPLE_SITE_SERVICES.map((s) => [s.code, s.name_ar]));

const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

export const SAMPLE_REQUESTS: ServiceRequestRow[] = [
  {
    id: "r3", number: "R-2026-003", name: "فهد السبيعي", phone: "966551110022", city: "الرياض", district: "الملقا", services: ["interior-paint", "gypsum"],
    latitude: 24.8031, longitude: 46.6105, visit_date: day(2), visit_time: "14:30", notes: "فيلا دورين جديدة، الدور الأرضي جاهز للدهان.",
    status: "new", reject_reason: null, created_at: "2026-11-29T08:10:00Z", decided_at: null, client: null, survey: null,
  },
  {
    id: "r2", number: "R-2026-002", name: "نورة القحطاني", phone: "966537000088", city: "الخرج", district: null, services: ["exterior-paint"],
    latitude: null, longitude: null, visit_date: day(3), visit_time: "10:00", notes: null,
    status: "new", reject_reason: null, created_at: "2026-11-28T15:40:00Z", decided_at: null, client: null, survey: null,
  },
  {
    id: "r1", number: "R-2026-001", name: "أبو محمد العتيبي", phone: "966551234567", city: "الرياض", district: "النرجس", services: ["gypsum"],
    latitude: 24.8031, longitude: 46.6105, visit_date: "2026-11-24", visit_time: "11:30", notes: "أسقف الصالة والمجالس.",
    status: "confirmed", reject_reason: null, created_at: "2026-11-20T09:00:00Z", decided_at: "2026-11-20T11:00:00Z",
    client: { number: "CL-2026-003", name: "أبو محمد العتيبي" }, survey: { number: "SV-2026-004" },
  },
  {
    id: "r0", number: "R-2026-000", name: "سالم", phone: "966500009999", city: "الدمام", district: null, services: ["tiling"],
    latitude: null, longitude: null, visit_date: null, visit_time: null, notes: null,
    status: "rejected", reject_reason: "خارج المدن اللي نشتغل فيها حالياً", created_at: "2026-11-18T09:00:00Z", decided_at: "2026-11-18T10:00:00Z", client: null, survey: null,
  },
];

/** Booking with three service cities and a few times already held (preview). */
export const SAMPLE_BOOKING: BookingConfig = {
  ...DEFAULT_BOOKING,
  cities: ["الرياض", "الخرج", "الدرعية"],
  busy: [
    { date: day(1), time: "10:00" },
    { date: day(1), time: "13:00" },
    { date: day(2), time: "11:30" },
  ],
};
