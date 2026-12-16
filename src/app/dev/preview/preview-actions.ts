"use server";
import type { ActionResult } from "@/lib/actions";
import { normalizeInvoice } from "@/lib/purchases";

/** Design preview only: «من الرابط» answers with a fixed pin in Riyadh. */
export async function previewMapLink(_input?: unknown): Promise<ActionResult<{ lat: number; lng: number } | null>> {
  void _input;
  return { ok: true, data: { lat: 24.8031, lng: 46.6105 } };
}

/**
 * Design preview only: stands in for a real server action so buttons that need one
 * render on /dev/preview. It does nothing and touches no data.
 */
export async function previewNoop(_input?: unknown): Promise<ActionResult> {
  void _input;
  return { ok: true };
}

/** Design preview only: the city and district of a pin (fixed). */
export async function previewPlace(_input?: unknown): Promise<ActionResult<{ city: string | null; district: string | null } | null>> {
  void _input;
  return { ok: true, data: { city: "الرياض", district: "الملقا" } };
}

/** Design preview only: «إنشاء المعاينة» answers with the sample survey's number. */
export async function previewNewSurvey(_input?: unknown): Promise<ActionResult<{ number: string }>> {
  void _input;
  return { ok: true, data: { number: "SV-2026-004" } };
}

/** Design preview only: «الرقم مسجّل لعميل ثاني» — the sample client م. سارة القحطاني holds 0537000044. */
export async function previewFindPhone(input?: unknown): Promise<ActionResult<{ number: string; name: string } | null>> {
  const phone = (input as { phone?: string } | undefined)?.phone;
  return { ok: true, data: phone === "966537000044" ? { number: "CL-2026-001", name: "م. سارة القحطاني" } : null };
}

/** Design preview only: «الرقم مسجّل للمقاول …» — the sample subcontractor مؤسسة الإتقان للجبس holds 0551112222. */
export async function previewFindSubPhone(input?: unknown): Promise<ActionResult<{ number: string; name: string } | null>> {
  const { phone, except } = (input as { phone?: string; except?: string } | undefined) ?? {};
  return { ok: true, data: phone === "966551112222" && except !== "s1" ? { number: "SC-2026-001", name: "مؤسسة الإتقان للجبس" } : null };
}

/** Design preview only: the assistant answers with a fixed reply (no AI, no data). */
export async function previewAsk(_input?: unknown): Promise<ActionResult<{ answer: string; figures: { label: string; value: string }[]; links: { label: string; href: string }[] }>> {
  void _input;
  return { ok: true, data: { answer: "هالشهر حصّلت 54,600 ر.س.", figures: [{ label: "المحصّل هذا الشهر", value: "54,600 ر.س" }], links: [{ label: "التحصيل والأرباح", href: "/reports" }] } };
}

/** Design preview only: a subcontractor page link (fixed sample address). */
export async function previewSubLink(_input?: unknown): Promise<ActionResult<{ url: string }>> {
  void _input;
  return { ok: true, data: { url: "https://example.test/s/SC-2026-001/preview" } };
}

/** Design preview only: «مدّد الرابط 90 يوم» (piece 4ح) — the same link to the end of the 90th day from today. */
export async function previewExtendSubLink(_input?: unknown): Promise<ActionResult<{ until: string; changed: boolean; autoSent?: boolean }>> {
  void _input;
  const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + 90 * 86_400_000).toISOString().slice(0, 10);
  return { ok: true, data: { until, changed: true, autoSent: false } };
}

/** Design preview only: «أرسل الطلب» on the public site answers with a sample request number. */
export async function previewSiteRequest(_input?: unknown): Promise<ActionResult<{ number: string }>> {
  void _input;
  return { ok: true, data: { number: "R-2026-004" } };
}

/** Design preview only: «تأكيد» on a website request answers with the sample client and survey. */
export async function previewConfirmRequest(_input?: unknown): Promise<ActionResult<{ client: string; survey: string }>> {
  void _input;
  return { ok: true, data: { client: "CL-2026-003", survey: "SV-2026-004" } };
}

/** Design preview only: a city's centre for the site's map (fixed: Riyadh). */
export async function previewCityCenter(_input?: unknown): Promise<ActionResult<{ lat: number; lng: number } | null>> {
  void _input;
  return { ok: true, data: { lat: 24.7136, lng: 46.6753 } };
}

/**
 * Design preview only: «قراءة الفاتورة» answers with a fixed invoice and the AI's suggested stock
 * item / product per line (no AI, no upload, no data) — see /dev/preview/purchases/read-invoice.
 */
export async function previewReadInvoice(_fd?: FormData) {
  void _fd;
  // as the server does: each line at its price after its discount (the paint: 720 − 72), paid by card
  const { draft, note } = normalizeInvoice({
    supplier_name: "مؤسسة مواد البناء الحديثة", supplier_vat: "300123456700003", invoice_number: "8841", invoice_date: "2026-11-28",
    lines: [
      { description: "مسامير لوح جبس كرتون 1000", quantity: 6, unit: "صندوق", unit_price: 35, amount: 210 },
      { description: "فينوماستيك جوتن مطفي 18 لتر", quantity: 4, unit: "سطل", unit_price: 180, amount: 648, discount: 72 },
      { description: "أجرة نقل", quantity: 1, unit: null, unit_price: 50, amount: 50 },
    ],
    subtotal: 980, vat: 136.2, total: 1044.2, unclear_fields: [], payment_status: "paid", payment_method: "card",
  });
  return {
    ok: true as const,
    data: {
      path: "preview/invoice.jpg",
      flags: note ? [note] : [],
      draft,
      suggestions: [
        { item_id: "i2", product_id: null, confidence: "high" as const },
        { item_id: null, product_id: "pr2", confidence: "medium" as const },
        null,
      ],
    },
  };
}

