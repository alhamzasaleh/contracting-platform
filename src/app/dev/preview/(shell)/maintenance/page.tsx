import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/shell/app-shell";
import { ProjectsTabs } from "@/components/projects/project-views";
import { MaintenanceView } from "@/components/projects/maintenance-view";
import type { MaintenancePageData } from "@/lib/data/maintenance";
import { previewNoop } from "../../preview-actions";

const ago = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
const ph = (c: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="${c}"/></svg>`)}`;
const inDays = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);

const DATA: MaintenancePageData = {
  canManage: true,
  canSeeCost: true,
  subLinks: true,
  members: [{ id: "u1", name: "صالح العتيبي" }, { id: "u2", name: "محمد القحطاني · مشرف" }],
  names: { u1: "صالح العتيبي", u2: "محمد القحطاني · مشرف" },
  requests: [
    { id: "m1", number: "MR-2026-003", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "ظهر شق بسيط في سقف المجلس جهة الشباك.", photos: [ph("#d9cbb5"), ph("#b5653e")], photo_paths: ["o/c/client/1.jpg", "o/c/client/2.jpg"], source: "client", status: "open", assigned_to: null, covered: true, cost: 0, reply: null, internal_note: null, created_at: ago(0.2), resolved_at: null, client_confirmed_at: null, subs: [{ number: "SC-2026-008", name: "مقاول الجبس القديم", scope: "أسقف جبس المجلس" }],
      warrantyActive: true, forwardTo: [{ id: "s8", name: "مقاول الجبس القديم", reachable: true, link_live: true }, { id: "s9", name: "مؤسسة الإتقان للدهانات", reachable: false, link_live: false }], forwards: [] },
    { id: "m2", number: "MR-2026-002", contract: "C-2026-001", client: "أم خالد", client_phone: "966537000055", body: "تقشر في دهان دورة المياه.", photos: [], source: "client", status: "in_progress", assigned_to: "u2", covered: true, cost: 180, reply: "بنمر الأحد الصبح", internal_note: "رطوبة من السباكة، نتأكد قبل الدهان", created_at: ago(3), resolved_at: null, client_confirmed_at: null, warrantyActive: true,
      forwardTo: [{ id: "s7", name: "مؤسسة الإتقان للدهانات", reachable: true, link_live: true }],
      forwards: [
        { id: "f1", sub_name: "مؤسسة الإتقان للدهانات", sub_number: "SC-2026-007", body: "تقشر في دهان دورة المياه.", status: "declined", visit_on: null, decline_reason: "مسافر هالأسبوع", answered_at: ago(2.5), done_at: null, done_photos: [], withdraw_reason: null, withdrawn_at: null, created_at: ago(2.8) },
        { id: "f2", sub_name: "مؤسسة الإتقان للدهانات", sub_number: "SC-2026-007", body: "تقشر في دهان دورة المياه.", status: "done", visit_on: inDays(-1), decline_reason: null, answered_at: ago(2), done_at: ago(0.5), done_photos: [ph("#efebe3")], withdraw_reason: null, withdrawn_at: null, created_at: ago(2.2) },
      ] },
    { id: "m3", number: "MR-2026-001", contract: "C-2026-001", client: "أم خالد", client_phone: "966537000055", body: "باب الصيانة في الممر ما يقفل.", photos: [], source: "staff", status: "closed", assigned_to: "u2", covered: true, cost: 60, reply: "تم تعديل باب الصيانة", internal_note: null, created_at: ago(20), resolved_at: ago(18), client_confirmed_at: ago(17), closed_at: ago(17) },
    { id: "m4", number: "MR-2026-005", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "صوت طقطقة في السقف المعلّق.", photos: [], source: "client", status: "closed", assigned_to: "u2", covered: true, cost: 0, reply: "تمت المعاينة: تمدد حراري طبيعي، لا يحتاج إصلاح", internal_note: null, created_at: ago(30), resolved_at: null, client_confirmed_at: null, closed_at: ago(29), closed_by: "u2" },
    { id: "m5", number: "MR-2026-004", contract: "C-2026-001", client: "أم خالد", client_phone: "966552223344", body: "خدش في دهان الصالة بعد نقل الأثاث.", photos: [], source: "client", status: "rejected", assigned_to: "u1", covered: false, cost: 0, reply: "الخدش من نقل الأثاث وليس عيباً في التنفيذ، ونقدر نصلحه بتكلفة بسيطة.", internal_note: null, created_at: ago(8), resolved_at: null, client_confirmed_at: null, closed_at: ago(7), closed_by: "u1" },
  ],
  warranties: [
    { number: "C-2026-002", client: "أبو فهد", handover_at: ago(40), warranty_end: inDays(140), active: true },
    { number: "C-2026-001", client: "أم خالد", handover_at: ago(90), warranty_end: inDays(90), active: true },
  ],
};

export default async function PreviewMaintenance({ searchParams }: { searchParams: Promise<{ r?: string; contract?: string }> }) {
  const t = await getTranslations("maintenance");
  const { r, contract } = await searchParams;
  return (
    <div>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <ProjectsTabs base="/dev/preview" subs />
      <MaintenanceView data={DATA} focus={r ?? null} contract={typeof contract === "string" && /^C-\d{4}-\d{3,6}$/.test(contract) ? contract : null} base="/dev/preview" actions={{ update: previewNoop, create: previewNoop, forward: previewNoop, withdraw: previewNoop }} />
    </div>
  );
}
