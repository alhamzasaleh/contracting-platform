import { expect, test } from "@playwright/test";

/** The legal name in English at the bottom of the site (owner, Nov 2026 — Meta's business verification). */
test("the site footer shows the legal name in Arabic and English with the CR", async ({ page }) => {
  await page.goto("/dev/preview/site");
  const footer = page.getByTestId("site-company");
  await expect(footer).toContainText("مؤسسة لاست كوت");
  await expect(footer).toContainText("Last Coat Establishment");
  await expect(footer).toContainText("7012345678");
});
