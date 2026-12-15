import { expect, test } from "@playwright/test";

/* Piece 2b (Saleh, Dec 2026): each voucher carries his VAT; his tax invoice number is optional. */
test("a registered subcontractor's payment asks for his tax invoice number; one who isn't, doesn't", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await expect(page.getByTestId("pay-vat")).toContainText("F-4471");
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
  await expect(page.getByText("F-4471")).toBeVisible();
});

test("a payment with VAT and no invoice is flagged and takes his invoice number later (Sara / Munira)", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-005");
  const line = page.getByTestId("pay-no-invoice");
  await expect(line).toContainText("بدون فاتورة ضريبية");
  await line.getByTestId("add-invoice").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeDisabled();
  await dialog.getByTestId("add-invoice-input").fill("F-4480");
  await expect(dialog.getByRole("button", { name: "حفظ" })).toBeEnabled();
});

test("the payment dialog says the VAT in it as the amount is typed, his invoice number right under it", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-003");
  await page.getByRole("button", { name: "تسجيل دفعة" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("pay-amount").fill("1150");
  await expect(dialog.getByText(/منها ضريبة تقريباً/)).toContainText(/150\.00/);
  await expect(dialog.getByText("رقم الحوالة أو الشيك")).toBeVisible();
});

test("a cancelled voucher prints no VAT lines", async ({ page }) => {
  await page.goto("/dev/preview/print/sub-payments/SP-2026-006");
  await expect(page.getByTestId("voucher-cancelled-stamp")).toBeVisible();
  await expect(page.getByTestId("voucher-vat")).toHaveCount(0);
});
