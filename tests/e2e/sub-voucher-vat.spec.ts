import { expect, test } from "@playwright/test";

/* Piece 2b (Saleh, Dec 2026): each voucher carries his VAT; his tax invoice number is optional. */
test("a registered subcontractor's payment asks for his tax invoice number; one who isn't, doesn't", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await expect(page.getByTestId("pay-vat")).toContainText("INV-2026-118");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  await expect(page.getByRole("dialog").getByTestId("pay-invoice")).toBeVisible();
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByTestId("pay-invoice")).toHaveCount(0);
});

test("the printed voucher splits the amount and names his invoice", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-payments/SP-2026-002");
  const vat = page.getByTestId("voucher-vat");
  await expect(vat).toContainText(/2,413\.04/);
  await expect(vat).toContainText(/361\.96/);
  await expect(page.getByText("INV-2026-118")).toBeVisible();
});
