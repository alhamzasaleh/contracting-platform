import { ProjectView } from "@/components/projects/project-views";
import { previewNoop, previewStageReport } from "../../../preview-actions";
import { SAMPLE_PROJECT } from "../../../sample-projects";

export default function P() {
  return (
    <ProjectView
      data={{ ...SAMPLE_PROJECT, stageSync: { template: ["حماية الأرضيات", "المعجون", "التسليم"], differs: true, started: true } }}
      base="/dev/preview"
      actions={{
        checkIn: previewNoop, uploadPhoto: previewNoop as never, saveProgress: previewNoop, draftReport: previewStageReport, sendStage: previewNoop, updateNote: previewNoop,
        saveSite: previewNoop, readSiteLink: previewNoop as never, resyncStages: previewNoop as never,
        measure: { save: previewNoop as never, send: previewNoop, remove: previewNoop, refund: previewNoop },
      }}
    />
  );
}
