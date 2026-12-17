import { expect, test } from "@playwright/test";

/**
 * Piece 5ج-2 (Abdulaziz's sheet, Dec 2026): his credit note. Sample: «مؤسسة الجبس الحديث» (SC-2026-014),
 * example A — 380 m² × 15 before VAT after his voucher of 6,900.00 (F-1207, VAT 900.00); closed, he gave back
 * 345.00: his note for 300.00 + 45.00 is expected. A note with a wrong number was removed.
 */
test("staff: the expected note on his card, the record dialog checks the VAT, the removed one stays", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-014");
  // the head says it, not only the box further down (Sara, 5ج-2 round 2)
  await expect(page.getByTestId("sub-head-credit")).toContainText("ينتظر إشعاره الدائن");
  const due = page.getByTestId("credit-due");
  await expect(due).toContainText("ينتظر إشعاره الدائن");
  // the invoice number never breaks at its hyphen (Sara, 5ج-2): joined with word joiners
  await expect(due).toContainText(/F\u2060?-\u2060?1207/);
  await expect(due).toContainText("45.00");
  // the page's one clay step: recording his note, before asking him for it
  await expect(due.getByTestId("credit-record")).toHaveClass(/bg-primary/);
  await expect(page.locator('[data-testid="sub-head"] button.bg-primary, [data-testid="sub-next"]')).toHaveCount(0);
  const removed = page.getByTestId("credit-line").filter({ hasText: "CN-0041" });
  await expect(removed.getByTestId("credit-removed")).toBeVisible();
  await expect(removed).toContainText("رقم الإشعار غلط");

  await due.getByTestId("credit-record").click();
  const dialog = page.getByRole("dialog");
  // his note's file, never a bank proof (Sara, 5ج-2); one invoice said, not a list
  await expect(dialog).toContainText("إرفاق ملف الإشعار");
  await expect(dialog).not.toContainText("إثبات الحوالة");
  await expect(dialog.getByTestId("credit-invoice-one")).toBeVisible();
  await expect(dialog.getByTestId("credit-net")).toHaveValue("300.00");
  await expect(dialog.getByTestId("credit-vat")).toHaveValue("45.00");
  await expect(dialog.getByTestId("credit-total")).toContainText("345.00");
  const save = dialog.getByRole("button", { name: "تسجيل الإشعار" });
  // no number yet
  await expect(save).toBeDisabled();
  await dialog.getByTestId("credit-number").fill("CN-0042");
  await expect(save).toBeEnabled();
  // more than expected (criterion 22)
  await dialog.getByTestId("credit-vat").fill("46");
  await expect(dialog).toContainText("أكثر من الضريبة المتوقعة");
  await expect(save).toBeDisabled();
  // the rate doesn't match the amount
  await dialog.getByTestId("credit-vat").fill("40");
  await expect(dialog).toContainText("ما تطابق 15%");
  await expect(save).toBeDisabled();
  await dialog.getByTestId("credit-vat").fill("45");
  // before his invoice's date (criterion 23)
  await dialog.getByTestId("credit-date").fill("2026-11-30");
  await expect(dialog).toContainText("قبل تاريخ فاتورته");
  await expect(save).toBeDisabled();
});

test("a voucher his live note lowers: neither its invoice nor the voucher can change (Munira, 5ج-2 round 2)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-014?noted=1");
  // his voucher sits among the older movements (latest 3 shown)
  const more = page.getByTestId("sub-moves-more");
  if (await more.count()) await more.locator("summary").first().click();
  await page.locator('[data-testid="voucher-more"]:visible').first().click();
  const menu = page.getByRole("menu");
  await expect(menu.getByTestId("edit-invoice")).toHaveAttribute("data-disabled", "");
  await expect(menu.getByTestId("cancel-voucher")).toHaveAttribute("data-disabled", "");
  await expect(menu.getByTestId("voucher-note-on")).toContainText("احذف تسجيل الإشعار أولاً");
});

test("the WhatsApp texts: his note made out to us; a receipt never points to a page he can't open (Sara, 5ج-2 round 2)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-014");
  const ask = decodeURIComponent((await page.getByTestId("credit-due").locator("a[href*='wa.me']").getAttribute("href")) ?? "");
  expect(ask).toContain("بيانات المشتري في الإشعار: مؤسسة لاست كوت");
  expect(ask).toContain("311111111111113");
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-014");
  const more = page.getByTestId("sub-moves-more");
  if (await more.count()) await more.locator("summary").first().click();
  const back = decodeURIComponent((await page.getByTestId("receipt-line").first().locator("a[href*='wa.me']").getAttribute("href")) ?? "");
  expect(back).toContain("استلمنا منك");
  expect(back).not.toContain("صفحتك");
});

test("the list says it needs action", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors");
  const row = page.getByRole("listitem").filter({ hasText: "مؤسسة الجبس الحديث" });
  await expect(row.getByTestId("sub-flag-credit")).toContainText("ينتظر إشعاره الدائن");
});

test("his page: the note we wait for with what to write, then the one recorded; his statement", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/credit");
  const wait = page.getByTestId("sub-credit-expected");
  await expect(wait).toContainText("ننتظر منك إشعاراً دائناً على فاتورتك");
  await expect(wait).toContainText("F-1207");
  await expect(wait).toContainText("300.00");
  await expect(wait).toContainText("345.00");
  await page.goto("/dev/preview/sub-page/credit?recorded=1");
  await expect(page.getByTestId("sub-credit-expected")).toHaveCount(0);
  await expect(page.getByTestId("sub-credit-recorded")).toContainText("CN-0042");
  await page.goto("/dev/preview/print/subcontractors/SC-2026-014/statement?credit=1");
  const doc = page.getByTestId("sub-statement");
  await expect(doc.getByTestId("statement-credit")).toContainText("F-1207");
  await expect(doc).toContainText("CN-0042");
});

test("purchase VAT: his notes said under the quarter; closing warns of notes expected", async ({ page }) => {
  await page.goto("/dev/preview/reports/vat");
  const tab = page.getByTestId("input-vat");
  const part = tab.getByTestId("vat-period").filter({ hasText: "الربع 4، 2026" }).getByTestId("vat-credits-part");
  await expect(part).toContainText("45.00");
  await expect(part.getByRole("link", { name: "مؤسسة الجبس الحديث" })).toHaveAttribute("href", /SC-2026-014/);
  // the notes still expected are said on the tab itself, the subcontractor linked (Sara, 5ج-2)
  const due = tab.getByTestId("vat-credits-due");
  await expect(due).toContainText("30.00");
  await expect(due.getByRole("link", { name: "ورشة الدقة للدهانات" })).toHaveAttribute("href", /SC-2026-005/);
  await tab.getByTestId("vat-close").click();
  const warn = page.getByRole("dialog").getByTestId("vat-close-credits");
  await expect(warn.getByRole("link", { name: "ورشة الدقة للدهانات" })).toBeVisible();
  await expect(warn).toContainText("30.00");
});

test("Qoyod settings: his receipt and credit note held, said without a send button (piece 5ج-3)", async ({ page }) => {
  await page.goto("/dev/preview/settings/qoyod");
  const held = page.getByTestId("qoyod-held");
  await expect(held).toContainText("بانتظار تأكيد ربطها");
  await expect(held).toContainText("إشعار دائن من مقاول");
  await expect(held).toContainText("سند قبض من مقاول");
  await expect(held).toContainText("حركتان على جاري المالك");
  await expect(held.getByRole("button")).toHaveCount(0);
});
