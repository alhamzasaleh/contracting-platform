import { ProjectView } from "@/components/projects/project-views";
import { previewNoop, previewStageReport } from "../../../preview-actions";
import { SAMPLE_PROJECT } from "../../../sample-projects";

/** The service's stages changed, nothing started, but the client's open remark sits on a stage the new list lacks: answer it first. */
export default function P() {
  return (
    <ProjectView
      data={{
        ...SAMPLE_PROJECT,
        stages: SAMPLE_PROJECT.stages.map((s) => ({ ...s, status: "pending" as const, progress: 0, report: null, sent_at: null, deemed_at: null, confirmed_at: null, confirmed_name: null, signed: false, updates: [] })),
        visits: [],
        stageSync: { template: ["حماية الأرضيات والنوافذ", "المعجون", "طبقة الأساس", "الدهان النهائي", "التنظيف والتسليم"], differs: true, started: false, lost_payments: [], open_notes: ["تركيب الألواح"] },
      }}
      base="/dev/preview"
      actions={{
        checkIn: previewNoop, uploadPhoto: previewNoop as never, saveProgress: previewNoop, draftReport: previewStageReport, sendStage: previewNoop, updateNote: previewNoop,
        saveSite: previewNoop, readSiteLink: previewNoop as never, resyncStages: previewNoop as never,
        measure: { save: previewNoop as never, send: previewNoop, remove: previewNoop, refund: previewNoop },
      }}
    />
  );
}
