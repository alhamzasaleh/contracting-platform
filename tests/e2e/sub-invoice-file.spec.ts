import { expect, test } from "@playwright/test";

/** Saleh, 17 Dec 2026: the file of the subcontractor's tax invoice on a voucher — when paying or later. */
test("his invoice's file: attached on a voucher, opened from it, changed from its menu", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  const attach = page.getByTestId("attach-invoice-file").first();
  await expect(attach).toHaveText("إرفاق فاتورته");
  await attach.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("ملف فاتورة المقاول");
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeDisabled();
  await dialog.locator('input[type="file"]').setInputFiles({ name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") });
  await expect(dialog).toContainText("invoice.pdf");
  await dialog.getByRole("button", { name: "حفظ" }).click();
  await expect(dialog).toHaveCount(0);

  await page.goto("/dev/preview/projects/subcontractors/SC-2026-014");
  await expect(page.getByTestId("sub-invoice-file").first()).toHaveAttribute("href", "/api/sub-payments/p14/invoice");
  await page.getByTestId("voucher-more").first().click();
  await page.getByTestId("edit-invoice-file").click();
  await expect(page.getByRole("dialog").getByTestId("remove-invoice-file")).toBeVisible();
});

test("paying: the field names the subcontractor's invoice, and his invoice's file goes beside it", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("pay-amount").fill("1150");
  await expect(dialog.getByText("رقم فاتورة المقاول على هذه الدفعة")).toBeVisible();
  await expect(dialog.getByText("ملف فاتورة المقاول (صورة أو PDF)")).toHaveCount(0);
  await dialog.getByTestId("pay-invoice").fill("F-5001");
  await expect(dialog.getByText("ملف فاتورة المقاول (صورة أو PDF)")).toBeVisible();
});
