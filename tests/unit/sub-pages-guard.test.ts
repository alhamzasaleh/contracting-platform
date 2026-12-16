import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The subcontractors pages under «المشاريع» (piece 3, Munira, Dec 2026): their names, phones and IBANs
 * show only with purchases.view AND costs.view — anyone else is sent to /projects before anything is read.
 */
let perms: string[] = [];
const loaded = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k }));
vi.mock("@/lib/auth/session", () => ({
  requirePermission: async (p: string) => {
    if (!perms.includes(p)) throw new Error("redirect:/");
    return { perms };
  },
  can: (s: { perms: string[] }, p: string) => s.perms.includes(p),
}));
vi.mock("@/lib/data/subcontractors", () => ({
  loadSubcontractors: async () => {
    loaded();
    return { subs: [], agreements: [], projects: [], canManage: false, canPay: false };
  },
  loadSubStatement: async () => {
    loaded();
    throw new Error("notFound");
  },
}));
vi.mock("@/lib/org", () => ({ orgLogoUrl: async () => null }));
vi.mock("@/app/(app)/purchases/actions", () => Object.fromEntries(["saveSubcontractor", "findSubByPhone", "addSubPayment", "addSubPaymentProof", "cancelSubPayment", "addSubWork", "deleteSubWork", "issueSubLink", "revokeSubLinks", "saveAgreement", "setAgreementStatus"].map((k) => [k, async () => undefined])));

const list = async () => (await import("@/app/(app)/projects/subcontractors/page")).default({ searchParams: Promise.resolve({}) });
// his statement (integration review, 2d): its agreements need costs.view too — never an empty statement
const statement = async () => (await import("@/app/print/subcontractors/[number]/statement/page")).default({ params: Promise.resolve({ number: "SC-2026-001" }) });
const one = async () => (await import("@/app/(app)/projects/subcontractors/[number]/page")).default({ params: Promise.resolve({ number: "SC-2026-001" }) });

beforeEach(() => {
  loaded.mockClear();
});

describe("who opens the subcontractors pages", () => {
  for (const [name, open] of [["the list", list], ["his page", one], ["his statement", statement]] as const) {
    it(`${name}: purchases.view without costs.view goes to /projects, nothing read`, async () => {
      perms = ["purchases.view", "projects.view"];
      await expect(open()).rejects.toThrow("redirect:/projects");
      expect(loaded).not.toHaveBeenCalled();
    });
    it(`${name}: costs.view without purchases.view is refused, nothing read`, async () => {
      perms = ["costs.view", "projects.view"];
      await expect(open()).rejects.toThrow("redirect:/");
      expect(loaded).not.toHaveBeenCalled();
    });
    it(`${name}: purchases.view and costs.view read them`, async () => {
      perms = ["purchases.view", "costs.view"];
      await open().catch((e: Error) => {
        // his page answers notFound for a number not in the (empty) data — after reading
        if (e.message !== "notFound") throw e;
      });
      expect(loaded).toHaveBeenCalledTimes(1);
    });
  }
});
