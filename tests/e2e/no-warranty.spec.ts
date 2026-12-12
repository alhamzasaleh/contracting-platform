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

test("staff pages of a contract without a warranty: no warranty clause, no maintenance", async ({ page }) => {
  await page.goto("/dev/preview/contracts/detail-no-warranty");
  await expect(page.locator("main")).toContainText("C-2026");
  await expect(page.getByText("فترة الضمان")).toHaveCount(0);
  await page.goto("/dev/preview/projects/detail-no-warranty");
  // owner, Dec 2026: without a warranty the warranty is never mentioned
  await expect(page.locator("main")).toContainText("C-2026");
  await expect(page.locator("main")).not.toContainText("بدون ضمان");
  await expect(page.locator('main a[href*="maintenance?contract"]')).toHaveCount(0);
});

test("the project file of a handed-over project without a warranty: no warranty tab, no maintenance, no warranty line", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-handed?warranty=0");
  await expect(page.getByTestId("file-handed-date")).toBeVisible();
  await expect(page.getByTestId("file-header")).not.toContainText("الضمان");
  await expect(page.getByTestId("tab-warranty")).toHaveCount(0);
  await page.getByTestId("file-more").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.locator('a[href*="maintenance?contract"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  // with a warranty the same project has its tab
  await page.goto("/dev/preview/projects/file-handed");
  await expect(page.getByTestId("tab-warranty")).toBeVisible();
});
