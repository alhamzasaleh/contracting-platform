import { RequestsView } from "@/components/clients/requests-view";
import { previewConfirmRequest, previewFindPhone, previewNoop } from "../../../preview-actions";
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
      onFindPhone={previewFindPhone}
      onReject={previewNoop}
      onDelete={previewNoop}
    />
  );
}
