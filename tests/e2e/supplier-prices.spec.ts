import { expect, test } from "@playwright/test";

/** Supplier prices (owner, Nov 2026): the material page, the supplier page, specs, delete. */
test("material page: every supplier's price per pack, the preferred one, history, add a price", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products/MT-2026-004");
  await expect(page.getByRole("heading", { name: "دهان جدران داخلي مطفي" })).toBeVisible();
  const pack18 = page.getByTestId("material-pack").first();
  await expect(pack18.getByTestId("supplier-price")).toHaveCount(3);
  await expect(pack18.getByText("المفضّل", { exact: true })).toBeVisible();
  // the preferred supplier is dearer than the cheapest: said
  await expect(pack18.getByText(/المورد المفضّل أغلى من الأرخص/)).toBeVisible();
  await expect(pack18.getByText(/قبل الضريبة/).first()).toBeVisible();
  await pack18.getByRole("button", { name: "سجل الأسعار" }).click();
  await expect(pack18.getByTestId("price-history").locator("li")).toHaveCount(6);
  await expect(pack18.getByText("PO-2026-014")).toBeVisible();
  await pack18.getByRole("button", { name: "إضافة سعر مورد" }).click();
  await expect(page.getByRole("dialog").getByText("السعر شامل الضريبة")).toBeVisible();
  await expect(page.getByRole("dialog").getByLabel("المورد")).toBeVisible();
});

test("material page: a board's specs show as chips; the supplier name links to his page", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products/MT-2026-011");
  for (const chip of ["سماكة 12.5 مم", "مقاوم للرطوبة", "مقاس 120×240 سم"]) await expect(page.getByText(chip, { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "مستودع مواد البناء" }).first().click();
  await expect(page).toHaveURL(/\/catalogue\/suppliers\/SU-2026-002$/);
});

test("supplier page: what he sells, compared with the cheapest, and his history", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers/SU-2026-001");
  await expect(page.getByRole("heading", { name: "مؤسسة الدهانات الحديثة" })).toBeVisible();
  await expect(page.getByTestId("supplier-item")).toHaveCount(2);
  // his unified number and address (owner, Dec 2026)
  await expect(page.getByTestId("supplier-cr")).toHaveText("الرقم الموحد 1010123456");
  await expect(page.getByTestId("supplier-address")).toHaveText("الرياض، حي العليا، شارع التخصصي");
  await expect(page.getByText(/فيه مورد أرخص بـ/)).toBeVisible();
  await page.getByTestId("supplier-item").first().getByRole("button", { name: "سجل الأسعار" }).click();
  await expect(page.getByTestId("price-history").locator("li")).toHaveCount(3);
  await expect(page.getByRole("link", { name: /دهان جدران داخلي مطفي/ }).first()).toHaveAttribute("href", "/dev/preview/catalogue/products/MT-2026-004");
});

test("deleting a material asks first and says what goes with it", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products/MT-2026-004");
  await page.getByRole("button", { name: "حذف المادة" }).click();
  await expect(page.getByRole("dialog").getByText(/تنحذف المادة بماركاتها/)).toBeVisible();
});

test("the materials list and the suppliers list open these pages", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers");
  await expect(page.getByRole("link", { name: "مؤسسة الدهانات الحديثة" })).toHaveAttribute("href", "/dev/preview/catalogue/suppliers/SU-2026-001");
  await page.goto("/dev/preview/catalogue/products");
  await expect(page.locator('a[href^="/dev/preview/catalogue/products/MT-"]').first()).toBeVisible();
});

