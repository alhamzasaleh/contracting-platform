import { InboxView } from "@/components/inbox/inbox-view";
import { previewNoop } from "../../preview-actions";
import { sampleInbox } from "../../sample-inbox";

export default async function P({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  return <InboxView data={sampleInbox(typeof t === "string" ? t : null)} base="/dev/preview/inbox" onReply={previewNoop} onMarkRead={previewNoop} poll={false} />;
}
