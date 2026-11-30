import { expect, test } from "@playwright/test";

/** «مدفوعة الآن» (owner, Nov 2026): the purchase form records the supplier's payment with the invoice. */
test("the purchase form offers «paid now» with bank / cash and a date", async ({ page }) => {
  await page.goto("/dev/preview/purchases/new-blank");
  const toggle = page.getByRole("switch", { name: "مدفوعة الآن للمورد" });
  await expect(toggle).toBeVisible();
  await expect(page.getByLabel("تاريخ السداد")).toHaveCount(0);
  await toggle.click();
  await expect(page.getByText("نقداً", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/ما تنطبق على حفظ المسودة/)).toBeVisible();
});

test("a payment not recorded with the purchase is said on its page", async ({ page }) => {
  await page.goto("/dev/preview/purchases/detail-pay-failed");
  await expect(page.getByRole("status").filter({ hasText: "الدفع ما انسجل" })).toBeVisible();
});
