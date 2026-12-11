import { describe, expect, it, vi } from "vitest";
import { ItemsEditorView } from "@/components/items/items-editor";
import { SAMPLE_ITEMS_EDITOR } from "@/app/dev/preview/sample-items";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/quotations/new", useSearchParams: () => new URLSearchParams() }));

/** Batch 8 (Sara, Dec 2026): the items editor on a phone. */
describe("items editor", () => {
  it("without VAT or a discount, no «before VAT» line repeating the total", () => {
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} vatPercent={0} />);
    expect(html).not.toContain('data-testid="items-subtotal"');
    const withVat = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} vatPercent={15} />);
    expect(withVat).toContain('data-testid="items-subtotal"');
  });
  it("delete buttons and check boxes are a finger's size, the editor tells the assistant to step aside", () => {
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} />);
    expect(html).not.toMatch(/<button[^>]*class="text-danger"/);
    expect(html).toMatch(/<label class="flex min-h-11[^"]*"><input type="checkbox" class="size-5/);
    expect(html).toContain("data-editor");
  });
});
