import { expect, test } from "@playwright/test";

/** Linked pages, batch 2 (owner, Nov 2026): schedule ↔ project, survey ↔ quotes, supplier ↔ purchases. */
test("schedule: booking a project's team offers to open the project", async ({ page }) => {
  await page.goto("/dev/preview/schedule");
  await page.getByTitle(/C-2026-003/).first().click();
  const open = page.getByRole("dialog").getByTestId("schedule-open-project");
  await expect(open).toBeVisible();
  await expect(open).toHaveAttribute("href", "/dev/preview/contracts/C-2026-003");
});

test("survey: the quotes priced from it, under their service", async ({ page }) => {
  await page.goto("/dev/preview/clients/survey");
  const list = page.getByTestId("survey-quotes-gypsum");
  await expect(list.getByRole("link", { name: /Q-2026-007/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /عرض سعر جديد لـ/ })).toBeVisible();
});

test("supplier ↔ purchases: his purchases, what's owed, and back", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers/SU-2026-001");
  await expect(page.getByTestId("supplier-purchases")).toBeVisible();
  await page.getByRole("link", { name: /مشترياته/ }).click();
  await expect(page).toHaveURL(/supplier=SU-2026-001/);
  await expect(page.getByTestId("purchase-supplier-filter")).toBeVisible();
  await expect(page.locator("ul > li")).toHaveCount(2);
  await page.goto("/dev/preview/purchases/detail");
  await expect(page.getByTestId("purchase-supplier-link")).toHaveAttribute("href", "/dev/preview/catalogue/suppliers/SU-2026-001");
});
