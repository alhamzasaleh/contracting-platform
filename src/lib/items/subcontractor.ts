/**
 * The subcontractor behind an items quote, read from his own quote (owner, Dec 2026: the cameras
 * quote went out with no subcontractor). Pure: his details (never our own numbers printed in his
 * «client» box), finding him on file (VAT number → unified number → name folded — the same order
 * as `public.ensure_subcontractor`) and his payment terms placed on the order's stages (checked
 * as `private.sub_terms_ok` does). Nothing is saved here.
 */
import type { OrderEvent } from "@/lib/items";

export type SubTerm = { percent: number; event: "signing" } | { percent: number; event: "stage"; stage: string };
/** an order's stage (`public.items_service_stages`) */
export type SubStage = { name: string; payment_event: string | null };
/** when a term of his quote is due, as the reader says it */
export const SUB_TERM_WHEN = ["signing", "supply", "install", "programming", "handover", "other"] as const;
export type SubTermWhen = (typeof SUB_TERM_WHEN)[number];

const DIGITS: Record<string, string> = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9", "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9" };
const digits = (s: string) => s.replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d]).replace(/\D/g, "");
const r2 = (x: number) => Math.round(x * 100) / 100;

/** his name, VAT number and unified number as read — never ours, never malformed */
export function cleanSubDetails(
  read: { supplier_name: string; supplier_vat: string; supplier_cr: string },
  ours: { vat: string | null; cr: string | null },
): { name: string | null; vat: string | null; cr: string | null } {
  const name = read.supplier_name.trim().replace(/\s+/g, " ").slice(0, 160);
  const vat = digits(read.supplier_vat);
  const cr = digits(read.supplier_cr);
  return {
    name: name.length >= 2 ? name : null,
    vat: /^3\d{13}3$/.test(vat) && vat !== ours.vat ? vat : null,
    cr: /^\d{10}$/.test(cr) && cr !== ours.cr ? cr : null,
  };
}

/** a company's name for matching: Arabic letter forms unified, words that only say «company» dropped (= private.fold_company_name) */
const KIND_WORDS = new Set(["مؤسسه", "موسسه", "شركه", "للتجاره", "التجاريه", "للمقاولات", "est", "establishment", "co", "company", "corp", "ltd", "llc", "trading"]);
export function foldCompanyName(s: string | null | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ـ/g, "")
    .replace(/[^ء-ي0-9a-z]+/g, " ")
    .split(" ")
    .filter((w) => w && !KIND_WORDS.has(w))
    .join("");
}

export type SubOnFile = { id: string; name: string; vat: string | null; cr: string | null };

/**
 * Him on file: the VAT number, then the unified number, then the name folded (one card only). The
 * same name with another VAT number on file is `nameTaken` — the owner picks (never linked by itself).
 */
export function matchSubcontractor(read: { name: string | null; vat: string | null; cr: string | null }, subs: SubOnFile[]): { id: string | null; how: "vat" | "cr" | "name" | "nameTaken" | null } {
  if (read.vat) {
    const x = subs.find((s) => s.vat === read.vat);
    if (x) return { id: x.id, how: "vat" };
  }
  if (read.cr) {
    const x = subs.find((s) => s.cr === read.cr);
    if (x) return { id: x.id, how: "cr" };
  }
  const key = foldCompanyName(read.name);
  if (!key) return { id: null, how: null };
  const same = subs.filter((s) => foldCompanyName(s.name) === key);
  if (same.length !== 1) return { id: null, how: null };
  if ((read.vat && same[0].vat && same[0].vat !== read.vat) || (read.cr && same[0].cr && same[0].cr !== read.cr)) return { id: null, how: "nameTaken" };
  return { id: same[0].id, how: "name" };
}

