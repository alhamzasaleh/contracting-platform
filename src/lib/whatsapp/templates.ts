/**
 * The company's WhatsApp message templates (owner, Dec 2026: «everything automatic, and the templates
 * must cover every need of the system»). Every message the system sends from the company's WhatsApp
 * number outside a client's 24-hour reply window must be one of these, approved by Meta. Utility
 * category, Arabic. Pure: the same definitions create the templates on Meta
 * (`templateCreateBody`) and send them (`templateMessage`).
 *
 * Meta's rules kept by `tests/unit/wa-templates.test.ts`: lowercase names, variables {{1}}..{{n}} in
 * order, never at the start or end of the body, never next to each other, one example per variable,
 * body ≤ 1024 characters; a link button ends with its single variable.
 */

export const WA_LANGUAGE = "ar";
/** the links the buttons open (the public pages): /p (client page), /m (partner), /s (subcontractor) */
export const WA_SITE = "https://lastcoat.sa";

export type WaButton = { text: string; path: "p" | "m" | "s"; example: string };
export type WaTemplate = { body: string; examples: string[]; button?: WaButton };

export const WA_TEMPLATES = {
  // --- requests and surveys
  lc_survey_booked: {
    body: "مرحباً {{1}}، تم حجز موعد المعاينة {{2}}. نشوفك على خير، وإذا تحتاج تغيّر الموعد رد على هذه الرسالة.",
    examples: ["محمد", "يوم الأحد 6 ديسمبر الساعة 10:00 صباحاً"],
  },
  lc_request_declined: {
    body: "مرحباً {{1}}، شكراً لتواصلك معنا. نعتذر ما نقدر نخدمك في هذا الطلب حالياً، ونتشرف بخدمتك في طلبات قادمة.",
    examples: ["محمد"],
  },
  // --- quote and contract
  lc_quote_link: {
    body: "مرحباً {{1}}، عرض السعر رقم {{2}} جاهز. تقدر تطّلع عليه وتوافق عليه أو تطلب تعديل من الزر تحت.",
    examples: ["محمد", "Q-2026-001"],
    button: { text: "عرض السعر", path: "p", example: "Q-2026-001/AbCdEfGhIjKlMnOp" },
  },
  // Meta classed a plain «waiting for your reply» as marketing: worded as the update on his own request
  lc_quote_pending: {
    body: "مرحباً {{1}}، بخصوص طلبك لدينا: عرض السعر رقم {{2}} صادر لك وما وصلنا ردّك عليه للحين. تجده في الرابط المرسل لك سابقاً في هذه المحادثة.",
    examples: ["محمد", "Q-2026-001"],
  },
  lc_contract_link: {
    body: "مرحباً {{1}}، العقد رقم {{2}} جاهز للمراجعة والتوقيع من الزر تحت. لأي استفسار رد على هذه الرسالة.",
    examples: ["محمد", "C-2026-001"],
    button: { text: "العقد", path: "p", example: "C-2026-001/AbCdEfGhIjKlMnOp" },
  },
  lc_contract_reminder: {
    body: "مرحباً {{1}}، العقد رقم {{2}} جاهز للتوقيع. افتحه من الرابط اللي أرسلناه لك سابقاً في هذه المحادثة.",
    examples: ["محمد", "C-2026-001"],
  },
  lc_project_link: {
    body: "مرحباً {{1}}، هذه صفحة مشروعك رقم {{2}}، تتابع منها مراحل العمل والدفعات والضمان من الزر تحت.",
    examples: ["محمد", "C-2026-001"],
    button: { text: "صفحة المشروع", path: "p", example: "C-2026-001/AbCdEfGhIjKlMnOp" },
  },
  // a contract without a warranty: the same page, never naming a warranty (owner, Dec 2026)
  lc_project_page: {
    body: "مرحباً {{1}}، هذه صفحة مشروعك رقم {{2}}، تتابع منها مراحل العمل والدفعات والفواتير من الزر تحت.",
    examples: ["محمد", "C-2026-001"],
    button: { text: "صفحة المشروع", path: "p", example: "C-2026-001/AbCdEfGhIjKlMnOp" },
  },
  // --- money
  // --- money (the payment texts say where to upload a transfer receipt; Meta names can't be reused)
  lc_payment_due: {
    body: "مرحباً {{1}}، حان موعد دفعة «{{2}}» لعقد {{3}} بمبلغ {{4}}. تفاصيلها وطريقة السداد في صفحة مشروعك، وإذا حوّلت ارفع إيصال الحوالة من نفس الصفحة. شكراً لك.",
    examples: ["محمد", "الثانية — عند استلام مرحلة تقفيل ألواح الجبس", "C-2026-001", "12,000.00 ر.س"],
  },
  lc_payment_overdue: {
    body: "مرحباً {{1}}، دفعة «{{2}}» لعقد {{3}} بمبلغ {{4}} متأخرة {{5}} يوم. نرجو التكرّم بالسداد، وإذا حوّلت ارفع إيصال الحوالة من صفحة مشروعك. شكراً لك.",
    examples: ["محمد", "الثانية — عند استلام مرحلة تقفيل ألواح الجبس", "C-2026-001", "12,000.00 ر.س", "8"],
  },
  lc_credit_due: {
    body: "مرحباً {{1}}، بعد كشف القياس رقم {{2}} لمشروعك {{3}} صار لك مبلغ {{4}} مستحق، وبنتواصل معك لترتيب صرفه. التفاصيل في صفحة مشروعك.",
    examples: ["محمد", "MS-2026-001", "C-2026-001", "350.00 ر.س"],
  },
  lc_refund_paid: {
    body: "مرحباً {{1}}، صرفنا لك المبلغ المستحق {{2}} عن مشروعك {{3}}. التفاصيل في صفحة مشروعك، شكراً لك.",
    examples: ["محمد", "350.00 ر.س", "C-2026-001"],
  },
  lc_receipt: {
    body: "مرحباً {{1}}، استلمنا منك {{2}} عن «{{3}}» لعقد {{4}}. سند القبض رقم {{5}} متاح في صفحة مشروعك. شكراً لك.",
    examples: ["محمد", "12,000.00 ر.س", "الدفعة الأولى", "C-2026-001", "RV-2026-001"],
  },
  lc_transfer_rejected: {
    body: "مرحباً {{1}}، راجعنا إيصال الحوالة بمبلغ {{2}} لعقد {{3}} وما قدرنا نأكّد وصوله: {{4}}. التفاصيل في صفحة مشروعك.",
    examples: ["محمد", "12,000.00 ر.س", "C-2026-001", "المبلغ ما وصل الحساب للحين"],
  },
  // --- execution
  lc_stage_done: {
    body: "مرحباً {{1}}، انتهينا من مرحلة «{{2}}» في مشروعك {{3}}. فضلاً راجعها من صفحة مشروعك وأكّد الاستلام أو اكتب ملاحظاتك خلال {{4}} (حتى {{5}})، وإذا ما وصلتنا ملاحظات خلالها تُعتبر المرحلة مستلمة حسب العقد.",
    examples: ["محمد", "تقفيل ألواح الجبس", "C-2026-001", "يومي عمل", "الأحد 6 ديسمبر 3:00 م"],
  },
  // a progress report on a stage still under way (owner, Dec 2026): no handover, nothing to confirm
  lc_stage_update: {
    body: "مرحباً {{1}}، يوجد تحديث جديد على مراحل العمل في مشروعك {{2}} (مرحلة «{{3}}»). تجد التقرير والصور في صفحة مشروعك، ولأي استفسار رد على هذه الرسالة.",
    examples: ["محمد", "C-2026-001", "توريد المواد والحماية"],
  },
  lc_stage_final: {
    body: "مرحباً {{1}}، انتهينا من المرحلة الأخيرة «{{2}}» في مشروعك {{3}}. فضلاً راجعها ووقّع محضر الاستلام النهائي من صفحة مشروعك. شكراً لك.",
    examples: ["محمد", "التسليم النهائي", "C-2026-001"],
  },
  lc_stage_received: {
    body: "مرحباً {{1}}، مرحلة «{{2}}» في مشروعك {{3}} اعتُبرت مستلمة حسب العقد لانتهاء المهلة بدون ملاحظات. التفاصيل في صفحة مشروعك.",
    examples: ["محمد", "تقفيل ألواح الجبس", "C-2026-001"],
  },
  lc_handover_done: {
    body: "مرحباً {{1}}، تم الاستلام النهائي لمشروعك {{2}}، وضمان الأعمال ساري حتى {{3}}. شهادة التسليم وطلبات الصيانة في صفحة مشروعك، شكراً لك.",
    examples: ["محمد", "C-2026-001", "الأحد، 6 يونيو 2027"],
  },
  lc_handover_final: {
    body: "مرحباً {{1}}، تم الاستلام النهائي لمشروعك {{2}}. شهادة التسليم والفواتير وسندات القبض في صفحة مشروعك، شكراً لثقتك بنا.",
    examples: ["محمد", "C-2026-001"],
  },
  lc_measurement: {
    body: "مرحباً {{1}}، كشف القياس رقم {{2}} لمشروعك {{3}} جاهز في صفحة مشروعك. فضلاً راجعه ووقّع عليه أو اكتب ملاحظتك. شكراً لك.",
    examples: ["محمد", "MS-2026-001", "C-2026-001"],
  },
  lc_addendum: {
    body: "مرحباً {{1}}، أرسلنا لك ملحق الأعمال الإضافية رقم {{2}} بعنوان «{{3}}» بمبلغ {{4}}. تقدر تراجعه وتوافق عليه من صفحة مشروعك.",
    examples: ["محمد", "AD-2026-001", "سقف المجلس الإضافي", "4,500.00 ر.س"],
  },
  // --- warranty
  lc_maintenance_received: {
    body: "مرحباً {{1}}، استلمنا طلب الصيانة رقم {{2}}، وبنتواصل معك قريباً لترتيب الموعد. شكراً لك.",
    examples: ["محمد", "MR-2026-001"],
  },
  lc_maintenance_done: {
    body: "مرحباً {{1}}، تم إنجاز طلب الصيانة رقم {{2}}. فضلاً أكّد الاستلام من صفحة مشروعك. شكراً لك.",
    examples: ["محمد", "MR-2026-001"],
  },
  lc_maintenance_closed: {
    body: "مرحباً {{1}}، أغلقنا طلب الصيانة رقم {{2}}. إذا عندك أي ملاحظة رد على هذه الرسالة. شكراً لك.",
    examples: ["محمد", "MR-2026-001"],
  },
  lc_maintenance_declined: {
    body: "مرحباً {{1}}، بخصوص طلب الصيانة رقم {{2}}: نعتذر، ما نقدر ننفّذه. السبب والتفاصيل في صفحة مشروعك، ولأي استفسار رد على هذه الرسالة.",
    examples: ["محمد", "MR-2026-001"],
  },
  lc_maintenance_update: {
    body: "مرحباً {{1}}، تحديث على طلب الصيانة رقم {{2}}: «{{3}}». التفاصيل في صفحة مشروعك.",
    examples: ["محمد", "MR-2026-001", "الفني بيمرّك يوم الثلاثاء الساعة 10 الصبح"],
  },
  lc_warranty_ending: {
    body: "مرحباً {{1}}، ضمان الأعمال لمشروعك {{2}} ينتهي في {{3}}. إذا عندك ملاحظة تحتاج صيانة اطلبها من صفحة مشروعك قبل هذا التاريخ.",
    examples: ["محمد", "C-2026-001", "الأحد، 6 يونيو 2027"],
  },
  // --- success partners and subcontractors
  lc_partner_account: {
    body: "أهلاً {{1}}، تم تحديث رابط حسابك رقم {{2}} لدينا. منه تتابع العملاء المسجّلين باسمك وحالة مكافآتك، ويفتح من الزر تحت.",
    examples: ["خالد", "MK-2026-001"],
    button: { text: "حسابك", path: "m", example: "MK-2026-001/AbCdEfGhIjKlMnOp" },
  },
  lc_partner_paid: {
    body: "أهلاً {{1}}، صُرفت مكافأتك {{2}} عن العقد {{3}}، وسند الصرف رقم {{4}} في صفحتك. شكراً لك.",
    examples: ["خالد", "1,500.00 ر.س", "C-2026-001", "PV-2026-001"],
  },
  lc_sub_account: {
    body: "أهلاً {{1}}، تم تحديث رابط حسابك رقم {{2}} لدينا. منه تتابع أعمالك المسجّلة ودفعاتك وكشف حسابك، ويفتح من الزر تحت.",
    examples: ["أبو فهد", "SC-2026-001"],
    button: { text: "حسابك", path: "s", example: "SC-2026-001/AbCdEfGhIjKlMnOp" },
  },
  lc_sub_paid: {
    body: "أهلاً {{1}}، انصرف لك {{2}} عن المشروع {{3}}، وسند الصرف رقم {{4}} في صفحتك. شكراً لك.",
    examples: ["أبو فهد", "8,000.00 ر.س", "C-2026-001", "SP-2026-001"],
  },
  lc_partner_reward_due: {
    body: "أهلاً {{1}}، مكافأتك {{2}} عن العقد {{3}} صارت مستحقة، وبنصرفها لك قريباً. التفاصيل في صفحة حسابك.",
    examples: ["خالد", "1,500.00 ر.س", "C-2026-001"],
  },
  lc_sub_agreement: {
    body: "أهلاً {{1}}، تم تسجيل اتفاقية عمل لك في المشروع {{2}}. تفاصيلها ودفعاتها في صفحة حسابك.",
    examples: ["أبو فهد", "C-2026-001"],
  },
  // --- employees (their own phone)
  lc_salary_paid: {
    body: "أهلاً {{1}}، تم صرف راتبك عن شهر {{2}} بمبلغ صافي {{3}}. لأي استفسار راجع الإدارة.",
    examples: ["أحمد", "نوفمبر 2026", "4,200.00 ر.س"],
  },
  lc_document_expiry: {
    body: "أهلاً {{1}}، نذكّرك إن {{2}} الخاصة بك تنتهي بتاريخ {{3}}. فضلاً جهّز التجديد وراجع الإدارة.",
    examples: ["أحمد", "الإقامة", "الأحد، 6 ديسمبر 2026"],
  },
  // --- staff
  lc_system_alert: {
    body: "تنبيه تشغيلي لحسابك في نظام Last Coat: {{1}}. افتح النظام لمراجعة التفاصيل واتخاذ الإجراء.",
    examples: ["العميل أكّد استلام مرحلة «تقفيل ألواح الجبس» في C-2026-001"],
  },
} satisfies Record<string, WaTemplate>;

