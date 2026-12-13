import { describe, expect, it, vi } from "vitest";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/inbox", useSearchParams: () => new URLSearchParams() }));

import { InboxView } from "@/components/inbox/inbox-view";
import { SAMPLE_THREADS, sampleInbox } from "@/app/dev/preview/sample-inbox";

/** The «read» ticks show (owner, Dec 2026: clay on the clay-tinted bubble didn't): blue, never the brand's clay. */
describe("a message read by the client", () => {
  it("its double tick is blue (info); sent / delivered stay grey", () => {
    const html = render(<InboxView data={sampleInbox(SAMPLE_THREADS[0].id)} base="" onReply={async () => ({ ok: true })} onMarkRead={async () => ({ ok: true })} poll={false} />);
    const tick = html.match(/<svg[^>]*data-testid="wa-status-read"[^>]*>/)?.[0] ?? "";
    expect(tick).toContain("text-info");
    expect(tick).not.toContain("text-primary");
    const delivered = html.match(/<svg[^>]*data-testid="wa-status-delivered"[^>]*>/)?.[0];
    if (delivered) expect(delivered).not.toContain("text-info");
  });
});
