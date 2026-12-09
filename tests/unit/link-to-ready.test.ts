import { describe, expect, it } from "vitest";
import { applyInvoiceToRows, draftRows, isOutsideList, linkToReady, listRows, markBought, prefillRows, readyCandidates, removeRow, stillToAdd, type PurchaseRow } from "@/lib/purchases";

/**
 * Owner report (Dec 2026, PO-2026-001): the quote priced Jotun's exterior primer; the invoice was
 * Al-Jazeera «MAX PRIMER 16.2L». Linking the invoice line to the bill-of-quantities line
 * («اربطه بسطر من الجدول») saved the purchase as Jotun — its name and product came from the list.
 * Linking now keeps what was really bought and only marks the list line as covered by it.
 */
let k = 0;
const next = () => ++k;
const LIST = [{ description: "أساس خارجي — جوتن Jotun (18)", colour: "", quantity: 2, unit: "pack", unit_price: 130, item: "new", product_id: "p-jotun", general: true, bought: 0, remaining: 2 }];
const read = () => applyInvoiceToRows(listRows(LIST, next), [{ description: "MAX PRIMER -WHITE BASE- 16.20L", quantity: 2, unit: "pack", unit_price: 113.4 }], [], [], next, [{ item_id: null, product_id: "p-jazeera", confidence: "high" }]);

describe("linking an invoice line to a bill-of-quantities line", () => {
  it("keeps the invoice's own name and product, and marks the list line as covered", () => {
    const rows = read();
    const inv = rows.find((r) => r.fromInvoice)!;
    const ready = rows.find((r) => r.suggested)!;
    expect(inv.product).toBe("p-jazeera");
    const out = linkToReady(rows, inv.key, ready.key);
    const line = out.find((r) => r.key === inv.key)!;
    expect(line).toMatchObject({ description: "MAX PRIMER -WHITE BASE- 16.20L", product: "p-jazeera", quantity: "2", unit_price: "113.4" });
    expect(line.covers).toMatchObject({ key: ready.key, product: "p-jotun", description: "أساس خارجي — جوتن Jotun (18)" });
    expect(isOutsideList(line, true)).toBe(false);
    const covered = out.find((r) => r.key === ready.key)!;
    expect(covered.include).toBe(false);
    expect(covered.coveredBy).toBe(inv.key);
    // a covered line is no longer offered for another link
    expect(readyCandidates(out).map((r) => r.key)).not.toContain(ready.key);
  });
  it("the linked line counts against the list line it stands for (nothing left to buy)", () => {
    const rows = read();
    const out = linkToReady(rows, rows.find((r) => r.fromInvoice)!.key, rows.find((r) => r.suggested)!.key);
    const held = out.filter((r) => r.include !== false);
    expect(stillToAdd(LIST, held)).toEqual([]);
    expect(markBought(LIST, [{ item_id: "it-max", product_id: "p-jazeera", plan_product_id: "p-jotun", colour: "", unit: "pack", quantity: 2 }])[0].remaining).toBe(0);
  });
  it("removing the linked line gives the list line back", () => {
    const rows = read();
    const inv = rows.find((r) => r.fromInvoice)!;
    const ready = rows.find((r) => r.suggested)!;
    const back = removeRow(linkToReady(rows, inv.key, ready.key), inv.key).find((r) => r.key === ready.key)!;
    expect(back.include).toBe(true);
    expect(back.coveredBy).toBeUndefined();
  });
  it("reading the invoice again starts the links over (the list line is offered again)", () => {
    const rows = read();
    const linked = linkToReady(rows, rows.find((r) => r.fromInvoice)!.key, rows.find((r) => r.suggested)!.key);
    const again = applyInvoiceToRows(linked, [{ description: "MAX PRIMER -WHITE BASE- 16.20L", quantity: 2, unit: "pack", unit_price: 113.4 }], [], [], next, [{ item_id: null, product_id: "p-jazeera", confidence: "high" }]);
    expect(again.filter((r) => r.coveredBy != null)).toEqual([]);
    expect(again.filter((r) => r.fromInvoice)).toHaveLength(1);
  });
  it("a saved draft keeps the link (the list line it stands for)", () => {
    const list = [{ ...LIST[0], remaining: 2 }];
    const [row] = draftRows([{ kind: "material", item_id: "it-max", description: "MAX PRIMER", colour: null, quantity: 2, unit: "pack", unit_price: 113.4, plan_product_id: "p-jotun" }], list, next);
    expect(row.covers).toMatchObject({ product: "p-jotun", description: "أساس خارجي — جوتن Jotun (18)" });
  });

});