/** Batch 2: invoices update prices, supplier comparison, price analysis, old prices. */
test("a recorded purchase offers its invoice's prices; only ticked lines are taken", async ({ page }) => {
  await page.goto("/dev/preview/purchases/recorded");
  const card = page.getByTestId("invoice-prices");
  await expect(card.getByText("تحديث أسعار مؤسسة الدهانات الحديثة من هذه الفاتورة")).toBeVisible();
  await expect(card.getByText(/أعلى بـ/)).toBeVisible();
  await expect(card.getByText("أول سعر لهذا المورد")).toBeVisible();
  await expect(card.getByText("نفس السعر المسجّل")).toBeVisible();
  const boxes = card.getByRole("checkbox");
  // the changed line with a known pack is ticked; the line without a pack waits for one; the unchanged one has nothing to tick
  await expect(boxes).toHaveCount(2);
  await expect(boxes.nth(0)).toBeChecked();
  await expect(boxes.nth(1)).toBeDisabled();
  await expect(card.getByText("18 لتر").first()).toBeVisible();
  await expect(card.getByText(/ما فيه شي يحتاج تحديث/)).toHaveCount(0);
  await card.getByLabel("أي عبوة؟").nth(1).selectOption({ index: 2 });
  await expect(boxes.nth(1)).toBeChecked();
  await card.getByRole("button", { name: "اعتماد الأسعار المختارة" }).click();
});

test("the quote page and a new purchase compare suppliers at today's prices", async ({ page }) => {
  await page.goto("/dev/preview/quotations/detail");
  const q = page.getByTestId("supplier-comparison");
  await expect(q.getByText("مقارنة الموردين")).toBeVisible();
  await expect(q.getByText(/أرخص عند مستودع مواد البناء/)).toBeVisible();
  await expect(q.getByTestId("split-saving")).toContainText("لو اشتريت كل مادة من أرخص مورد");
  await page.goto("/dev/preview/purchases/new");
  await expect(page.getByTestId("supplier-comparison")).toBeVisible();
});

test("material page: the price analysis per pack (period, lowest / highest / average, changes)", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products/MT-2026-004");
  const pack18 = page.getByTestId("material-pack").first();
  await pack18.getByRole("button", { name: "سجل الأسعار" }).click();
  const a = pack18.getByTestId("price-analysis");
  await expect(a.getByText("تحليل السعر")).toBeVisible();
  for (const s of ["أقل سعر", "أعلى سعر", "المتوسط"]) await expect(a.getByText(s, { exact: true })).toBeVisible();
  await a.getByText("الكل", { exact: true }).click();
  await expect(a.getByTestId("price-changes").locator("li").first()).toBeVisible();
  await expect(a.getByText(/الأرخص أغلب الفترة/)).toBeVisible();
});

test("the old-prices reminder opens the list filtered to them", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products?stale=1");
  await expect(page.getByTestId("stale-filter")).toContainText("مواد سعرها أقدم من 90 يوماً أو انتهى عرض المورد");
  await page.getByRole("link", { name: "عرض كل المواد" }).click();
  await expect(page).toHaveURL(/\/catalogue\/products$/);
  await expect(page.getByTestId("stale-filter")).toHaveCount(0);
});

