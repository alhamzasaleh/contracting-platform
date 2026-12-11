import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import ar from "../../messages/ar.json";
import en from "../../messages/en.json";
import { whatsappText } from "@/lib/notifications";

/** Merge review (Dec 2026): the items order's own texts count with plurals, as the rest of the app. */
describe("items texts count in words", () => {
  const tar = createTranslator({ locale: "ar", messages: ar });
  const ten = createTranslator({ locale: "en", messages: en });
  it("the order's warranty on the handover certificate", () => {
    expect(tar("projects.certWarrantyOrder", { n: 1, from: "1", to: "2" })).toContain("شهر واحد");
    expect(tar("projects.certWarrantyOrder", { n: 12, from: "1", to: "2" })).toContain("12 شهراً");
    expect(ten("projects.certWarrantyOrder", { n: 1, from: "1", to: "2" })).toContain("1 month)");
  });
  it("the order's duration", () => {
    expect(tar("items.termDays", { n: 1 })).toContain("يوم واحد");
    expect(tar("items.termDays", { n: 3 })).toContain("3 أيام");
    expect(ten("items.termDays", { n: 1 })).toContain("1 day ");
  });
  it("the staff alert of a sheet waiting for the client carries no long dash", () => {
    expect(whatsappText("measurement_waiting", { measurement: "MS-2026-001", number: "C-2026-004", days: 3 })).not.toContain(" — ");
  });
});
