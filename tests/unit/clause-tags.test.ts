import { describe, expect, it } from "vitest";
import { clauseShown, clauseStored } from "@/lib/contracts/terms";

const TAGS = { client: "اسم العميل", warranty: "أشهر الضمان", days: "عدد الأيام", period: "مهلة الاستلام" };

/** The clause editor shows values as Arabic tags, never {code} (Sara, Dec 2026); what is saved stays {code}. */
describe("clause tags", () => {
  it("shows {warranty} as «[أشهر الضمان]» and saves it back", () => {
    const stored = "يضمن الطرف الأول الأعمال لمدة {warranty} أشهر للعميل {client}.";
    const shown = clauseShown(stored, TAGS);
    expect(shown).toBe("يضمن الطرف الأول الأعمال لمدة [أشهر الضمان] أشهر للعميل [اسم العميل].");
    expect(shown).not.toMatch(/\{[a-z]+\}/);
    expect(clauseStored(shown, TAGS)).toBe(stored);
  });
  it("a code it doesn't know stays as it is, and a broken tag is plain text", () => {
    expect(clauseShown("{other} و {days}", TAGS)).toBe("{other} و [عدد الأيام]");
    expect(clauseStored("[أشهر الضمان و [مهلة الاستلام]", TAGS)).toBe("[أشهر الضمان و {period}");
  });
  it("round trip is stable for every text", () => {
    const s = "مدة {days} يوماً، ثم {period}، و[ملاحظة]";
    expect(clauseStored(clauseShown(s, TAGS), TAGS)).toBe(s);
  });
});