/** Batch 3: a supplier's quote read by AI, his saved names, validity, asking for prices. */
test("supplier page: read his quote, review each line, remember his names", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers/SU-2026-001");
  // ask for prices from the owner's own WhatsApp, listing what he sells
  const wa = page.getByRole("link", { name: "اطلب أسعار بالواتساب" });
  await expect(wa).toHaveAttribute("href", /^https:\/\/wa\.me\/966551112233\?text=/);
  expect(decodeURIComponent((await wa.getAttribute("href"))!)).toContain("دهان جدران داخلي مطفي");
  // a quote price past its validity is warned, not hidden
  await expect(page.getByText(/انتهى العرض/).first()).toBeVisible();
  // his saved names
  await expect(page.getByTestId("supplier-aliases")).toContainText("فينوماستيك مطفي سطل كبير");
  await page.getByRole("button", { name: "قراءة عرض سعر" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles({ name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  const lines = dialog.getByTestId("quote-lines").locator("li");
  await expect(lines).toHaveCount(6);
  // his unified number / address read from his own quote: saved only where his record is empty
  await expect(dialog.getByTestId("quote-supplier-details")).toContainText("الرقم الموحد 1010123456");
  // a saved name is ticked by itself; a guess waits for the owner's tick; a line without a pack can't be ticked
  await expect(lines.nth(0).getByText("اسم محفوظ")).toBeVisible();
  await expect(lines.nth(0).getByRole("checkbox").first()).toBeChecked();
  await expect(lines.nth(1).getByText("اقتراح")).toBeVisible();
  await expect(lines.nth(1).getByRole("checkbox").first()).not.toBeChecked();
  await expect(lines.nth(2).getByRole("checkbox").first()).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "اعتماد 1 من الأسعار" })).toBeEnabled();
  await lines.nth(1).getByRole("checkbox").first().check();
  await lines.nth(2).getByRole("combobox").selectOption("k-j4");
  await expect(dialog.getByRole("button", { name: "اعتماد 3 من الأسعار" })).toBeEnabled();
  // the same material twice is refused before sending
  await lines.nth(2).getByRole("combobox").selectOption("k-j18");
  await expect(dialog.getByText("نفس المادة مختارة لسطرين")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /من الأسعار/ })).toBeDisabled();
});

