import { expect, test } from "@playwright/test";

/**
 * Reading a purchase invoice suggests our stock item / catalogue product per line (owner, Nov 2026):
 * shown marked for the owner to confirm, and the mark goes once he picks for himself.
 */
test("the AI's stock item and product come marked for review", async ({ page }) => {
  await page.goto("/dev/preview/purchases/read-invoice");
  await page.locator('input[type="file"][accept*="pdf"]').setInputFiles({ name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") });
  const items = page.getByLabel("في المخزون");
  await expect(items.first()).toHaveValue("i2");
  await expect(page.getByText(/اقترحه الذكاء الاصطناعي من الفاتورة/)).toHaveCount(1);
  // the paint: a new stock item linked to the suggested product, flagged (medium)
  await expect(items.nth(1)).toHaveValue("new");
  await expect(page.getByLabel("المنتج في الكتالوج").first()).toHaveValue("pr2");
  await expect(page.getByText(/اقترح الذكاء الاصطناعي هذا المنتج/)).toBeVisible();
  // the transport line: nothing suggested
  await expect(items.nth(2)).toHaveValue("new");
  // the owner picks himself → the mark goes
  await items.first().selectOption("i1");
  await expect(page.getByText(/اقترحه الذكاء الاصطناعي من الفاتورة/)).toHaveCount(0);
});

/**
 * Owner, Dec 2026: the unit price before the line's discount was kept (the form's total came out
 * above the invoice's), and whether it was paid wasn't read. The total must equal the invoice's.
 */
test("a read invoice: prices after each line's discount, the invoice's total, paid now from the bank", async ({ page }) => {
  await page.goto("/dev/preview/purchases/read-invoice");
  await page.locator('input[type="file"][accept*="pdf"]').setInputFiles({ name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") });
  await expect(page.getByLabel("سعر الوحدة").nth(1)).toHaveValue("162");
  await expect(page.getByText(/أسعار الأصناف بعد الخصم/)).toBeVisible();
  await expect(page.getByText("1,044.20").first()).toBeVisible();
  await expect(page.getByRole("switch", { name: "مدفوعة الآن للمورد" })).toBeChecked();
  await expect(page.getByTestId("pay-read")).toContainText("من البنك");
});