/** the stage a «when» stands for, by the stage's payment event or its name */
function stageFor(when: SubTermWhen, stages: SubStage[]): string | null {
  const last = stages[stages.length - 1];
  if (!last) return null;
  if (when === "handover") return (stages.find((s) => s.payment_event === "handover") ?? last).name;
  if (when === "supply") return (stages.find((s) => s.payment_event === "material_supply") ?? stages.find((s) => s.name.includes("توريد")))?.name ?? null;
  if (when === "install") return stages.find((s) => s.name.includes("تركيب") || s.name.includes("تمديد"))?.name ?? null;
  if (when === "programming") return stages.find((s) => s.name.includes("برمج") || s.name.includes("تشغيل"))?.name ?? null;
  return null;
}

/** one term per stage, signing first, in the stages' order */
function merged(parts: SubTerm[], stages: SubStage[]): SubTerm[] {
  const signing = r2(parts.filter((p) => p.event === "signing").reduce((s, p) => s + p.percent, 0));
  const out: SubTerm[] = signing > 0 ? [{ percent: signing, event: "signing" }] : [];
  for (const st of stages) {
    const pct = r2(parts.filter((p) => p.event === "stage" && p.stage === st.name).reduce((s, p) => s + p.percent, 0));
    if (pct > 0) out.push({ percent: pct, event: "stage", stage: st.name });
  }
  return out;
}

/**
 * His printed terms on the order's stages. A term that can't be placed, or a total other than
 * 100 %, gives no terms (`unclear`) — the owner fills them; nothing is guessed.
 */
export function termsFromRead(read: { percent: number; when: SubTermWhen }[], stages: SubStage[]): { terms: SubTerm[] | null; unclear: boolean } {
  const rows = read.filter((r) => Number.isFinite(r.percent) && r.percent > 0);
  if (!rows.length) return { terms: null, unclear: false };
  const parts: SubTerm[] = [];
  for (const r of rows) {
    if (r.when === "signing") {
      parts.push({ percent: r.percent, event: "signing" });
      continue;
    }
    const stage = stageFor(r.when, stages);
    if (!stage) return { terms: null, unclear: true };
    parts.push({ percent: r.percent, event: "stage", stage });
  }
  const terms = merged(parts, stages);
  if (subTermsProblems(terms, stages).length) return { terms: null, unclear: true };
  return { terms, unclear: false };
}

/** no terms in his quote: the client's payments on the same stages (= private.open_items_agreement's default) */
export function defaultSubTerms(payments: { percent: number; event: OrderEvent }[], stages: SubStage[]): SubTerm[] {
  const last = stages[stages.length - 1]?.name;
  const supply = stages.find((s) => s.payment_event === "material_supply")?.name ?? null;
  const parts: SubTerm[] = [];
  for (const p of payments) {
    if (p.event === "signing") parts.push({ percent: p.percent, event: "signing" });
    else if (p.event === "material_supply" && supply) parts.push({ percent: p.percent, event: "stage", stage: supply });
    else if (last) parts.push({ percent: p.percent, event: "stage", stage: last });
  }
  return merged(parts, stages);
}

export type SubTermsProblem = "sum" | "order" | "stage" | "zero" | "count";

/** = private.sub_terms_ok: 1–12, each > 0, Σ 100, signing only first, each stage once and in order */
export function subTermsProblems(terms: SubTerm[], stages: SubStage[]): SubTermsProblem[] {
  const out = new Set<SubTermsProblem>();
  if (terms.length < 1 || terms.length > 12) out.add("count");
  let last = 0;
  terms.forEach((t, i) => {
    if (!(t.percent > 0) || t.percent > 100) out.add("zero");
    if (t.event === "signing") {
      if (i !== 0) out.add("order");
      return;
    }
    const at = stages.findIndex((s) => s.name === t.stage) + 1;
    if (at === 0) out.add("stage");
    else if (at <= last) out.add("order");
    else last = at;
  });
  if (Math.abs(terms.reduce((s, t) => s + (t.percent || 0), 0) - 100) >= 0.01) out.add("sum");
  return [...out];
}