/** Owner report (Nov 2026): the AI suggests the material for lines in the supplier's own words; one tap confirms them. */
test("supplier quote: the AI's suggestions wait for the owner, then one tap confirms them", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers/SU-2026-001");
  await page.getByRole("button", { name: "قراءة عرض سعر" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles({ name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  const ai = dialog.getByTestId("quote-lines").locator("li").nth(3);
  await expect(ai.getByText("مقترح آلياً", { exact: true })).toBeVisible();
  await expect(ai.getByRole("checkbox").first()).not.toBeChecked();
  await expect(dialog.getByRole("button", { name: "اعتماد 1 من الأسعار" })).toBeEnabled();
  await dialog.getByTestId("quote-ai-suggestions").getByRole("button", { name: "اعتماد كل الاقتراحات" }).click();
  await expect(ai.getByRole("checkbox").first()).toBeChecked();
  await expect(dialog.getByRole("button", { name: "اعتماد 2 من الأسعار" })).toBeEnabled();
  await expect(dialog.getByTestId("quote-ai-suggestions")).toHaveCount(0);
});

/**
 * Owner report (Dec 2026): a dealer's quote (brand only on its header, «Piece» lines, a size not on
 * file) asked for new materials, and kept the price before the discount. From the suppliers list:
 * a new supplier from the document, each price = the line's total after the discount with VAT ÷
 * its quantity, and a missing size offered as a new pack of the same material.
 */
test("suppliers list: a new supplier's quote — totals after the discount, a new pack of the same material", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers");
  await page.getByRole("button", { name: "قراءة عرض سعر" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "قراءة عرض سعر مورد" })).toBeVisible();
  await dialog.locator("input[type=file]").setInputFiles({ name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  // the supplier isn't on file: added with the name and VAT number read
  const sup = dialog.getByTestId("quote-supplier");
  await expect(sup).toContainText("مورد جديد");
  await expect(sup.getByRole("textbox").first()).toHaveValue("مؤسسة ألوان الخليج التجارية");
  await expect(sup.getByRole("textbox").nth(1)).toHaveValue("310000000000013");
  // his unified number and address read too (owner, Dec 2026)
  await expect(sup.getByRole("textbox").nth(2)).toHaveValue("7001234567");
  await expect(sup.getByRole("textbox").nth(3)).toHaveValue("الرياض، حي السلي، طريق الخرج");
  // every line priced from its own total with VAT: no document switch to guess
  await expect(dialog.getByText("الأسعار من إجمالي كل سطر بعد الخصم شامل الضريبة")).toBeVisible();
  const lines = dialog.getByTestId("quote-lines").locator("li");
  await expect(lines).toHaveCount(5);
  // NEWTEX: 4479.94 ÷ 40 = 112 — the Al-Jazeera profile 30 kg, known by its maker's name: ticked by itself, whatever the colour
  await expect(lines.nth(0).getByRole("textbox").last()).toHaveValue(/^112(\.00)?$/);
  await expect(lines.nth(0).getByText("إجمالي السطر بعد الخصم شامل الضريبة ÷ 40")).toBeVisible();
  await expect(lines.nth(0).getByRole("combobox")).toHaveValue("k-prof-z");
  await expect(lines.nth(0).getByText("معروف", { exact: true })).toBeVisible();
  await expect(lines.nth(0).getByRole("checkbox").first()).toBeChecked();
  await expect(lines.nth(0).getByText("احفظ اسم المورد")).toHaveCount(0);
  // another colour of the same pail: known, but not ticked twice (the colour has no price)
  await expect(lines.nth(3).getByText("معروف", { exact: true })).toBeVisible();
  await expect(lines.nth(3).getByRole("checkbox").first()).not.toBeChecked();
  // kg on the quote, litres on file: flagged, never ticked by itself nor by «confirm all»
  await expect(lines.nth(4).getByText(/العرض بالكيلو والمادة مسجّلة باللتر/)).toBeVisible();
  await expect(lines.nth(4).getByRole("checkbox").first()).not.toBeChecked();
  await expect(dialog.getByTestId("quote-ai-suggestions")).toHaveCount(0);
  // MAX PRIMER 16.2 L: a new pack of «أساس خارجي — الجزيرة», not a new material
  await expect(lines.nth(1).getByText("عبوة جديدة", { exact: true })).toBeVisible();
  await expect(lines.nth(1).getByRole("combobox").locator("option:checked")).toHaveText(/عبوة جديدة: أساس خارجي، الجزيرة Al-Jazeera · 16.2/);
  await expect(lines.nth(1).getByRole("textbox").last()).toHaveValue("130.41");
  await expect(lines.nth(1).getByRole("checkbox").first()).not.toBeChecked();
  // BLUE BIRD 20 YARDS 2 IN: a new brand on «شريط لاصق», the roll in metres / cm — not «بدون ماركة»
  await expect(lines.nth(2).getByText("ماركة جديدة", { exact: true })).toBeVisible();
  await expect(lines.nth(2).getByRole("combobox").locator("option:checked")).toHaveText(/ماركة جديدة: BLUE BIRD، شريط لاصق · لفة 18.3 م × 5.1 سم/);
  // the tape is counted by length now (owner, Dec 2026): 20 yards = our 18.3 m roll, nothing to review
  await expect(lines.nth(2).getByTestId("quote-size-differs")).toHaveCount(0);
  await lines.nth(1).getByRole("checkbox").first().check();
  await expect(dialog.getByRole("button", { name: "اعتماد 2 من الأسعار" })).toBeEnabled();
  // no name, no new supplier
  await sup.getByRole("textbox").first().fill("");
  await expect(dialog.getByText("اكتب اسم المورد")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /من الأسعار/ })).toBeDisabled();
});

/** Owner (Dec 2026): every maker names the material its own way — each brand row keeps its maker's name. */
test("materials: each brand row shows and edits its maker's own name", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products");
  const named = page.getByTestId("brand-trade-name").first();
  await expect(named).toHaveText("Fenomastic");
  await named.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("اسمه عند الشركة")).toHaveValue("Fenomastic");
  await dialog.getByRole("button", { name: "إلغاء" }).click();
  // a brand row without one offers to add it
  await expect(page.getByRole("button", { name: "+ اسمه عند الشركة" }).first()).toBeVisible();
});