/** Design preview only: reading a transfer receipt answers with fixed values (no AI, nothing stored). */
export async function previewReadTransfer(_fd?: FormData): Promise<ActionResult<{ amount: number | null; date: string | null; reference: string | null }>> {
  void _fd;
  return { ok: true, data: { amount: 3517.74, date: "2026-12-11", reference: "FT26333K7Q" } }; // what is left on payment 2 of the client-page sample
}


/** Design preview only: «رابط لغير العميل» answers with a sample view-only link. */
export async function previewShare(_input?: unknown): Promise<ActionResult<{ url: string }>> {
  void _input;
  return { ok: true, data: { url: "https://lastcoat.sa/p/C-2026-004/Xk3pR9vQ2mT7wL1a" } };
}

/** Design preview only: «اكتب التقرير بالذكاء الاصطناعي» answers with a fixed sample report. */
export async function previewStageReport(_input?: unknown): Promise<ActionResult<{ text: string }>> {
  void _input;
  return { ok: true, data: { text: "تم توريد مواد المرحلة إلى الموقع، وبلغت نسبة إنجاز المرحلة 50%. وسيستكمل الفريق أعمال المرحلة وفق الجدول الزمني المعتمد." } };
}

/**
 * Design preview only: «قراءة عرض المقاول» on a service's items answers with a fixed reading of the
 * sample Hikvision quote against the sample items (no AI, no data): a new cost, a same cost, a new
 * item, a lump sum read with qty 2, and a line with no price.
 */
export async function previewReadServiceItems(_fd?: FormData) {
  void _fd;
  const { planItemsRead } = await import("@/lib/items/catalogue-read");
  const { SAMPLE_SERVICE_ITEMS } = await import("./sample-items");
  const line = (name: string, model: string | null, brand: string | null, unit: "pcs" | "lump" | "m", qty: number, cost: number, unclear = false) =>
    ({ itemId: null, name, model, brand, unit, qty, cost, unclear });
  const lines = [
    line("NVR 8 Channel 4K", "DS-7608NXI-K1", "Hikvision", "pcs", 1, 690),
    line("Camera 8MP ColorVu", "DS-2CD2087G2-LU", "Hikvision", "pcs", 6, 575),
    line("سويتش 8 منافذ PoE", "DS-3E0510P-E", "Hikvision", "pcs", 1, 320),
    line("كيبل شبكة CAT6", null, null, "m", 120, 0, true),
    line("تركيب وبرمجة وتشغيل", null, null, "lump", 2, 450),
  ];
  return {
    ok: true as const,
    data: {
      draft: { supplierName: "مؤسسة عدسة رؤيا الأمنية", date: "2026-12-10", vatIncluded: true, chargesVat: true, totalsDiffer: false, printedSubtotal: null, supplierVat: "", supplierCr: "", paymentTerms: [] },
      rows: planItemsRead(lines, SAMPLE_SERVICE_ITEMS),
      otherIssuer: false,
      noSubcontractor: false,
      vatNote: "counted" as const,
      vatRate: 15,
      issuer: { name: "مؤسسة عدسة رؤيا الأمنية", vat: null, cr: null, id: "sub1", how: "name" as const },
      linkIssuer: false,
    },
  };
}

/** Design preview only: Saleh's case (Dec 2026) — a new subcontractor's quote at the costs already saved, the service without one. */
export async function previewReadServiceItemsNewSub(_fd?: FormData) {
  void _fd;
  const { planItemsRead } = await import("@/lib/items/catalogue-read");
  const { SAMPLE_SERVICE_ITEMS } = await import("./sample-items");
  const lines = SAMPLE_SERVICE_ITEMS.filter((i) => i.id !== "i6").map((i) => ({ itemId: null, name: i.name, model: i.model, brand: i.brand, unit: i.unit, qty: 1, cost: i.cost, unclear: false, subVat: true }));
  return {
    ok: true as const,
    data: {
      draft: { supplierName: "مؤسسة عدسة رؤيا الأمنية", date: "2026-12-13", vatIncluded: false, chargesVat: true, totalsDiffer: false, printedSubtotal: null, supplierVat: "", supplierCr: "", paymentTerms: [] },
      rows: planItemsRead(lines, SAMPLE_SERVICE_ITEMS.map((i) => ({ ...i, subVat: true }))),
      otherIssuer: false,
      noSubcontractor: true,
      linkIssuer: true,
      vatNote: "counted" as const,
      vatRate: 15,
      issuer: { name: "مؤسسة عدسة رؤيا الأمنية", vat: null, cr: null, id: null, how: null },
    },
  };
}

/** Design preview only: saving only the subcontractor adds nothing else. */
export async function previewApplyServiceItemsSub(i?: unknown): Promise<ActionResult<{ added: number; updated: number }>> {
  void i;
  return { ok: true, data: { added: 0, updated: 0 } };
}

/** Design preview only: saving the read items answers with fixed counts. */
export async function previewApplyServiceItems(_input?: unknown): Promise<ActionResult<{ added: number; updated: number }>> {
  void _input;
  return { ok: true, data: { added: 1, updated: 1 } };
}
