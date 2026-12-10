import { expect, test } from "@playwright/test";

/** A contract without a warranty (owner, Dec 2026): the client's page never mentions a warranty or maintenance. */
test("the client page of a project without a warranty never mentions it", async ({ page }) => {
  await page.goto("/dev/preview/portal/work");
  await expect(page.locator("main")).toContainText("الضمان");
  await page.goto("/dev/preview/portal/work-no-warranty");
  await expect(page.locator("main")).toContainText("C-2026");
  await expect(page.locator("body")).not.toContainText("الضمان");
  await expect(page.locator("body")).not.toContainText("الصيانة");
});
