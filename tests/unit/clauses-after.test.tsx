import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {}, replace() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
import { render } from "./helpers/render";
import { ClausesEditor } from "@/components/contracts/clauses-editor";

/** Sara, Dec 2026: a contract without a warranty still offered «الضمان» as the place of a new clause. */
describe("«يُضاف بعد» follows the contract's warranty", () => {
  const options = (html: string) => [...html.matchAll(/<option[^>]*value="([^"]+)"/g)].map((m) => m[1]);
  it("without a warranty: no warranty to add after", () => {
    const html = render(<ClausesEditor value={{}} onChange={() => {}} warranty={0} />);
    expect(options(html)).not.toContain("warranty");
    expect(options(html)).toContain("second");
  });
  it("with a warranty: offered", () => {
    const html = render(<ClausesEditor value={{}} onChange={() => {}} warranty={6} />);
    expect(options(html)).toContain("warranty");
  });
});
