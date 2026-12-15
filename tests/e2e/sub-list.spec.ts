import { expect, test } from "@playwright/test";

/* Piece 3 (owner, Dec 2026: «subcontractors under projects»; Abdulaziz's sheet). */
test("the short list: money due first, then late, each opens his page", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors");
  await expect(page.getByRole("tab", { name: "مقاولو الباطن" }).or(page.getByRole("link", { name: "مقاولو الباطن" })).first()).toBeVisible();
  // the header sums what we owe: 4,500 + 2,400 + 1,200 (stopped, still owed) + 1,200 (a stage payment due);
  // the cancelled SP-2026-003 counts nowhere and the advance to «ورشة الدقة» lowers no one
  await expect(page.getByTestId("sub-list-totals")).toContainText(/9,300\.00/);
  const rows = page.getByTestId("sub-row");
  // the settled stopped one is only under «موقوفون»
  await expect(rows).toHaveCount(7);
  await expect(rows.nth(0)).toContainText("شركة الأمان للأنظمة");
  await expect(rows.nth(0).getByTestId("sub-flag")).toContainText(/مستحقة منذ/);
  await expect(rows.nth(1)).toContainText("ورشة الألوان");
  await expect(rows.nth(1).getByTestId("sub-flag")).toContainText(/آخر دفعة قبل 35 يوماً/);
  await expect(rows.nth(2)).toContainText("مؤسسة الإتقان للجبس");
  await expect(rows.nth(2)).toContainText(/2,400\.00/);
  await expect(page.getByText(/دفعات مقدمة/).first()).toBeVisible();
  await expect(page.getByTestId("sub-nothing").first()).toContainText("ما له رصيد");
  // more than six: a search box
  await page.getByTestId("sub-search").fill("الدقة");
  await expect(rows).toHaveCount(1);
  await page.getByTestId("sub-search").fill("");
  // «يحتاج إجراء»: the one due, the late ones (one of them also to review)
  await page.getByTestId("sub-view-review").click();
  await expect(rows).toHaveCount(3);
  await page.getByTestId("sub-view-all").click();
  await rows.nth(2).click();
  await expect(page).toHaveURL(/\/dev\/preview\/projects\/subcontractors\/SC-2026-001$/);
  await expect(page.getByRole("heading", { name: "مؤسسة الإتقان للجبس" })).toBeVisible();
  await expect(page.getByTestId("sub-agreement")).toHaveCount(1);
  // his page opens with what he is owed and ONE clay button: pay him
  await expect(page.getByTestId("sub-head")).toContainText(/2,400\.00/);
  await expect(page.getByTestId("sub-next")).toHaveText(/تسجيل دفعة/);
  await page.getByTestId("sub-back").click();
  await expect(page).toHaveURL(/\/dev\/preview\/projects\/subcontractors$/);
});

test("old links go to the new pages; purchases no longer has the tab", async ({ page }) => {
  await page.goto("/dev/preview/purchases/subcontractors?s=SC-2026-003");
  await expect(page).toHaveURL(/\/dev\/preview\/projects\/subcontractors\/SC-2026-003$/);
  await page.goto("/dev/preview/purchases");
  await expect(page.getByRole("link", { name: "مقاولو الباطن" })).toHaveCount(0);
});

test("a subcontractor to review: the clay button opens his agreement, its document is linked", async ({ page }) => {
  await page.goto("/dev/preview/projects/subcontractors/SC-2026-002");
  await expect(page.getByTestId("sub-next")).toHaveText(/راجع الاتفاقية/);
  await expect(page.getByTestId("agreement-review")).toContainText("AD-2026-001");
  await page.getByTestId("sub-next").click();
  await expect(page.getByRole("dialog")).toBeVisible();
});
