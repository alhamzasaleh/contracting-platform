import { expect, test } from "@playwright/test";

/** Registering for VAT (owner, Dec 2026): an offer priced without VAT before can't be accepted — a new version first. */
test("the client sees «the offer is being updated» and no answer on an offer priced before the registration", async ({ page }) => {
  await page.goto("/dev/preview/portal/quote");
  await expect(page.locator("#answer")).toHaveCount(1);
  await page.goto("/dev/preview/portal/quote-before-vat");
  await expect(page.getByTestId("portal-before-vat")).toContainText("العرض قيد التحديث");
  await expect(page.locator("#answer")).toHaveCount(0);
  await expect(page.getByTestId("portal-shared")).toHaveCount(0);
});

test("staff: the quote says to price a new version; no «إنشاء عقد», editing stays", async ({ page }) => {
  await page.goto("/dev/preview/quotations/before-vat");
  await expect(page.getByTestId("quote-before-vat")).toContainText("انسعّر قبل تسجيل الشركة في الضريبة");
  await expect(page.getByRole("link", { name: /إنشاء عقد/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /نسخة جديدة|تعديل/ }).first()).toBeVisible();
});
