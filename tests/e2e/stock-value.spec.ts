import { expect, test } from "@playwright/test";
import { MONEY_TEXT } from "../unit/helpers/money-text";

/** Stock value is the company's (Saleh, Dec 2026): the field supervisor sees quantities only. */
test("the owner sees the stock value; the field supervisor sees quantities only", async ({ page }) => {
  await page.goto("/dev/preview/purchases/inventory");
  await expect(page.getByTestId("stock-value")).toBeVisible();
  await page.goto("/dev/preview/purchases/inventory/field");
  await expect(page.getByTestId("stock-value")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(MONEY_TEXT);
});
