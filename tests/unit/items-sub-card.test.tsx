import { describe, expect, it, vi } from "vitest";
import { ItemsEditorView } from "@/components/items/items-editor";
import { SAMPLE_ITEMS_EDITOR } from "@/app/dev/preview/sample-items";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/quotations/new", useSearchParams: () => new URLSearchParams() }));

/** Who supplies and installs an items quote, and how we pay him (owner, Dec 2026). */
describe("the items editor names its subcontractor and his payments", () => {
  it("the service's subcontractors come first; his payments follow the client's percentages until edited", () => {
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} />);
    expect(html).toContain("مقاول التوريد والتركيب");
    expect(html.indexOf("عدسة رؤيا الأمنية")).toBeLessThan(html.indexOf("مؤسسة الإتقان للجبس"));
    expect(html).toContain("مقاولو هذي الخدمة");
    expect(html).toContain("بنفس نسب دفعات العميل");
    // 60 % at acceptance, 40 % when the last stage is received (the sample's client payments)
    const list = html.slice(html.indexOf('data-testid="items-sub-terms-default"'));
    expect(list).toContain("عند الموافقة على العرض");
    expect(list).toMatch(/عند استلام العميل مرحلة ⁨التسليم⁩/);
    expect(list).toContain("60");
    expect(list).toContain("40");
    expect(html).not.toContain('data-testid="items-sub-missing"');
  });

  it("no subcontractor: said plainly — the quote can't go to the client without one", () => {
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} sub={{ id: null, terms: null }} />);
    expect(html).toContain("العرض ما ينرسل للعميل بدون مقاول");
    expect(html).not.toContain("بنفس نسب دفعات العميل");
  });

  it("his own terms are listed by stage, with the stages to choose from", () => {
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} sub={{ id: "sub1", terms: [{ percent: 50, event: "signing" }, { percent: 40, event: "stage", stage: "توريد الأجهزة" }, { percent: 10, event: "stage", stage: "التسليم" }] }} />);
    expect(html.match(/data-testid="items-sub-term"/g)).toHaveLength(3);
    expect(html).toContain("المجموع 100%");
    expect(html).toContain("عند استلام العميل مرحلة البرمجة والتشغيل");
  });

  it("«none» is offered only while none is picked; a quote whose subcontractor was stopped says so (review, Dec 2026)", () => {
    const pickList = (html: string) => html.match(/data-testid="items-sub-pick"[\s\S]*?<\/select>/)?.[0] ?? "";
    const picked = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} />);
    expect(pickList(picked)).not.toMatch(/<option value=""/);
    const stopped = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} sub={{ id: null, terms: null, stopped: true }} />);
    expect(stopped).toContain('data-testid="items-sub-stopped"');
    expect(pickList(stopped)).toMatch(/<option value=""/);
  });

  it("a subcontractor with his VAT number on file: his VAT is counted on every line, nothing asked per line", () => {
    const withVat = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} sub={{ id: "sub2", terms: null }} />);
    expect(withVat).not.toContain('data-testid="items-sub-vat"');
    const without = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} />);
    expect(without).toContain('data-testid="items-sub-vat"');
  });
});

import { QuoteView } from "@/components/quotes/quote-views";
import { SAMPLE_ITEMS_QUOTE } from "@/app/dev/preview/sample-items";
import { SAMPLE_ORG } from "@/app/dev/preview/sample-quotes";

describe("the items quote page names its subcontractor", () => {
  it("his name and payments; none → said before sending, with a way to pick him", () => {
    const html = render(<QuoteView detail={SAMPLE_ITEMS_QUOTE} org={SAMPLE_ORG} warrantyMonths={12} />);
    expect(html).toContain("عدسة رؤيا الأمنية");
    expect(html).toMatch(/50% عند الموافقة على العرض، 40% عند استلام العميل مرحلة ⁨توريد الأجهزة⁩/);
    const none = render(<QuoteView detail={{ ...SAMPLE_ITEMS_QUOTE, itemsSub: { name: null, terms: null } }} org={SAMPLE_ORG} warrantyMonths={12} />);
    expect(none).toContain("بدون مقاول");
    expect(none).toContain("اختر المقاول");
    // without costs.view: his name only — never «the client's percentages» (his terms are hidden, not absent),
    // and no «can't be sent» warning to who can't pick one
    const hidden = render(<QuoteView detail={{ ...SAMPLE_ITEMS_QUOTE, itemsSub: { name: "عدسة رؤيا الأمنية", terms: null, termsHidden: true, canPick: false } }} org={SAMPLE_ORG} warrantyMonths={12} />);
    expect(hidden).toContain("عدسة رؤيا الأمنية");
    expect(hidden).not.toContain("بنفس نسب دفعات العميل");
    const cantPick = render(<QuoteView detail={{ ...SAMPLE_ITEMS_QUOTE, itemsSub: { name: null, terms: null, termsHidden: true, canPick: false } }} org={SAMPLE_ORG} warrantyMonths={12} />);
    expect(cantPick).not.toContain('data-testid="quote-needs-sub"');
  });
});

