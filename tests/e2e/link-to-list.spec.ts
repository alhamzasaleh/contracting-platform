import { expect, test } from "@playwright/test";

/**
 * Owner, Dec 2026: an Al-Jazeera primer linked to the bill of quantities' Jotun line was saved as
 * Jotun. Linking keeps what was bought; the list line it stands for is marked covered, and unlinking
 * brings it back.
 */
test("a line outside the list linked to a list line keeps its own name and covers that line", async ({ page }) => {
  await page.goto("/dev/preview/purchases/new");
  await page.getByRole("button", { name: "إضافة مادة خارج جدول الكميات" }).click();
  const desc = page.getByLabel("الصنف").last();
  await desc.fill("اساس ماكس برايمر الجزيرة");
  const link = page.getByRole("combobox", { name: "اربطه بسطر من الجدول…" });
  await expect(link).toBeVisible();
  const target = await link.locator("option").nth(1).textContent();
  await link.selectOption({ index: 1 });
  // what was bought stays as typed; the badge says which list line it stands for
  await expect(desc).toHaveValue("اساس ماكس برايمر الجزيرة");
  await expect(page.getByTestId("covers-line")).toContainText("بدل سطر الجدول");
  await expect(page.getByTestId("covered-line")).toHaveCount(1);
  expect(target).toBeTruthy();
  // unlinking brings the list line back
  await page.getByRole("button", { name: "إلغاء الربط" }).click();
  await expect(page.getByTestId("covers-line")).toHaveCount(0);
  await expect(page.getByTestId("covered-line")).toHaveCount(0);
});

test("a recorded purchase says which line stands for a bill-of-quantities line", async ({ page }) => {
  await page.goto("/dev/preview/purchases/detail");
  await expect(page.getByTestId("line-covers")).toContainText("بدل سطر من جدول الكميات");
});
