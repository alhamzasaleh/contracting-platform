import { expect, test } from "@playwright/test";

/** «مدفوعة الآن» (owner, Nov 2026): the purchase form records the supplier's payment with the invoice. */
test("the purchase form offers «paid now» with bank / cash and a date", async ({ page }) => {
  await page.goto("/dev/preview/purchases/new-blank");
  const toggle = page.getByRole("switch", { name: "مدفوعة الآن للمورد" });
  await expect(toggle).toBeVisible();
  await expect(page.getByLabel("تاريخ السداد")).toHaveCount(0);
  await toggle.click();
  await expect(page.getByText("نقداً", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/إذا دفعت للمورد وقت الشراء/)).toBeVisible();
});

test("above the approval limit the purchase page says the payment is recorded once approved", async ({ page }) => {
  await page.goto("/dev/preview/purchases/detail-pay-pending");
  await expect(page.getByRole("status").filter({ hasText: "أول ما تنقبل الفاتورة" })).toBeVisible();
});

test("the approvals card says approving also records the supplier's payment", async ({ page }) => {
  await page.goto("/dev/preview");
  await expect(page.getByText(/الموافقة تسجّل دفعها للمورد نقداً/).first()).toBeVisible();
});

test("paid now without an invoice date asks for it", async ({ page }) => {
  await page.goto("/dev/preview/purchases/new-blank");
  await page.getByRole("switch", { name: "مدفوعة الآن للمورد" }).click();
  await expect(page.getByText(/اكتب تاريخ الفاتورة فوق/)).toBeVisible();
});
