import { expect, test } from "@playwright/test";

/**
 * Piece 5ج-1 (Abdulaziz's sheet, Dec 2026): a receipt voucher (SR-) for money a subcontractor gives back.
 * Sample: «مؤسسة الواجهة للدهانات» (SC-2026-010) was paid 1,200 in full, then 180 was taken off him for a
 * repair; he gave back 100 in cash (SR-2026-001) — he still holds 80 of ours.
 */
test("staff: the receipt among his movements, and «سند قبض» offers what he still holds", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-010");
  const line = page.getByTestId("receipt-line").filter({ hasText: "SR-2026-001" });
  await expect(line).toContainText("سند قبض");
  // the one entered twice: struck, with its reason, and «أبلغه بالإلغاء»
  const dead = page.getByTestId("receipt-line").filter({ hasText: "SR-2026-002" });
  await expect(dead.getByTestId("receipt-cancelled")).toBeVisible();
  await expect(dead).toContainText("سُجّل مرتين");
  await expect(line).toContainText("100.00");
  await expect(line.getByRole("link", { name: "SR-2026-001" })).toHaveAttribute("href", "/dev/preview/print/sub-receipts/SR-2026-001");

  await page.getByTestId("sub-receive").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("80.00");
  await expect(dialog.getByTestId("receive-amount")).toHaveValue("80.00");
  // more than he holds: refused before sending
  await dialog.getByTestId("receive-amount").fill("90");
  await expect(dialog).toContainText("80.00");
  await expect(dialog.getByRole("button", { name: /تسجيل|حفظ/ })).toBeDisabled();
  await dialog.getByTestId("receive-amount").fill("80");
  await expect(dialog.getByRole("button", { name: /تسجيل|حفظ/ })).toBeEnabled();
});

test("his page: «استلمنا منك» with the voucher; the printed receipt in words with his account after it", async ({ page }) => {
  await page.goto("/dev/preview/sub-page/refund");
  const line = page.getByTestId("sub-receipt-live");
  await expect(line).toContainText("استلمنا منك");
  await expect(line.getByRole("link", { name: "SR-2026-001" })).toBeVisible();
  await expect(page.getByTestId("sub-receipt-cancelled")).toBeVisible();
  // «paid to you» stays his vouchers; what he gave back apart; how to give the rest back (Sara)
  await expect(page.getByTestId("sub-total-paid")).toContainText("1,200.00");
  await expect(page.getByTestId("sub-total-back")).toContainText("100.00");
  await expect(page.getByTestId("sub-owed-iban")).toContainText("SA03");
  await expect(page.getByTestId("sub-payday")).toHaveCount(0);

  await page.goto("/dev/preview/print/subcontractors/SC-2026-010/statement");
  await expect(page.getByTestId("statement-receipt")).toContainText("100.00");
  await expect(page.getByTestId("statement-project-back")).toContainText("100.00");

  await page.goto("/dev/preview/print/sub-receipts/SR-2026-001");
  await expect(page.getByTestId("receipt-words")).toContainText("مائة ريال");
  await expect(page.getByTestId("receipt-about")).toContainText("إصلاح");
  await expect(page.getByTestId("receipt-after")).toContainText("80.00");

  await page.goto("/dev/preview/print/sub-receipts/SR-2026-002");
  await expect(page.getByTestId("receipt-void-mark")).toBeVisible();
  await expect(page.getByTestId("receipt-account")).toHaveCount(0);
});
