import { describe, expect, it } from "vitest";
import { extraWorkStep, orderError, orderMargin, orderSplit } from "@/lib/maintenance-order";

describe("piece 4ز: the work order's figures (Abdulaziz's sheet)", () => {
  it("not registered: 1,300.00 as is; registered before VAT: 1,495.00 with 195.00; registered VAT-inclusive: 1,300 holds 169.57", () => {
    expect(orderSplit(1300, false, false, 15)).toMatchObject({ net: 1300, vat: 0, total: 1300 });
    expect(orderSplit(1300, true, false, 15)).toMatchObject({ net: 1300, vat: 0, total: 1300 });
    expect(orderSplit(1300, false, true, 15)).toMatchObject({ net: 1300, vat: 195, total: 1495 });
    expect(orderSplit(1300, true, true, 15)).toMatchObject({ net: 1130.43, vat: 169.57, total: 1300 });
  });

  it("the margin on the client's price before VAT: 35.0 %, 30.0 % with the second subcontractor, 13.3 % under the minimum", () => {
    expect(orderMargin(2000, 1300)?.toFixed(1)).toBe("35.0");
    expect(orderMargin(2000, 1400)?.toFixed(1)).toBe("30.0");
    expect(orderMargin(1500, 1300)?.toFixed(1)).toBe("13.3");
    expect(orderMargin(0, 1300)).toBeNull();
  });

  it("the next step of a request", () => {
    const base = { covered: false, status: "open", warrantyActive: true, orders: [] as { status: "offered" | "accepted" | "declined" | "withdrawn" }[] };
    expect(extraWorkStep({ ...base, covered: true })).toBeNull();
    expect(extraWorkStep({ ...base, items: true })).toBeNull();
    expect(extraWorkStep(base)).toBe("price");
    expect(extraWorkStep({ ...base, status: "closed" })).toBeNull();
    expect(extraWorkStep({ ...base, addendum: { status: "pending_approval" } })).toBe("approve");
    expect(extraWorkStep({ ...base, addendum: { status: "approved" } })).toBe("send");
    expect(extraWorkStep({ ...base, addendum: { status: "sent" } })).toBe("client");
    expect(extraWorkStep({ ...base, addendum: { status: "accepted" } })).toBe("order");
    expect(extraWorkStep({ ...base, addendum: { status: "accepted" }, orders: [{ status: "declined" }] })).toBe("order");
    expect(extraWorkStep({ ...base, addendum: { status: "accepted" }, orders: [{ status: "offered" }] })).toBe("ordered");
    expect(extraWorkStep({ ...base, addendum: { status: "accepted" }, orders: [{ status: "declined" }, { status: "accepted" }] })).toBe("done");
    expect(extraWorkStep({ ...base, addendum: { status: "rejected" } })).toBeNull();
  });

  it("maps the database's refusals", () => {
    expect(orderError("addendum not accepted")).toBe("orderNotAccepted");
    expect(orderError("no live link")).toBe("noLiveLink");
    expect(orderError("duplicate key value violates unique constraint \"addenda_one_per_request\"")).toBe("orderAddendumLive");
    expect(orderError("something else")).toBe("invalid");
  });
});

describe("piece 4ز: his answer's refusals, as his page says them", () => {
  it("maps the database's words to his page's keys", async () => {
    const { orderAnswerError } = await import("@/lib/maintenance-order");
    expect(orderAnswerError("already answered")).toBe("subOrderAnswered");
    expect(orderAnswerError("a reason is required")).toBe("subReasonNeeded");
    expect(orderAnswerError("order not found")).toBe("subOrderGone");
    expect(orderAnswerError("subcontractor inactive")).toBe("linkInvalid");
    expect(orderAnswerError("boom")).toBe("error");
  });
});

describe("piece 4ز: what the order costs us (Munira, round 1)", () => {
  it("before his VAT only when the company recovers it; all of it when the company isn't VAT-registered", async () => {
    const { orderSplit } = await import("@/lib/maintenance-order");
    expect(orderSplit(1300, false, true, 15, true).cost).toBe(1300);
    expect(orderSplit(1300, false, true, 15, false).cost).toBe(1495);
    expect(orderSplit(1495, true, true, 15, false).cost).toBe(1495);
    expect(orderSplit(1300, false, false, 15, false).cost).toBe(1300);
  });

  it("his WhatsApp names the project and his price, never AD / MR / C numbers (criterion 14)", async () => {
    const { clientTemplate } = await import("@/lib/whatsapp/client-messages");
    const { renderTemplate } = await import("@/lib/whatsapp/templates");
    const t = clientTemplate("sub_order", { name: "أبو فهد", project_client: "خالد العتيبي", project_title: "فلة حي النرجس", amount: 1495, link_until: "2027-03-01", contract: "C-2026-003" })!;
    expect(t.name).toBe("lcp_sub_order");
    const text = renderTemplate(t.name, t.values);
    expect(text).toContain("فلة حي النرجس");
    expect(text).toMatch(/1,495/);
    expect(text).not.toMatch(/AD-|MR-|C-20/);
  });
});
