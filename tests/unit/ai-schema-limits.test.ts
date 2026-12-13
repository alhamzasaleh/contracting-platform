import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

vi.mock("server-only", () => ({}));

import { answerSchema } from "@/lib/ai/assistant";
import { datasheetSchema } from "@/lib/catalogue/datasheet";
import { quoteFromWire, supplierQuoteSchema, supplierQuoteWire } from "@/lib/catalogue/supplier-quote";
import { invoiceDraftSchema, invoiceDraftWire, invoiceFromWire } from "@/lib/purchases";
import { facadeDraftSchema } from "@/lib/survey/facade";
import { planDraftSchema } from "@/lib/survey/plan";
import { surveyDraftSchema } from "@/lib/survey/ai-draft";
import { transferReadSchema } from "@/lib/transfers";
import { itemsQuoteWire } from "@/lib/items/read";

/**
 * The API compiles a structured-output schema into a grammar and refuses it (400) above
 * 16 parameters with union types (anyOf / ["x","null"]) or 24 optional parameters.
 * Owner, Dec 2026: «يتعذر القراءة» — the supplier quote schema had grown to 27 nullable
 * fields (the invoice one to 20), so every reading failed before it started.
 * Counted on the exact schema the SDK sends.
 */
const SENT: Record<string, unknown> = {
  answerSchema,
  datasheetSchema,
  supplierQuoteWire,
  invoiceDraftWire,
  facadeDraftSchema,
  planDraftSchema,
  surveyDraftSchema,
  transferReadSchema,
  itemsQuoteWire,
};

type Json = { [k: string]: unknown };
function complexity(schema: unknown) {
  const sent = betaZodOutputFormat(schema as never).schema as Json;
  const defs = { ...((sent.$defs as Json) ?? {}), ...((sent.definitions as Json) ?? {}) };
  const resolve = (x: Json): Json => (typeof x.$ref === "string" ? (defs[x.$ref.split("/").pop()!] as Json) : x);
  let unions = 0;
  let optional = 0;
  const seen = new Set<unknown>();
  const walk = (raw: unknown) => {
    if (!raw || typeof raw !== "object") return;
    const o = resolve(raw as Json);
    if (seen.has(o)) return;
    seen.add(o);
    if (o.properties) {
      const req = new Set((o.required as string[]) ?? []);
      for (const [k, v] of Object.entries(o.properties as Json)) {
        if (!req.has(k)) optional++;
        const r = resolve(v as Json);
        if (r.anyOf || Array.isArray(r.type)) unions++;
        walk(v);
      }
    }
    if (o.items) walk(o.items);
    for (const a of (o.anyOf as unknown[]) ?? []) walk(a);
  };
  walk(sent);
  return { unions, optional };
}

describe("AI structured-output schemas stay within the API's limits", () => {
  for (const [name, schema] of Object.entries(SENT)) {
    it(`${name}: ≤ 16 union parameters, ≤ 24 optional`, () => {
      const c = complexity(schema);
      expect(c.unions, name).toBeLessThanOrEqual(16);
      expect(c.optional, name).toBeLessThanOrEqual(24);
    });
  }

  it("every schema sent anywhere in src is checked here", () => {
    const used: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name)) for (const m of readFileSync(p, "utf8").matchAll(/betaZodOutputFormat\(\s*([^)]*?)\s*\)/g)) used.push(m[1]);
      }
    };
    walk(join(process.cwd(), "src"));
    // a call whose argument isn't one of the names above (inline schema, `x.y`, another name) fails here
    expect(used.filter((u) => !(u in SENT))).toEqual([]);
    expect(new Set(used)).toEqual(new Set(Object.keys(SENT)));
  });
});


describe("the AI's «none» values come back as null", () => {
  it("supplier quote: empty text, 0 size, -1 index and none → null; real values kept", () => {
    const line = {
      description: "STUD 75 0.5", unit: "", price: 14, quantity: 40, discount: null, net_total: 560, vat_amount: null, total: null,
      product_name: "", line_brand: "  ", pack_size: 0, pack_unit: "", pack_label: "", catalogue_ref: -1, catalogue_confidence: "none" as const,
      line_ref: 3, gauge_mm: 0.5, width_mm: 75, thickness_mm: 0, board_type: "none" as const, service_item: false,
    };
    const d = quoteFromWire({
      supplier_name: "مؤسسة الأرتال", supplier_vat: "", supplier_cr: "", supplier_address: "", supplier_city: "الرياض",
      quote_date: "2026-12-01", valid_until: "", prices_include_vat: "unknown", document_brand: "", lines: [line, { ...line, catalogue_ref: 0, catalogue_confidence: "high", board_type: "moisture", thickness_mm: 12.5 }],
      unclear_fields: ["valid_until"],
    });
    expect(supplierQuoteSchema.safeParse(d).success).toBe(true);
    expect(d).toMatchObject({ supplier_name: "مؤسسة الأرتال", supplier_vat: null, supplier_city: "الرياض", valid_until: null, prices_include_vat: null, document_brand: null });
    expect(d.lines[0]).toMatchObject({ unit: null, line_brand: null, pack_size: null, catalogue_ref: null, catalogue_confidence: null, line_ref: 3, gauge_mm: 0.5, width_mm: 75, thickness_mm: null, board_type: null, quantity: 40, net_total: 560 });
    expect(d.lines[1]).toMatchObject({ catalogue_ref: 0, catalogue_confidence: "high", board_type: "moisture", thickness_mm: 12.5 });
  });

  it("invoice: same, and yes / no / unknown → true / false / null", () => {
    const base = {
      supplier_name: "دهانات الجزيرة", supplier_vat: "300000000000003", supplier_cr: "", supplier_address: "", supplier_city: "", invoice_number: "", invoice_date: "2026-12-02",
      lines: [{ description: "MAX PRIMER", quantity: 2, unit: "", unit_price: 97.39, amount: 194.78, discount: null, stock_ref: -1, catalogue_ref: 4, match_confidence: "medium" as const, gauge_mm: 0, width_mm: 0, thickness_mm: 0 }],
      subtotal: 194.78, vat: 29.22, total: 224, invoice_discount: null, document_brand: "", prices_include_vat: "no" as const, payment_status: "paid" as const, payment_method: "none" as const, unclear_fields: [],
    };
    const d = invoiceFromWire(base);
    expect(invoiceDraftSchema.safeParse(d).success).toBe(true);
    expect(d).toMatchObject({ supplier_cr: null, invoice_number: null, invoice_date: "2026-12-02", document_brand: null, prices_include_vat: false, payment_method: null, payment_status: "paid" });
    expect(d.lines[0]).toMatchObject({ unit: null, stock_ref: null, catalogue_ref: 4, match_confidence: "medium" });
    expect(invoiceFromWire({ ...base, prices_include_vat: "yes" }).prices_include_vat).toBe(true);
    expect(invoiceFromWire({ ...base, prices_include_vat: "unknown" }).prices_include_vat).toBeNull();
  });
});
