import { expect, test } from "@playwright/test";

/* Piece 3 (owner, Dec 2026: «subcontractors under projects»; Abdulaziz's sheet). */
test("the short list: what we owe first, the one to review on top, each opens his page", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors");
  await expect(page.getByRole("tab", { name: "مقاولو الباطن" }).or(page.getByRole("link", { name: "مقاولو الباطن" })).first()).toBeVisible();
  // the header sums what we owe: 4,500 + 2,400 + 0 — the cancelled SP-2026-003 counts nowhere
  await expect(page.getByTestId("sub-list-totals")).toContainText(/6,900\.00/);
  await expect(page.getByTestId("sub-list-totals")).toContainText(/11,475\.00/);
  const rows = page.getByTestId("sub-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("ورشة الألوان");
  await expect(rows.nth(0).getByTestId("sub-flag")).toContainText("AD-2026-001");
  await expect(rows.nth(1)).toContainText("مؤسسة الإتقان للجبس");
  await expect(rows.nth(1)).toContainText(/2,400\.00/);
  // «يحتاج إجراء» keeps the one to review only
  await page.getByTestId("sub-view-review").click();
  await expect(rows).toHaveCount(1);
  await page.getByTestId("sub-view-all").click();
  await rows.nth(1).click();
  await expect(page).toHaveURL(/\/dev\/preview\/projects\/subcontractors\/SC-2026-001$/);
  await expect(page.getByRole("heading", { name: "مؤسسة الإتقان للجبس" })).toBeVisible();
  await expect(page.getByTestId("sub-agreement")).toHaveCount(1);
  await page.getByTestId("sub-back").click();
  await expect(page).toHaveURL(/\/dev\/preview\/projects\/subcontractors$/);
});

test("old links go to the new pages; purchases no longer has the tab", async ({ page }) => {
  await page.goto("/dev/preview/purchases/subcontractors?s=SC-2026-003");
  await expect(page).toHaveURL(/\/dev\/preview\/projects\/subcontractors\/SC-2026-003$/);
  await page.goto("/dev/preview/purchases");
  await expect(page.getByRole("link", { name: "مقاولو الباطن" })).toHaveCount(0);
});
