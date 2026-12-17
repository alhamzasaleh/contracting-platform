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
  lcp_quote_link: {
    body: "مرحباً {{1}}، عرض السعر لمشروعك «{{2}}» جاهز. تقدر تطّلع عليه وتوافق عليه أو تطلب تعديل من الزر تحت.",
    examples: ["محمد", "فلة حي النرجس"],
    button: { text: "عرض السعر", path: "p", example: "Q-2026-001/AbCdEfGhIjKlMnOp" },
  },
  // Meta classed a plain «waiting for your reply» as marketing: worded as the update on his own request
  lcp_quote_pending: {
    body: "مرحباً {{1}}، بخصوص طلبك لدينا: عرض السعر لمشروعك «{{2}}» صادر لك وما وصلنا ردّك عليه للحين. تجده في الرابط المرسل لك سابقاً في هذه المحادثة.",
    examples: ["محمد", "فلة حي النرجس"],
  },
  lcp_contract_link: {
    body: "مرحباً {{1}}، عقد مشروعك «{{2}}» جاهز للمراجعة والتوقيع من الزر تحت. لأي استفسار رد على هذه الرسالة.",
    examples: ["محمد", "فلة حي النرجس"],
    button: { text: "العقد", path: "p", example: "C-2026-001/AbCdEfGhIjKlMnOp" },
  },
  lcp_contract_reminder: {
    body: "مرحباً {{1}}، عقد مشروعك «{{2}}» جاهز للتوقيع. افتحه من الرابط اللي أرسلناه لك سابقاً في هذه المحادثة.",
    examples: ["محمد", "فلة حي النرجس"],
  },
  // lcp_project_link was re-classed Marketing by Meta → this wording (Dec 2026)
  lcp_project_page: {
    body: "مرحباً {{1}}، بخصوص عقدك المعتمد لدينا: تم تفعيل صفحة متابعة مشروعك «{{2}}»، وفيها مراحل العمل والدفعات والضمان، وتفتح من الزر تحت.",
    examples: ["محمد", "فلة حي النرجس"],
    button: { text: "صفحة المشروع", path: "p", example: "C-2026-001/AbCdEfGhIjKlMnOp" },
  },
  // a contract without a warranty: the same page, never naming a warranty (owner, Dec 2026)
  lcp_project_follow: {
    body: "مرحباً {{1}}، بخصوص عقدك المعتمد لدينا: تم تفعيل صفحة متابعة مشروعك «{{2}}»، وفيها مراحل العمل والدفعات، وتفتح من الزر تحت.",
    examples: ["محمد", "فلة حي النرجس"],
    button: { text: "صفحة المشروع", path: "p", example: "C-2026-001/AbCdEfGhIjKlMnOp" },
  },
  // --- money (the payment texts say where to upload a transfer receipt; Meta names can't be reused)
  lcp_payment_due: {
    body: "مرحباً {{1}}، حان موعد دفعة «{{2}}» لمشروعك «{{3}}» بمبلغ {{4}}. تفاصيلها وطريقة السداد في صفحة مشروعك، وإذا حوّلت ارفع إيصال الحوالة من نفس الصفحة. شكراً لك.",
    examples: ["محمد", "الثانية — عند استلام مرحلة تقفيل ألواح الجبس", "فلة حي النرجس", "12,000.00 ر.س"],
  },
  lcp_payment_overdue: {
    body: "مرحباً {{1}}، دفعة «{{2}}» لمشروعك «{{3}}» بمبلغ {{4}} متأخرة {{5}} يوم. نرجو التكرّم بالسداد، وإذا حوّلت ارفع إيصال الحوالة من صفحة مشروعك. شكراً لك.",
    examples: ["محمد", "الثانية — عند استلام مرحلة تقفيل ألواح الجبس", "فلة حي النرجس", "12,000.00 ر.س", "8"],
  },
  // lcp_credit_due was re-classed Marketing by Meta → this wording (Dec 2026)
  lcp_measure_settlement: {
    body: "مرحباً {{1}}، تحديث على حساب مشروعك «{{2}}»: بعد اعتماد كشف القياس نتج فرق لصالحك بمبلغ {{3}}، وبنتواصل معك لترتيب صرفه حسب العقد. التفاصيل في صفحة مشروعك.",
    examples: ["محمد", "فلة حي النرجس", "350.00 ر.س"],
  },
  lcp_refund_paid: {
    body: "مرحباً {{1}}، صرفنا لك المبلغ المستحق {{2}} عن مشروعك «{{3}}». التفاصيل في صفحة مشروعك، شكراً لك.",
    examples: ["محمد", "350.00 ر.س", "فلة حي النرجس"],
  },
  lcp_receipt: {
    body: "مرحباً {{1}}، استلمنا منك {{2}} عن «{{3}}» لمشروعك «{{4}}». سند القبض رقم {{5}} متاح في صفحة مشروعك. شكراً لك.",
    examples: ["محمد", "12,000.00 ر.س", "الدفعة الأولى", "فلة حي النرجس", "RV-2026-001"],
  },
  lcp_transfer_rejected: {
    body: "مرحباً {{1}}، راجعنا إيصال الحوالة بمبلغ {{2}} لمشروعك «{{3}}» وما قدرنا نأكّد وصوله: {{4}}. التفاصيل في صفحة مشروعك.",
    examples: ["محمد", "12,000.00 ر.س", "فلة حي النرجس", "المبلغ ما وصل الحساب للحين"],
  },
  // --- execution
  lcp_stage_done: {
    body: "مرحباً {{1}}، انتهينا من مرحلة «{{2}}» في مشروعك «{{3}}». فضلاً راجعها من صفحة مشروعك وأكّد الاستلام أو اكتب ملاحظاتك خلال {{4}} (حتى {{5}})، وإذا ما وصلتنا ملاحظات خلالها تُعتبر المرحلة مستلمة حسب العقد.",
    examples: ["محمد", "تقفيل ألواح الجبس", "فلة حي النرجس", "يومي عمل", "الأحد 6 ديسمبر 3:00 م"],
  },
  // a progress report on a stage still under way (owner, Dec 2026): no handover, nothing to confirm
  lcp_stage_update: {
    body: "مرحباً {{1}}، يوجد تحديث جديد على مراحل العمل في مشروعك «{{2}}» (مرحلة «{{3}}»). تجد التقرير والصور في صفحة مشروعك، ولأي استفسار رد على هذه الرسالة.",
    examples: ["محمد", "فلة حي النرجس", "توريد المواد والحماية"],
  },
  lcp_stage_final: {
    body: "مرحباً {{1}}، انتهينا من المرحلة الأخيرة «{{2}}» في مشروعك «{{3}}». فضلاً راجعها ووقّع محضر الاستلام النهائي من صفحة مشروعك. شكراً لك.",
    examples: ["محمد", "التسليم النهائي", "فلة حي النرجس"],
  },
  lcp_stage_received: {
    body: "مرحباً {{1}}، مرحلة «{{2}}» في مشروعك «{{3}}» اعتُبرت مستلمة حسب العقد لانتهاء المهلة بدون ملاحظات. التفاصيل في صفحة مشروعك.",
    examples: ["محمد", "تقفيل ألواح الجبس", "فلة حي النرجس"],
  },
  lcp_handover_done: {
    body: "مرحباً {{1}}، تم الاستلام النهائي لمشروعك «{{2}}»، وضمان الأعمال ساري حتى {{3}}. شهادة التسليم وطلبات الصيانة في صفحة مشروعك، شكراً لك.",
    examples: ["محمد", "فلة حي النرجس", "الأحد، 6 يونيو 2027"],
  },
  lcp_handover_final: {
    body: "مرحباً {{1}}، تم الاستلام النهائي لمشروعك «{{2}}». شهادة التسليم والفواتير وسندات القبض محفوظة في صفحة مشروعك.",
    examples: ["محمد", "فلة حي النرجس"],
  },
  // «توريد فقط» (Dec 2026): the items reached the site / were received (signed or deemed) — never «stage» or «handover»
  lcp_supply_delivered: {
    body: "مرحباً {{1}}، وصلت البنود المطلوبة لمشروعك «{{2}}» إلى الموقع. فضلاً راجعها وأكّد الاستلام بتوقيعك من صفحة مشروعك، أو اكتب ملاحظاتك خلال {{3}} (حتى {{4}})، وإذا ما وصلتنا ملاحظات خلالها تُعتبر مستلمة حسب العقد.",
    examples: ["عبدالله", "شبكة فيلا الملقا", "يومي عمل", "الأحد 20 ديسمبر 3:00 م"],
  },
  lcp_supply_received: {
    body: "مرحباً {{1}}، تم استلام البنود المورّدة لمشروعك «{{2}}». محضر التسليم والاستلام والفواتير محفوظة في صفحة مشروعك، شكراً لك.",
    examples: ["عبدالله", "شبكة فيلا الملقا"],
  },
  lcp_supply_deemed: {
    body: "مرحباً {{1}}، البنود المورّدة لمشروعك «{{2}}» اعتُبرت مستلمة حسب العقد لانتهاء المهلة بدون ملاحظات. محضر التسليم والاستلام في صفحة مشروعك.",
    examples: ["عبدالله", "شبكة فيلا الملقا"],
  },
  lcp_measurement: {
    body: "مرحباً {{1}}، كشف القياس لمشروعك «{{2}}» جاهز في صفحة مشروعك. فضلاً راجعه ووقّع عليه أو اكتب ملاحظتك. شكراً لك.",
    examples: ["محمد", "فلة حي النرجس"],
  },
  lcp_addendum: {
    body: "مرحباً {{1}}، أرسلنا لك ملحق الأعمال الإضافية «{{2}}» لمشروعك «{{3}}» بمبلغ {{4}}. تقدر تراجعه وتوافق عليه من صفحة مشروعك.",
    examples: ["محمد", "سقف المجلس الإضافي", "فلة حي النرجس", "4,500.00 ر.س"],
  },
  // --- warranty
  lcp_maintenance_received: {
    body: "مرحباً {{1}}، استلمنا طلب الصيانة رقم {{2}} لمشروعك «{{3}}»، وبنتواصل معك قريباً لترتيب الموعد. شكراً لك.",
    examples: ["محمد", "MR-2026-001", "فلة حي النرجس"],
  },
  lcp_maintenance_done: {
    body: "مرحباً {{1}}، تم إنجاز طلب الصيانة رقم {{2}} لمشروعك «{{3}}». فضلاً أكّد الاستلام من صفحة مشروعك. شكراً لك.",
    examples: ["محمد", "MR-2026-001", "فلة حي النرجس"],
  },
  lcp_maintenance_closed: {
    body: "مرحباً {{1}}، أغلقنا طلب الصيانة رقم {{2}} لمشروعك «{{3}}». إذا عندك أي ملاحظة رد على هذه الرسالة. شكراً لك.",
    examples: ["محمد", "MR-2026-001", "فلة حي النرجس"],
  },
  lcp_maintenance_declined: {
    body: "مرحباً {{1}}، بخصوص طلب الصيانة رقم {{2}} لمشروعك «{{3}}»: نعتذر، ما نقدر ننفّذه. السبب والتفاصيل في صفحة مشروعك، ولأي استفسار رد على هذه الرسالة.",
    examples: ["محمد", "MR-2026-001", "فلة حي النرجس"],
  },
  lcp_maintenance_update: {
    body: "مرحباً {{1}}، تحديث على طلب الصيانة رقم {{2}} لمشروعك «{{3}}»: «{{4}}». التفاصيل في صفحة مشروعك.",
    examples: ["محمد", "MR-2026-001", "فلة حي النرجس", "الفني بيمرّك يوم الثلاثاء الساعة 10 الصبح"],
  },
  lcp_warranty_ending: {
    body: "مرحباً {{1}}، ضمان الأعمال لمشروعك «{{2}}» ينتهي في {{3}}. إذا عندك ملاحظة تحتاج صيانة اطلبها من صفحة مشروعك قبل هذا التاريخ.",
    examples: ["محمد", "فلة حي النرجس", "الأحد، 6 يونيو 2027"],
  },
  // --- success partners and subcontractors
  lcp_partner_account: {
    body: "أهلاً {{1}}، تم تحديث رابط حسابك لدينا. منه تتابع العملاء المسجّلين باسمك وحالة مكافآتك، ويفتح من الزر تحت.",
    examples: ["خالد"],
    button: { text: "حسابك", path: "m", example: "MK-2026-001/AbCdEfGhIjKlMnOp" },
  },
  lcp_partner_paid: {
    body: "أهلاً {{1}}، صُرفت مكافأتك {{2}} عن مشروع «{{3}}»، وسند الصرف رقم {{4}} في صفحتك. شكراً لك.",
    examples: ["خالد", "1,500.00 ر.س", "خالد العتيبي · فلة حي النرجس", "PV-2026-001"],
  },
  lcp_sub_account: {
    body: "أهلاً {{1}}، تم تحديث رابط حسابك لدينا. منه تتابع أعمالك المسجّلة ودفعاتك وكشف حسابك، ويفتح من الزر تحت.",
    examples: ["أبو فهد"],
    button: { text: "حسابك", path: "s", example: "SC-2026-001/AbCdEfGhIjKlMnOp" },
  },
  lcp_sub_paid: {
    body: "أهلاً {{1}}، انصرف لك {{2}} عن مشروع «{{3}}»، وسند الصرف رقم {{4}} في صفحتك. شكراً لك.",
    examples: ["أبو فهد", "8,000.00 ر.س", "خالد العتيبي · فلة حي النرجس", "SP-2026-001"],
  },
  // piece 4و: no button (his page's token is never stored), never our numbers
  lcp_sub_due: {
    // «مبلغ», not «دفعة»: an advance may already cover part of it (Sara); no page assumed — he may have no live link
    body: "أهلاً {{1}}، استحق لك مبلغ {{2}} في مشروع «{{3}}» {{4}}، وموعد صرفه {{5}}. والتفاصيل في كشف حسابك معنا.",
    examples: ["شركة الأمان", "2,553.00 ر.س", "خالد العتيبي · فلة حي النرجس", "بعد استلام العميل مرحلة «التركيب»", "يوم الخميس 24 ديسمبر"],
  },
  // piece 4هـ-1: a warranty request forwarded to him; staff are warned when he has no live page link
  lcp_sub_warranty: {
    body: "أهلاً {{1}}، وصلك طلب صيانة ضمان على أعمالك في مشروع «{{2}}»: «{{3}}». تفاصيله وصوره في صفحتك، ونرجو ردك خلال يومين بالقبول وتحديد يوم الزيارة أو الاعتذار.",
    examples: ["شركة الأمان", "خالد العتيبي · فلة حي النرجس", "تشققات في دهان سقف المجلس"],
  },
  // piece 4ح (Dec 2026): his page link says until when it opens; without a live link nothing names his page
  lcp_sub_link_new: {
    body: "أهلاً {{1}}، هذا رابط حسابك لدينا، وهو صالح حتى {{2}}. منه تتابع أعمالك المسجّلة ودفعاتك وكشف حسابك، ويفتح من الزر تحت.",
    examples: ["أبو فهد", "الثلاثاء، 16 مارس 2027"],
    button: { text: "حسابك", path: "s", example: "SC-2026-001/AbCdEfGhIjKlMnOp" },
  },
  lcp_sub_link_extended: {
    body: "أهلاً {{1}}، تم تمديد رابط حسابك لدينا حتى {{2}}. هو نفس الرابط اللي وصلك سابقاً في هذي المحادثة، وما تحتاج رابط جديد.",
    examples: ["أبو فهد", "الثلاثاء، 16 مارس 2027"],
  },
  lcp_sub_paid_until: {
    body: "أهلاً {{1}}، انصرف لك {{2}} عن مشروع «{{3}}»، وسند الصرف في صفحتك ورابطها صالح حتى {{4}}. شكراً لك.",
    examples: ["أبو فهد", "8,000.00 ر.س", "خالد العتيبي · فلة حي النرجس", "الثلاثاء، 16 مارس 2027"],
  },
  lcp_sub_paid_nolink: {
    body: "أهلاً {{1}}، انصرف لك {{2}} عن مشروع «{{3}}». شكراً لك.",
    examples: ["أبو فهد", "8,000.00 ر.س", "خالد العتيبي · فلة حي النرجس"],
  },
  // piece 5ج-1: money he gave back to us; never our SR number, his page only while his link is live
  lcp_sub_refund_until: {
    body: "أهلاً {{1}}، استلمنا منك {{2}} عن مشروع «{{3}}»، وسند القبض في صفحتك ورابطها صالح حتى {{4}}. شكراً لك.",
    examples: ["أبو فهد", "300.00 ر.س", "خالد العتيبي · فلة حي النرجس", "الثلاثاء، 16 مارس 2027"],
  },
  lcp_sub_refund_nolink: {
    body: "أهلاً {{1}}، استلمنا منك {{2}} عن مشروع «{{3}}». شكراً لك.",
    examples: ["أبو فهد", "300.00 ر.س", "خالد العتيبي · فلة حي النرجس"],
  },
  lcp_sub_agreement_until: {
    body: "أهلاً {{1}}، تم تسجيل اتفاقية عمل لك في مشروع «{{2}}». تفاصيلها ودفعاتها في صفحة حسابك، ورابطها صالح حتى {{3}}، ولأي استفسار رد على هذي الرسالة.",
    examples: ["أبو فهد", "خالد العتيبي · فلة حي النرجس", "الثلاثاء، 16 مارس 2027"],
  },
  lcp_sub_agreement_nolink: {
    body: "أهلاً {{1}}، تم تسجيل اتفاقية عمل لك في مشروع «{{2}}». لتفاصيلها ودفعاتها تواصل معنا على هذا الرقم.",
    examples: ["أبو فهد", "خالد العتيبي · فلة حي النرجس"],
  },
  // piece 5ب: his agreement sent for his signature (no button: the token is never stored); sent only with a live link
  lcp_sub_agreement_sign: {
    body: "أهلاً {{1}}، اتفاقية عملك في مشروع «{{2}}» جاهزة وبانتظار توقيعك، ورابط صفحة حسابك صالح حتى {{3}}. افتح الصفحة لقراءة البنود والتوقيع عليها.",
    examples: ["أبو فهد", "خالد العتيبي · فلة حي النرجس", "الثلاثاء، 16 مارس 2027"],
  },
  // piece 4ز: an extra work order (his price only, never ours or the client's numbers); sent only with a live link
  lcp_sub_order: {
    body: "أهلاً {{1}}، وصلك أمر عمل إضافي في مشروع «{{2}}» بمبلغ {{3}}. السعر شامل المواد والتنفيذ، وتفاصيله في صفحة حسابك ورابطها صالح حتى {{4}}، ونرجو ردك خلال يومين بالقبول أو الاعتذار.",
    examples: ["أبو فهد", "خالد العتيبي · فلة حي النرجس", "1,300.00 ر.س", "الثلاثاء، 16 مارس 2027"],
  },
  lcp_sub_warranty_until: {
    body: "أهلاً {{1}}، وصلك طلب صيانة ضمان على أعمالك في مشروع «{{2}}»: «{{3}}». تفاصيله وصوره في صفحتك ورابطها صالح حتى {{4}}، ونرجو ردك خلال يومين بالقبول وتحديد يوم الزيارة أو الاعتذار.",
    examples: ["شركة الأمان", "خالد العتيبي · فلة حي النرجس", "تشققات في دهان سقف المجلس", "الثلاثاء، 16 مارس 2027"],
  },
  lcp_sub_warranty_nolink: {
    body: "أهلاً {{1}}، وصلك طلب صيانة ضمان على أعمالك في مشروع «{{2}}»: «{{3}}». نرجو تواصلك معنا خلال يومين بالقبول وتحديد يوم الزيارة أو الاعتذار.",
    examples: ["شركة الأمان", "خالد العتيبي · فلة حي النرجس", "تشققات في دهان سقف المجلس"],
  },
  lcp_partner_reward_due: {
    body: "أهلاً {{1}}، مكافأتك {{2}} عن مشروع «{{3}}» صارت مستحقة، وبنصرفها لك قريباً. التفاصيل في صفحة حسابك.",
    examples: ["خالد", "1,500.00 ر.س", "خالد العتيبي · فلة حي النرجس"],
  },
  lcp_sub_agreement: {
    body: "أهلاً {{1}}، تم تسجيل اتفاقية عمل لك في مشروع «{{2}}». تفاصيلها ودفعاتها في صفحة حسابك.",
    examples: ["أبو فهد", "خالد العتيبي · فلة حي النرجس"],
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
  // lc_system_alert was re-classed Marketing by Meta → this wording (Dec 2026)
  lcp_staff_update: {
    body: "إشعار بخصوص عملية مسجّلة في حسابك لدى Last Coat: {{1}}. تفاصيل العملية متاحة في النظام.",
    examples: ["العميل أكّد استلام مرحلة «تقفيل ألواح الجبس» في مشروع فلة حي النرجس"],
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
  "lc_survey_booked", "lc_request_declined", "lcp_quote_link", "lcp_quote_pending", "lcp_contract_link", "lcp_contract_reminder", "lcp_project_page", "lcp_project_follow",
  "lcp_payment_due", "lcp_payment_overdue", "lcp_measure_settlement", "lcp_refund_paid", "lcp_receipt", "lcp_transfer_rejected",
  "lcp_stage_done", "lcp_stage_update", "lcp_stage_final", "lcp_stage_received", "lcp_handover_done", "lcp_handover_final", "lcp_measurement", "lcp_addendum",
  "lcp_supply_delivered", "lcp_supply_received", "lcp_supply_deemed",
  "lcp_maintenance_received", "lcp_maintenance_done", "lcp_maintenance_closed", "lcp_maintenance_declined", "lcp_maintenance_update", "lcp_warranty_ending",
]);
export const keptInInbox = (name: WaTemplateName) => CLIENT_TEMPLATES.has(name);
