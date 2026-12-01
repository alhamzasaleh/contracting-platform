import { InboxView } from "@/components/inbox/inbox-view";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_THREADS, sampleInbox } from "../../../sample-inbox";

/** A conversation open (the layout check opens it at every width). */
export default function P() {
  return <InboxView data={sampleInbox(SAMPLE_THREADS[0].id)} base="/dev/preview/inbox" onReply={previewNoop} onMarkRead={previewNoop} poll={false} />;
}
