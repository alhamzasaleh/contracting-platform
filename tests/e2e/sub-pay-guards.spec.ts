import { expect, test } from "@playwright/test";

/*
 * Paying a subcontractor safely (reviews of Dec 2026, Abdulaziz's sheet piece 1): the words for his
 * money are the same everywhere, work done is deleted only after saying what it does to his account,
 * a day after today is said in the dialog, and a voucher of the same amount on the same day is named.
 */
test("his card: work done, paid, still owed to him; deleting work asks first with the figures after it", async ({ page }) => {
  await page.goto("/dev/preview/purchases/subcontractors");
  const card = page.getByTestId("sub-agreement").first();
  await expect(card.getByText("قيمة المنجز")).toBeVisible();
  await expect(card.getByText("الباقي له الحين")).toBeVisible();
  // SC-2026-001: 160 m² (2,400) on 22 Nov
  await card.getByTestId("delete-work").first().click();
  const confirm = page.getByTestId("delete-work-confirm");
  await expect(confirm).toContainText("2,400.00");
  await expect(confirm).toContainText(/بعد الحذف: قيمة المنجز \u200f?1,800\.00/);
  // cancelling changes nothing
  await page.getByRole("button", { name: "إلغاء" }).click();
  await expect(confirm).toHaveCount(0);
});

test("the payment dialog names a voucher of the same amount on the same day, and refuses a day after today", async ({ page }) => {
  await page.goto("/dev/preview/purchases/subcontractors");
  const card = page.getByTestId("sub-agreement").first();
  await card.getByRole("button", { name: "تسجيل دفعة" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("الباقي له الحين");
  // SP-2026-001: 1,800 on 22 Nov
  await dialog.getByLabel("التاريخ").fill("2026-11-22");
  await dialog.getByLabel("المبلغ").fill("1800");
  await expect(dialog.getByTestId("pay-twin")).toContainText("SP-2026-001");
  // the bank balance entered on the home page is of 25 Nov: this payment isn't counted in it
  await expect(dialog.getByTestId("pay-before-balance")).toContainText("رصيد البنك");
  await dialog.getByRole("radio", { name: "نقداً" }).click();
  await expect(dialog.getByTestId("pay-before-balance")).toHaveCount(0);
  await dialog.getByLabel("التاريخ").fill("2099-01-01");
  await expect(dialog.getByText("التاريخ ما يكون بعد اليوم")).toBeVisible();
});

test("his page speaks to him", async ({ page }) => {
  await page.goto("/dev/preview/sub-page");
  await expect(page.getByText("قيمة منجزك").first()).toBeVisible();
  await expect(page.getByText("الباقي لك الحين").first()).toBeVisible();
  await expect(page.getByText(/المستحق (له|لك)/)).toHaveCount(0);
});