test("supplier quote: the maker's name read on a line is learnt for its brand row on approval", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers");
  await page.getByRole("button", { name: "قراءة عرض سعر" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles({ name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(dialog.getByTestId("quote-lines").locator("li").nth(1).getByTestId("quote-trade-name")).toContainText("MAX PRIMER");
});

test("material page: the maker's name shows on its brand and can be edited there", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products/MT-2026-004");
  await expect(page.getByTestId("material-trade-name")).toHaveText("Fenomastic");
  await page.getByTestId("material-trade-name").click();
  await expect(page.getByRole("dialog").getByLabel("اسمه عند الشركة")).toHaveValue("Fenomastic");
  await page.getByRole("dialog").getByRole("button", { name: "إلغاء" }).click();
  // the other brand offers to add one
  await expect(page.getByTestId("material-brand").filter({ hasText: "الجزيرة" }).getByRole("button", { name: "+ اسمه عند الشركة" })).toBeVisible();
});

/** Owner (Dec 2026): a brand hidden by mistake had no way back. */
test("material page: a hidden brand can be shown again", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products/MT-2026-004");
  const hidden = page.getByTestId("material-brand").filter({ hasText: "الوطنية" });
  await expect(hidden.getByText("مخفية")).toBeVisible();
  await expect(hidden.getByRole("button", { name: "إظهار" })).toBeVisible();
});

test("materials list: a hidden brand is listed under its material with «إظهار»", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products");
  const row = page.getByTestId("hidden-brands").first();
  await expect(row).toContainText("ماركات مخفية");
  await expect(row.getByRole("button", { name: /إظهار الوطنية/ })).toBeVisible();
});

/** Owner (Dec 2026): a quote listing one profile in 0.40 and 0.50 mm — each gauge is an option of our one C channel, never a new material. */
test("supplier quote: two steel gauges of one profile become two options of our one channel", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers/SU-2026-001");
  await page.getByRole("button", { name: "قراءة عرض سعر" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles({ name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  const lines = dialog.getByTestId("quote-lines").locator("li");
  const g5 = lines.nth(4);
  const g4 = lines.nth(5);
  // two gauges of one material: each starts as a new option under it, waiting for the owner's tick
  await expect(g5.getByRole("combobox")).toHaveValue("spec:1");
  await expect(g5.getByRole("combobox").locator("option:checked")).toContainText("خيار جديد تحت «قطاع C رئيسي»");
  await expect(g5.getByRole("combobox").locator("option:checked")).toContainText("حديد 0.5 مم");
  await expect(g4.getByRole("combobox").locator("option:checked")).toContainText("حديد 0.4 مم");
  await expect(g5.getByRole("checkbox").first()).not.toBeChecked();
  // the owner may say ours is the 0.50 one: the gauge is saved on it
  await g5.getByRole("combobox").selectOption("spec:0");
  await expect(g5.getByTestId("spec-hint")).toContainText("تنحفظ حديد 0.5 مم لـ«قطاع C رئيسي»");
  await expect(g4.getByTestId("spec-hint")).toContainText("يضاف خيار حديد 0.4 مم تحت «قطاع C رئيسي»");
  await g4.getByRole("checkbox").first().check();
  await expect(dialog.getByRole("button", { name: "اعتماد 3 من الأسعار" })).toBeEnabled();
});

/** Owner (Dec 2026): «the omega is one material — 0.4 / 0.5 / 0.6 are its thicknesses». */
test("materials: one omega holds two gauges of one brand, and another is added under it", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products");
  await page.getByRole("radio", { name: /جبس/ }).first().click();
  const omega = page.locator("section").filter({ has: page.getByRole("heading", { name: "قطاع أوميغا" }) });
  const options = omega.getByTestId("brand-option");
  await expect(options.filter({ hasText: "0.4" })).toBeVisible();
  await expect(options.filter({ hasText: "0.5" })).toBeVisible();
  await omega.getByTestId("add-option").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("نفس المادة ونفس الماركة");
  await expect(dialog.getByLabel("سماكة الحديد")).toHaveValue("");
});
