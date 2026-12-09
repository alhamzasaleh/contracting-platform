import { expect, test } from "@playwright/test";

/**
 * Ceiling levels, cornice, frames, curtain pockets (owner, Dec 2026): entered per room on the survey,
 * priced into the ceiling price, said on the quote.
 */
test("the survey room keeps its coffers, cornice and curtain pocket", async ({ page }) => {
  await page.goto("/dev/preview/clients/survey");
  const majlis = page.getByRole("listitem").filter({ hasText: "المجلس" }).first();
  await expect(majlis).toContainText("تجويف واحد");
  await expect(majlis).toContainText("كرنيش");
  await expect(majlis).toContainText(/بيت ستارة 6(\.0)? م/);
  await majlis.getByRole("button", { name: "تعديل المنطقة" }).click();
  const levels = page.getByRole("dialog").getByTestId("ceiling-levels");
  await expect(levels.getByTestId("coffer")).toHaveCount(1);
  await expect(levels.getByLabel("الطول (م)")).toHaveValue("5.43");
  await expect(levels.getByTestId("levels-total")).toContainText("16.68");
  await levels.getByRole("button", { name: "إضافة تجويف (مستوى ثاني)" }).click();
  await expect(levels.getByTestId("coffer")).toHaveCount(2);
  await expect(levels.getByTestId("coffer").last().getByLabel("النزلة (سم)")).toHaveValue("20");
  // a row left half-typed is said (never dropped silently)
  await expect(levels.getByTestId("coffer-incomplete")).toBeVisible();
  // a coffer bigger than the room is said at once
  await levels.getByTestId("coffer").last().getByLabel("الطول (م)").fill("12");
  await levels.getByTestId("coffer").last().getByLabel("العرض (م)").fill("2");
  await expect(levels.getByTestId("coffer-too-big")).toBeVisible();
});

test("gypsum pricing carries the drop, the cornice and the curtain pocket", async ({ page }) => {
  await page.goto("/dev/preview/quotations/editor-gypsum");
  // the majlis coffer 16.68 m + its walls 28 m of cornice → 45 pieces of 1 m
  await expect(page.getByRole("button", { name: /^كرنيش .*45/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^مصنعية نزلات المستويات .*16\.68/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^مصنعية تركيب كرنيش .*44\.68/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^مصنعية بيت ستارة/ })).toBeVisible();
  await expect(page.getByTestId("no-rate")).toHaveCount(0);
  // the old «two boards» choice isn't offered
  await expect(page.getByText("طبقات الألواح")).toHaveCount(0);
});
