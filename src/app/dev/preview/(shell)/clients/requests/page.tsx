import { RequestsView } from "@/components/clients/requests-view";
import { previewConfirmRequest, previewNoop } from "../../../preview-actions";
import { SAMPLE_REQUESTS, SAMPLE_SERVICE_NAMES } from "../../../sample-requests";

export default function P() {
  return (
    <RequestsView
      base="/dev/preview"
      rows={SAMPLE_REQUESTS}
      serviceNames={SAMPLE_SERVICE_NAMES}
      canManage
      canDelete
      orgName="مؤسسة لاست كوت"
      onConfirm={previewConfirmRequest}
      onReject={previewNoop}
      onDelete={previewNoop}
    />
  );
}
