import { expect, test } from "@playwright/test";

/* Piece 2a (Saleh, Dec 2026): a priced-with-VAT subcontractor's price is inclusive or before VAT; VAT only after his registration day. */
test("his agreement asks whether its price includes VAT, and shows the split", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-002");
  await expect(page.getByTestId("agreement-vat-review")).toContainText("هل السعر شامل الضريبة؟");
  await page.getByTestId("agreement-vat-review-open").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("agreement-vat")).toBeVisible();
  // before VAT: 9,000 + 15 % = 10,350
  await expect(dialog.getByTestId("agreement-vat-split")).toContainText(/9,000\.00/);
  await expect(dialog.getByTestId("agreement-vat-split")).toContainText(/1,350\.00/);
  await dialog.getByRole("radio", { name: "شامل الضريبة" }).click();
  // inclusive: 9,000 = 7,826.09 + 1,173.91
  await expect(dialog.getByTestId("agreement-vat-split")).toContainText(/7,826\.09/);
  await expect(dialog.getByTestId("agreement-vat-split")).toContainText(/1,173\.91/);
});

test("a subcontractor without a VAT number is asked nothing about VAT", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  await page.getByTestId("agreement-edit").first().click();
  await expect(page.getByRole("dialog").getByTestId("agreement-vat")).toHaveCount(0);
});

test("his registration date is asked once a VAT number is typed", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-001");
  await page.getByTestId("sub-edit").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("sub-vat-since")).toHaveCount(0);
  await dialog.getByLabel("الرقم الضريبي").fill("300456789100003");
  await expect(dialog.getByTestId("sub-vat-since")).toBeVisible();
});
