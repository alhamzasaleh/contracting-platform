import { expect, test } from "@playwright/test";

/**
 * Piece 5أ (Abdulaziz's sheet, Dec 2026): on his own page the subcontractor says a voucher reached him
 * («استلمتها», after one confirmation) or not yet («ما وصلتني بعد», optional note); staff see his answer.
 */
test("he confirms the newest voucher; a reported one can still be confirmed; the clay button is on the newest", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/receipts");
  await expect(page.getByTestId("sub-receipt-received")).toHaveCount(1);
  await expect(page.getByTestId("sub-receipt-reported")).toContainText("المبلغ ناقص 200");
  const yes = page.getByTestId("sub-receipt-yes");
  await expect(yes).toHaveCount(2);
  // an older voucher: a quiet link, not two buttons
  await expect(page.getByTestId("sub-receipt-link")).toHaveCount(1);
  // touch-friendly: 44 px at least
  const box = await yes.first().boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(43.5);

  // the newest (SP-2026-011) first in the list, with «ما وصلتني بعد» beside it
  await page.getByTestId("sub-receipt-no").click();
  const report = page.getByRole("dialog");
  await expect(report).toContainText("SP-2026-011");
  await report.getByTestId("sub-receipt-note").fill("ab");
  await report.getByRole("button", { name: "إرسال البلاغ" }).click();
  await expect(report.getByRole("alert")).toContainText("من 3 إلى 300");
  await report.getByRole("button", { name: "رجوع" }).click();

  await yes.first().click();
  const confirm = page.getByRole("dialog");
  // the amount on its own line, then that it is final; the focus on «رجوع» so one Enter never confirms (Sara, round 2)
  await expect(confirm.getByTestId("sub-receipt-amount")).toContainText("1,000.00");
  await expect(confirm).toContainText("نهائي");
  await expect(confirm.getByRole("button", { name: "رجوع" })).toBeFocused();
  await confirm.getByRole("button", { name: "استلمتها" }).click();
  await expect(page.getByTestId("sub-receipt-received")).toHaveCount(2);
  await expect(page.getByTestId("sub-receipt-no")).toHaveCount(0);
});

test("staff see his answers on his card: confirmed with the device, reported with his note", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  await expect(page.getByTestId("pay-receipt-received").first()).toContainText("iPhone");
  await expect(page.getByTestId("void-was-received")).toBeVisible();
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await expect(page.getByTestId("pay-receipt-awaiting")).toBeVisible();
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-005");
  await expect(page.getByTestId("pay-receipt-reported")).toContainText("المبلغ ناقص 500");
  // his report heads his page and the list (Sara, round 2)
  await expect(page.getByTestId("sub-head-reported")).toContainText("SP-2026-004");
  await page.goto("/dev/preview/projects/subcontractors");
  await expect(page.getByTestId("sub-flag-reported")).toContainText("SP-2026-004");
});

test("an older voucher's window: both answers in one column (Sara, round 2)", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/receipts");
  await page.getByTestId("sub-receipt-link").click();
  const d = page.getByRole("dialog");
  await expect(d.getByTestId("sub-receipt-no")).toBeVisible();
  await d.getByTestId("sub-receipt-no").click();
  await expect(page.getByRole("dialog")).toContainText("يوصل بلاغك للشركة");
});

test("cancelling a voucher he confirmed warns (never blocks)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  const card = page.getByTestId("sub-agreement").first();
  await card.getByTestId("voucher-more").first().click();
  await page.getByRole("menuitem", { name: "إلغاء السند" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("cancel-voucher-received")).toContainText("المقاول أكّد استلام هذا السند");
  await dialog.getByLabel("سبب الإلغاء").fill("سند مكرر");
  await expect(dialog.getByRole("button", { name: "إلغاء السند" })).toBeEnabled();
});
