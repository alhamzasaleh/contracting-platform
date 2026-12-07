import { describe, expect, it, vi } from "vitest";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

/**
 * Owner, Dec 2026: «غيّرت المراحل لكن ما تظهر» — the project page says when the service's stages
 * changed after the contract was accepted, and offers to take them only while nothing has started.
 */
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const sync = { template: ["حماية الأرضيات", "المعجون", "التسليم النهائي"], differs: true, started: false, lost_payments: [] };
const resync = async () => ({ ok: true as const, data: { count: 3 } });

describe("the project page and the service's stages", () => {
  it("says nothing when they match", async () => {
    const { StageSyncCard } = await import("@/components/projects/project-views");
    expect(render(<StageSyncCard contractId="c1" sync={{ ...sync, differs: false }} canManage resync={resync} />)).toBe("");
    expect(render(<StageSyncCard contractId="c1" sync={null} canManage resync={resync} />)).toBe("");
  });

  it("offers the update with the new list while nothing has started", async () => {
    const { StageSyncCard } = await import("@/components/projects/project-views");
    const html = render(<StageSyncCard contractId="c1" sync={sync} canManage resync={resync} />);
    expect(html).toContain('data-testid="stage-sync"');
    expect(html).toContain('data-testid="stage-sync-button"');
    expect(text(html)).toContain("حماية الأرضيات");
  });

  it("only explains once work started, or without projects.manage", async () => {
    const { StageSyncCard } = await import("@/components/projects/project-views");
    const started = render(<StageSyncCard contractId="c1" sync={{ ...sync, started: true }} canManage resync={resync} />);
    expect(started).toContain('data-testid="stage-sync"');
    expect(started).not.toContain('data-testid="stage-sync-button"');
    expect(text(started)).toContain("بدأ");
    const viewer = render(<StageSyncCard contractId="c1" sync={sync} canManage={false} resync={resync} />);
    expect(viewer).not.toContain('data-testid="stage-sync-button"');
    // no «you can update them:» without a list or a button
    expect(text(viewer)).toContain("إدارة المشاريع");
    expect(text(viewer)).not.toContain("تقدر تحدّثها");
  });

  it("warns which payment would be asked by hand after the update", async () => {
    const { StageSyncCard } = await import("@/components/projects/project-views");
    const html = render(<StageSyncCard contractId="c1" sync={{ ...sync, lost_payments: [{ seq: 3, label: "بعد تقفيل الألواح", due_event: "board_closing" }] }} canManage resync={resync} />);
    expect(html).toContain('data-testid="stage-sync-lost"');
    expect(text(html)).toContain("بعد تقفيل الألواح");
  });

  it("asks to answer the client's open remark on a stage that would go, before the update", async () => {
    const { StageSyncCard } = await import("@/components/projects/project-views");
    const html = render(<StageSyncCard contractId="c1" sync={{ ...sync, open_notes: ["الدهان النهائي"] }} canManage resync={resync} />);
    expect(html).toContain('data-testid="stage-sync-notes"');
    expect(text(html)).toContain("الدهان النهائي");
    expect(html).not.toContain('data-testid="stage-sync-button"');
  });

  it("the service stages page says changes apply to contracts accepted after them", async () => {
    const ar = (await import("../../messages/ar.json")).default as { catalogue: { stagesHint: string } };
    expect(ar.catalogue.stagesHint).toContain("العقود");
  });
});
