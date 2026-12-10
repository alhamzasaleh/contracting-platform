import type { ProjectFile } from "@/components/projects/project-file";
import type { ContractDetail } from "@/lib/data/contracts";
import type { ProjectDetail } from "@/lib/data/projects";
import { previewNoop, previewShare, previewStageReport } from "./preview-actions";
import { SAMPLE_ORG } from "./sample-quotes";

type Props = React.ComponentProps<typeof ProjectFile>;

/** The project file's preview props (owner, Dec 2026): the same actions as the real page, all no-ops. */
export function contractSide(detail: ContractDetail): NonNullable<Props["contract"]> {
  return {
    detail,
    org: SAMPLE_ORG,
    actions: { send: previewNoop, revoke: previewNoop, cancel: previewNoop, share: previewShare, revokeShare: previewNoop },
    addendaActions: { save: previewNoop, send: previewNoop, cancel: previewNoop, decide: previewNoop, paid: previewNoop, saveCost: previewNoop },
    termsSave: previewNoop,
    requestPayment: previewNoop,
    recordPayment: previewNoop,
    recordProof: previewNoop,
    refundMeasurement: previewNoop,
    transferActions: { confirm: previewNoop, reject: previewNoop },
    hasTransferAccount: true,
  };
}

export function projectSide(data: ProjectDetail): NonNullable<Props["project"]> {
  return {
    data,
    actions: {
      checkIn: previewNoop, uploadPhoto: previewNoop as never, saveProgress: previewNoop, draftReport: previewStageReport, updateNote: previewNoop,
      saveSite: previewNoop, readSiteLink: previewNoop as never, resyncStages: previewNoop as never,
      measure: { save: previewNoop as never, send: previewNoop, remove: previewNoop, refund: previewNoop },
    },
  };
}