import { fileNeeds, type FileState } from "@/lib/project-file";

describe("an order accepted with no subcontractor (Q-2026-005)", () => {
  const base: FileState = {
    status: "accepted", handedOver: false, started: true,
    can: { execution: true, manageProject: true, contract: true, manageContract: true, money: true, finance: true, costs: true, decide: true },
  };
  it("the project file asks to link him (the quote page), only for who can quote with costs", () => {
    expect(fileNeeds({ ...base, orderNoSub: "Q-2026-005" }).map((n) => n.key)).toContain("linkSub");
    expect(fileNeeds({ ...base, orderNoSub: "Q-2026-005", can: { ...base.can, costs: false } }).map((n) => n.key)).not.toContain("linkSub");
    expect(fileNeeds({ ...base, orderNoSub: null }).map((n) => n.key)).not.toContain("linkSub");
  });

  it("the quote page offers linking him with his payments", () => {
    const detail = { ...SAMPLE_ITEMS_QUOTE, quote: { ...SAMPLE_ITEMS_QUOTE.quote, status: "accepted" as const }, itemsSub: { name: null, terms: null, link: { quoteId: "q1", quoteNumber: "Q-2026-005", subs: [{ id: "sub1", name: "عدسة رؤيا الأمنية", vat: true, onService: true }], stages: [{ name: "التسليم", payment_event: "handover" }], payments: [{ percent: 100, event: "signing" as const }], cost: 5550, vatPercent: 15, markedCost: 0, clientAdvance: null, received: [], accepted: true, current: null } } };
    const html = render(<QuoteView detail={detail} org={SAMPLE_ORG} warrantyMonths={12} />);
    expect(html).toContain("اربط مقاول التوريد والتركيب");
    expect(html).toContain('data-testid="order-needs-sub"');
  });

  it("an offer out and not answered: «تغيير المقاول» on his line, no «accepted without one» notice, no edit link (owner, Dec 2026 — no new version)", () => {
    const link = { quoteId: "q1", quoteNumber: "Q-2026-011", subs: [{ id: "sub1", name: "عدسة رؤيا الأمنية", vat: true, onService: true }], stages: [{ name: "التسليم", payment_event: "handover" }], payments: [{ percent: 100, event: "signing" as const }], cost: 5550, vatPercent: 15, markedCost: 0, clientAdvance: null, received: [], accepted: false, current: { id: "sub1", terms: null } };
    const html = render(<QuoteView detail={{ ...SAMPLE_ITEMS_QUOTE, canManage: true, itemsSub: { ...SAMPLE_ITEMS_QUOTE.itemsSub!, link } }} org={SAMPLE_ORG} warrantyMonths={12} actions={{ issue: async () => ({ ok: true }), decide: async () => ({ ok: true }), linkSub: async () => ({ ok: true }) }} />);
    expect(html).toContain('data-testid="offer-link-sub"');
    expect(html).toContain("تغيير المقاول");
    expect(html).not.toContain('data-testid="order-needs-sub"');
    // with no subcontractor yet the same button links one (never the editor, which makes a new version)
    const none = render(<QuoteView detail={{ ...SAMPLE_ITEMS_QUOTE, canManage: true, itemsSub: { name: null, terms: null, canPick: true, link: { ...link, current: null } } }} org={SAMPLE_ORG} warrantyMonths={12} actions={{ issue: async () => ({ ok: true }), decide: async () => ({ ok: true }), linkSub: async () => ({ ok: true }) }} />);
    expect(none).toContain("اربط مقاول التوريد والتركيب");
    expect(none).not.toContain("اختر المقاول");
  });
});
