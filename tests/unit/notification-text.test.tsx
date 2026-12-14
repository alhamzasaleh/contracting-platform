import { describe, expect, it, vi } from "vitest";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/(app)/notifications/actions", () => ({ markNotificationsRead: vi.fn() }));
vi.mock("@/app/(app)/reports/actions", () => ({ decideFromDashboard: vi.fn() }));

import { useNotificationText } from "@/components/notifications/bell";
import { NOTIFICATION_KINDS, type NotificationItem } from "@/lib/notifications";

/** Review of batch 3: «client opened» showed an empty line in the bell — every kind must have its text. */
const PARAMS = { number: "Q-2026-001", name: "أبو فهد", client: "عميل", days: 3, amount: 100, label: "دفعة", stage: "مرحلة", title: "ملحق", body: "نص", note: "ملاحظة", marketer: "شريك", measurement: "MS-2026-001", contract: "C-2026-001", addendum: "AD-2026-001", count: 2, percent: 10, profit: -5, supplier: "مورد", material: "مادة", size: 18, unit: "L", from: 1, to: 2, doc: "id", kind: "margin", approval_id: "a" };

function All() {
  const text = useNotificationText();
  return (
    <ul>
      {NOTIFICATION_KINDS.map((kind) => {
        const n: NotificationItem = { id: kind, kind, params: PARAMS, link: null, read: false, created_at: "2026-11-29T10:00:00Z" };
        return <li key={kind} data-kind={kind}>{`[${kind}]${text(n) ?? ""}|`}</li>;
      })}
    </ul>
  );
}

describe("bell text", () => {
  it("every notification kind has a non-empty text", () => {
    const html = render(<All />);
    for (const kind of NOTIFICATION_KINDS) expect(html, kind).not.toMatch(new RegExp(`\\[${kind}\\]\\|`));
    expect(html).toContain("فتح العميل أبو فهد عرض السعر");
  });
});

/** Munira (Dec 2026): a subcontractor's payment moved because its stage left the order read as an empty addendum notice. */
import { whatsappText } from "@/lib/notifications";
function Moved() {
  const text = useNotificationText();
  const n: NotificationItem = { id: "m", kind: "agreement_review", params: { number: "C-2026-014", name: "عدسة رؤيا", stage_moved: "البرمجة والتشغيل", stage: "التسليم", seq: 3 }, link: null, read: false, created_at: "2026-12-13T10:00:00Z" };
  return <p>{text(n)}</p>;
}
describe("a subcontractor's payment moved to the final stage", () => {
  it("names the payment, the stage gone and the stage it moved to — bell and WhatsApp", () => {
    const html = render(<Moved />);
    expect(html).toContain("انتقلت الدفعة 3");
    expect(html).toContain("البرمجة والتشغيل");
    expect(html).not.toContain("الملحق");
    const wa = whatsappText("agreement_review", { number: "C-2026-014", name: "عدسة رؤيا", stage_moved: "البرمجة والتشغيل", stage: "التسليم", seq: 3 });
    expect(wa).toContain("انتقلت الدفعة 3 لمقاول الباطن عدسة رؤيا إلى «التسليم»");
    expect(wa).not.toContain("الملحق");
  });
});
