import { expect, test } from "@playwright/test";

/* Batch 10 (owner + Sara, Dec 2026): payments on stages, stages confirmed in order. */
test("contract editor: each stage payment named by its stage; signing once; the final stage warned", async ({ page }) => {
  await page.goto("/dev/preview/contracts/C-2026-004/edit");
  const names = page.getByTestId("pay-stage-name");
  await expect(names.first()).toContainText("المعجون");
  await expect(names.first()).toContainText("الدفعة 2");
  await expect(page.getByTestId("last-stage-no-payment")).toHaveCount(0);
  // the second row can't be put on signing too
  const when = page.getByTestId("pay-when").nth(1);
  await expect(when.locator('option[value="signing"]')).toBeDisabled();
  // moved off the last stage → warned (never blocked)
  await page.getByTestId("pay-when").nth(2).selectOption("stage:الوجه النهائي");
  await expect(page.getByTestId("last-stage-no-payment")).toBeVisible();
});

test("client page: the later stage waits for the earlier one", async ({ page }) => {
  await page.goto("/dev/preview/portal/work-order");
  await expect(page.getByTestId("confirm-first")).toContainText("تركيب الهيكل المعدني");
});

test("collections: «تُسجَّل بعد الدفعة 2» finds payment 2 on the screen", async ({ page }) => {
  await page.goto("/dev/preview/reports");
  const waits = page.getByTestId("pay-waits").first();
  await expect(waits).toContainText("الدفعة 2");
  await expect(page.getByText(/الدفعة 2 · /).first()).toBeVisible();
});
