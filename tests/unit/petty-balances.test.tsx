import { describe, expect, it, vi } from "vitest";
import { render } from "./helpers/render";
import { PettyCashView } from "@/components/purchases/sub-petty-views";
import { SAMPLE_PETTY } from "@/app/dev/preview/sample-subs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {}, replace() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/*
 * Sara, round 3 (cash sheet piece 2): a finance member limited to some projects reads only part of the ledger — the
 * card, the reimbursement and the return hint follow the database's balance over every project (cash_custody).
 */
describe("petty-cash card balances", () => {
  // Saad's 700 expense sits on a project this member can't see: his ledger shows +500 only
  const partial = { ...SAMPLE_PETTY, entries: SAMPLE_PETTY.entries.filter((e) => e.id !== "e5") };
  it("without finance's balances the card follows the ledger shown", () => {
    const html = render(<PettyCashView data={{ ...partial, balances: null }} />);
    expect(html).not.toContain('data-testid="petty-refund"');
  });
  it("with them, Saad is owed 200 and offered his reimbursement whatever the ledger shown", () => {
    const html = render(<PettyCashView data={{ ...partial, balances: { a1: 675, a2: -200 } }} />);
    expect(html).toContain('data-testid="petty-refund"');
    expect(html).toContain('data-testid="petty-negative"');
  });
});
