import { expect, test } from "@playwright/test";

/** Owner, Dec 2026: the bank's transfer proof is attached when paying a subcontractor. */
test("a subcontractor payment by transfer takes the bank's proof; cash doesn't", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  // a payment recorded with its proof opens it
  await expect(page.getByTestId("sub-proof").first()).toHaveAttribute("href", "/api/sub-payments/p1");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  const dialog = page.getByRole("dialog");
  const proof = dialog.getByTestId("payment-proof");
  await expect(proof).toBeVisible();
  await proof.locator('input[type="file"]').setInputFiles({ name: "bank.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") });
  await expect(proof).toContainText("bank.pdf");
  await dialog.getByRole("radio", { name: "نقداً" }).click();
  await expect(dialog.getByTestId("payment-proof")).toHaveCount(0);
});
