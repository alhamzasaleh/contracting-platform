import { SurveyView } from "@/components/clients/survey-view";
import type { PlanDoubt } from "@/lib/survey/plan";
import { SAMPLE_SURVEY, SAMPLE_FACADES } from "../../../sample-clients";
import { previewMapLink, previewNoop, previewPlace } from "../../../preview-actions";

export default function P() {
  return <SurveyView
      detail={{ ...SAMPLE_SURVEY, canDelete: true, quotes: 1, builtQuotes: [{ number: "Q-2026-007", service: "gypsum", status: "issued", clientDecision: "changes_requested" }] }}
      canManage
      canQuote
      base="/dev/preview"
      facadeSample={SAMPLE_FACADES}
      siteActions={{ saveSite: previewNoop, readLink: previewMapLink, readPlace: previewPlace }}
      planSample={[
        {
          page: 8,
          floor: "الدور الأرضي",
          conflicts: ["جدول التشطيبات يذكر GF-01 و GF-02 و GF-04 وهي غير موجودة في المسقط"],
          rooms: [
            { label: "GF-07", name: "مجلس", unit_label: "الدور الأرضي", length_m: 6.2, width_m: 4.5, confirmed: true, parts: [], open_m: 0, finish: true, curved: false, doubts: [] as PlanDoubt[], notes: [] as string[] },
            { label: "GF-06", name: "غرفة طعام", unit_label: "الدور الأرضي", length_m: 4.9, width_m: 4.6, confirmed: true, parts: [], open_m: 0, finish: true, curved: false, doubts: [] as PlanDoubt[], notes: [] as string[] },
            // an open-plan family area with its corridor as one room (owner, Dec 2026)
            { label: "GF-11", name: "ردهة وجلسة العائلة", unit_label: "الدور الأرضي", length_m: 8.1, width_m: 3, confirmed: false, parts: [{ kind: "add" as const, length: 3.5, width: 1.8, open: 1.8 }], open_m: 2.4, finish: true, curved: false, doubts: ["wallUnclear"] as PlanDoubt[], notes: ["الحد العلوي عند خط الدرج"] },
            { label: "GF-03", name: "مغسلة", unit_label: "الدور الأرضي", length_m: 1.9, width_m: 1.7, confirmed: true, parts: [], open_m: 0, finish: true, curved: false, doubts: ["sameTag"] as PlanDoubt[], notes: [] as string[] },
            { label: "GF-03", name: "مغسلة (جزء 2)", unit_label: "الدور الأرضي", length_m: 1.8, width_m: 1.7, confirmed: true, parts: [], open_m: 0, finish: true, curved: false, doubts: ["sameTag"] as PlanDoubt[], notes: [] as string[] },
            { label: "GF-09", name: "مصعد", unit_label: "الدور الأرضي", length_m: 1.6, width_m: 1.6, confirmed: true, parts: [], open_m: 0, finish: false, curved: false, doubts: [] as PlanDoubt[], notes: [] as string[] },
          ],
        },
        {
          page: 9,
          floor: "الدور الأول",
          conflicts: [],
          rooms: [
            // the bedroom with its closet recess: one room, sure of it
            { label: "F1-08", name: "غرفة نوم", unit_label: "الدور الأول", length_m: 4.4, width_m: 3.9, confirmed: true, parts: [{ kind: "add" as const, length: 1.3, width: 0.55, open: 1.3 }], open_m: 0, finish: true, curved: false, doubts: [] as PlanDoubt[], notes: [] as string[] },
            // the master bedroom with its dressing room folded in; its bath stays its own (wet) area under it (owner, Dec 2026: «تندمج في غرفتها»)
            { label: "F1-17", name: "غرفة النوم الرئيسية", unit_label: "الدور الأول", length_m: 7.5, width_m: 5.72, confirmed: true, parts: [{ kind: "add" as const, length: 2.9, width: 2.2, open: 0 }], open_m: 0, finish: true, curved: false, doubts: ["lowConfidence"] as PlanDoubt[], notes: ["غرفة ملابس: الباب مو واضح"], includes: [{ label: "F1-19", name: "غرفة ملابس" }] },
            { label: "F1-18", name: "حمام", unit_label: "الدور الأول", length_m: 3.1, width_m: 2.4, confirmed: true, parts: [], open_m: 0, finish: true, curved: false, doubts: [] as PlanDoubt[], notes: [] as string[], belongs_to: { label: "F1-17", name: "غرفة النوم الرئيسية" } },
            // the guest bedroom's dressing room whose length wasn't read: typed, then joined by hand
            { label: "F1-09", name: "غرفة ملابس", unit_label: "الدور الأول", length_m: null, width_m: 1.4, confirmed: false, parts: [], open_m: 0, finish: true, curved: false, doubts: ["missingSize", "notJoined"] as PlanDoubt[], notes: [] as string[], belongs_to: { label: "F1-08", name: "غرفة نوم" } },
            { label: "GF-07", name: "مجلس", unit_label: "الدور الأول", length_m: 6.2, width_m: 4.5, confirmed: true, parts: [], open_m: 0, finish: true, curved: false, doubts: ["repeated"] as PlanDoubt[], notes: [] as string[] },
            { label: "F1-04", name: "صالة", unit_label: "الدور الأول", length_m: 4.7, width_m: null, confirmed: false, parts: [], open_m: 0, finish: true, curved: true, doubts: ["missingSize", "curved"] as PlanDoubt[], notes: ["الجدار الشمالي منحني"] },
          ],
        },
      ]}
      aiSample={{
        rooms: [
          { name: "المجلس", unit_label: "الدور الأرضي", length_m: 6, width_m: 5, height_m: 3.2, openings_m2: 4, gypsum_ceiling: true, ceiling_board: "normal", wall_zone: "normal", paint_walls: true, paint_ceiling: true, missing: [] },
          { name: "حمام الضيوف", unit_label: "الدور الأرضي", length_m: 2, width_m: 2.5, height_m: 3.2, openings_m2: 0, gypsum_ceiling: true, ceiling_board: "moisture", wall_zone: "wet", paint_walls: true, paint_ceiling: true, missing: ["height"] },
          { name: "المطبخ", unit_label: null, length_m: 4, width_m: null, height_m: 3.2, openings_m2: 0, gypsum_ceiling: false, ceiling_board: "normal", wall_zone: "wet", paint_walls: true, paint_ceiling: true, missing: ["width", "height"] },
        ],
        totals: { troughM: 12 },
        unclear: ["عرض المطبخ غير مذكور", "ارتفاع الحمام أُخذ من ارتفاع المجلس"],
      }}
    />;
}