export type WaTemplateName = keyof typeof WA_TEMPLATES;
export const WA_TEMPLATE_NAMES = Object.keys(WA_TEMPLATES) as WaTemplateName[];

/** How many {{n}} variables a body uses. */
export const variableCount = (body: string) => new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size;

/** The body Meta's «create template» endpoint takes. */
export function templateCreateBody(name: WaTemplateName) {
  const t: WaTemplate = WA_TEMPLATES[name];
  const components: Record<string, unknown>[] = [{ type: "BODY", text: t.body, example: { body_text: [t.examples] } }];
  if (t.button) {
    components.push({
      type: "BUTTONS",
      buttons: [{ type: "URL", text: t.button.text, url: `${WA_SITE}/${t.button.path}/{{1}}`, example: [`${WA_SITE}/${t.button.path}/${t.button.example}`] }],
    });
  }
  return { name, language: WA_LANGUAGE, category: "UTILITY", components };
}

/**
 * A message sending template `name` to `phone` (digits, with country code). `params` fill the body
 * in order; `link` (number/token, never logged) fills the button of a template that has one.
 * Variables can't be empty or carry new lines / tabs / 4+ spaces (Meta refuses them).
 */
export function templateMessage(phone: string, name: WaTemplateName, params: readonly string[], link?: string) {
  const t: WaTemplate = WA_TEMPLATES[name];
  if (params.length !== t.examples.length) throw new Error(`template ${name} takes ${t.examples.length} values`);
  if (t.button && !link) throw new Error(`template ${name} needs its link`);
  const clean = (s: string) => (s.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim() || "—").slice(0, 900);
  const components: Record<string, unknown>[] = [{ type: "body", parameters: params.map((p) => ({ type: "text", text: clean(p) })) }];
  if (t.button && link) components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: link }] });
  return { messaging_product: "whatsapp", to: phone.replace(/\D/g, ""), type: "template", template: { name, language: { code: WA_LANGUAGE }, components } };
}

