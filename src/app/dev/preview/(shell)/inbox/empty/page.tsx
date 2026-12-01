import { InboxView } from "@/components/inbox/inbox-view";

export default function P() {
  return <InboxView data={{ threads: [], selected: null, connected: true, today: "2026-12-01" }} base="/dev/preview/inbox" poll={false} />;
}