/** Review (Dec 2026): the link must count whatever the invoice's unit, for that pack size and colour. */
describe("a link counts for its own list line", () => {
  const TWO = [
    { description: "دهان — جوتن (18)", colour: "بيج", quantity: 3, unit: "pack", unit_price: 180, item: "new", product_id: "p-j", general: false, bought: 0, remaining: 3, size: 18 },
    { description: "دهان — جوتن (4)", colour: "بيج", quantity: 1, unit: "pack", unit_price: 45, item: "new", product_id: "p-j", general: false, bought: 0, remaining: 1, size: 4 },
  ];
  it("an invoice line in pieces counts against a list line in packs", () => {
    expect(markBought(LIST, [{ item_id: "it-max", product_id: "p-z", plan_product_id: "p-jotun", colour: "", unit: "pcs", quantity: 2 }])[0].remaining).toBe(0);
  });
  it("linked to the 4 L line, it never takes the 18 L line's quantity", () => {
    const out = markBought(TWO, [{ item_id: "it", product_id: "p-z", plan_product_id: "p-j", plan_size: 4, colour: "بيج", unit: "pcs", quantity: 1 }]);
    expect(out.map((l) => l.remaining)).toEqual([3, 0]);
  });
  it("linking takes the list line's colour and pack size when the invoice line names none", () => {
    const rows = listRows(TWO, next);
    const added: PurchaseRow = { ...rows[0], key: next(), suggested: undefined, description: "دهان الجزيرة", colour: "", product: "p-z", include: true };
    const out = linkToReady([...rows, added], added.key, rows[1].key);
    const line = out.find((r) => r.key === added.key)!;
    expect(line.colour).toBe("بيج");
    expect(line.covers).toMatchObject({ product: "p-j", size: 4 });
    // the 18 L line taken out of this invoice: still to buy; the 4 L one is covered by the link
    expect(stillToAdd(TWO, out.filter((r) => r.include !== false && r.key !== rows[0].key)).map((l) => l.description)).toEqual(["دهان — جوتن (18)"]);
  });
  it("another project's list drops the links to the old one", () => {
    const rows = read();
    const linked = linkToReady(rows, rows.find((r) => r.fromInvoice)!.key, rows.find((r) => r.suggested)!.key);
    const moved = prefillRows(linked, [], next, { replaceList: true });
    expect(moved.find((r) => r.fromInvoice)?.covers).toBeUndefined();
  });

  it("a list line without a catalogue product can't be linked (the link couldn't be saved)", () => {
    const rows = listRows([{ ...LIST[0], product_id: null }], next);
    expect(readyCandidates(rows)).toEqual([]);
  });
  it("reading the invoice again drops a typed line's link too (never two lines for one list line)", () => {
    const rows = listRows(LIST, next);
    const typed: PurchaseRow = { ...rows[0], key: next(), suggested: undefined, description: "برايمر يدوي", product: "", include: true };
    const linked = linkToReady([...rows, typed], typed.key, rows[0].key);
    const again = applyInvoiceToRows(linked, [{ description: "شي ثاني", quantity: 1, unit: "pcs", unit_price: 5 }], [], [], next);
    expect(again.find((r) => r.key === typed.key)?.covers).toBeUndefined();
  });
});