/** The text the client sees (values in place, the button as its label) — kept in the inbox's conversation. */
export function renderTemplate(name: WaTemplateName, params: readonly string[]): string {
  const t: WaTemplate = WA_TEMPLATES[name];
  const clean = (s: string) => (s.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim() || "—").slice(0, 900);
  const body = t.body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => clean(params[Number(n) - 1] ?? ""));
  return t.button ? `${body}\n[${t.button.text}]` : body;
}

/**
 * Templates that go to CLIENTS — only these are kept in the inbox conversation. Messages to
 * employees (salary, iqama), success partners and subcontractors carry amounts the inbox's readers
 * may not be allowed to see (hr.view, rewards), so they are never copied there.
 */
const CLIENT_TEMPLATES = new Set<WaTemplateName>([
  "lc_survey_booked", "lc_request_declined", "lc_quote_link", "lc_quote_pending", "lc_contract_link", "lc_contract_reminder", "lc_project_link", "lc_project_page",
  "lc_payment_due", "lc_payment_overdue", "lc_credit_due", "lc_refund_paid", "lc_receipt", "lc_transfer_rejected",
  "lc_stage_done", "lc_stage_update", "lc_stage_final", "lc_stage_received", "lc_handover_done", "lc_handover_final", "lc_measurement", "lc_addendum",
  "lc_maintenance_received", "lc_maintenance_done", "lc_maintenance_closed", "lc_maintenance_declined", "lc_maintenance_update", "lc_warranty_ending",
]);
export const keptInInbox = (name: WaTemplateName) => CLIENT_TEMPLATES.has(name);
