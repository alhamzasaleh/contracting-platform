import { expect, test } from "@playwright/test";

/* Cash sheet piece 2 (Abdulaziz): staff custody apart from the box — criteria 2, 9 and 10. */
const money = (s: string) => new RegExp(s.replace(/[.,]/g, (c) => `\\u2060?\\${c}\\u2060?`).replace(/ /g, "\\s*"));

test("home: a third line «عهد الموظفين» with what is in hand; a holder who fronted money is owed it (criteria 9, 10)", async ({ page }) => {
  await page.goto("/dev/preview");
  const tile = page.getByTestId("cash-custody");
  await expect(tile).toContainText("عهد الموظفين الحين");
  await expect(tile).toContainText(money("1,150.00"));
  await expect(tile.getByTestId("custody-owed")).toContainText("عهدة سعد");
  await expect(tile.getByTestId("custody-owed")).toContainText(money("200.00"));
  await tile.getByRole("button", { name: /عند موظف/ }).click();
  await expect(tile).toContainText("عهدة أحمد");
  // the forecast opens at bank + box + custody in hand
  await expect(page.getByText(money("28,500.00")).first()).toBeVisible();
});

test("the cash tab shows the custody too", async ({ page }) => {
  await page.goto("/dev/preview/reports/cash/more");
  await expect(page.getByTestId("cash-custody")).toContainText(money("1,150.00"));
});

test("a top-up asks where the cash comes from: the box by default once its balance is written (criterion 2)", async ({ page }) => {
  await page.goto("/dev/preview/purchases/petty-cash");
  await page.getByRole("button", { name: "تعبئة" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "من الصندوق" })).toBeChecked();
  await dialog.getByRole("radio", { name: "من البنك" }).click();
  await expect(dialog.getByRole("radio", { name: "من البنك" })).toBeChecked();
  await page.keyboard.press("Escape");
  // the earlier top-up says where it came from
  await expect(page.getByText(/تعبئة · من البنك/).first()).toBeVisible();
});
