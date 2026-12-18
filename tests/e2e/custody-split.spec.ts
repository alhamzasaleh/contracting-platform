import { expect, test } from "@playwright/test";

/* Cash sheet piece 2 (Abdulaziz): staff custody apart from the box — criteria 2, 9, 10 and 11. */
const money = (s: string) => new RegExp(s.replace(/[.,]/g, (c) => `\\u2060?\\${c}\\u2060?`).replace(/ /g, "\\s*"));

test("home: a third line «عهد الموظفين» with what is in hand; the one who fronted money is named (criteria 9, 10)", async ({ page }) => {
  await page.goto("/dev/preview");
  await expect(page.getByText("(البنك + الصندوق + العهد)")).toBeVisible();
  const tile = page.getByTestId("cash-custody");
  await expect(tile).toContainText("عهد الموظفين الحين");
  await expect(tile).toContainText(money("675.00"));
  const owed = tile.getByTestId("custody-owed");
  await expect(owed).toHaveCount(1);
  await expect(owed).toContainText("علينا لـسعد الحربي");
  await expect(owed).toContainText(money("200.00"));
  await expect(owed).toContainText("صرفها من جيبه");
  await tile.getByTestId("custody-toggle").click();
  await expect(tile).toContainText("أحمد سالم");
  await expect(tile).toContainText(/له\s/);
  await expect(tile.getByRole("link", { name: "صفحة العهد" })).toHaveAttribute("href", "/dev/preview/purchases/petty-cash");
  // the forecast opens at bank + box + custody in hand (25,500 + 1,850 + 675)
  await expect(page.getByText(money("28,025.00")).first()).toBeVisible();
});

test("the box written before the split shows its own figure, the custody taken out of it said under it (criterion 11)", async ({ page }) => {
  await page.goto("/dev/preview/reports/cash/split");
  const box = page.getByTestId("cash-box");
  await expect(box).toContainText(money("3,000.00"));
  await expect(box).toContainText(money("4,200.00"));
  await expect(box.getByTestId("box-split")).toContainText(money("1,200.00"));
  await expect(page.getByTestId("cash-custody")).toContainText(money("1,600.00"));
});

test("a top-up asks where the cash comes from: the box by default, what is left in it said (criterion 2)", async ({ page }) => {
  await page.goto("/dev/preview/purchases/petty-cash");
  await page.getByRole("button", { name: "تعبئة" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("من وين الكاش", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "من الصندوق" })).toBeChecked();
  await dialog.getByLabel("المبلغ").fill("2000");
  await expect(dialog.getByTestId("petty-box-after")).toContainText(money("1,850.00"));
  await expect(dialog.getByTestId("petty-box-negative")).toBeVisible();
  await dialog.getByRole("radio", { name: "من البنك" }).click();
  await expect(dialog.getByTestId("petty-box-after")).toHaveCount(0);
  await page.keyboard.press("Escape");
  // the earlier top-up says where it came from
  await expect(page.getByText(/تعبئة · من البنك/).first()).toBeVisible();
});

test("Sara: the one we owe is reimbursed from his own card, the amount ready; a return above what he holds is warned", async ({ page }) => {
  await page.goto("/dev/preview");
  const tile = page.getByTestId("cash-custody");
  await tile.getByTestId("custody-toggle").click();
  await expect(tile.getByRole("link", { name: "سعد الحربي" })).toHaveAttribute("href", "/dev/preview/purchases/petty-cash#acc-a2");
  await page.goto("/dev/preview/purchases/petty-cash#acc-a2");
  const card = page.locator("#acc-a2");
  await expect(card).toContainText("له");
  await expect(card.getByTestId("petty-negative")).toContainText("صرف من جيبه، يحتاج تعويض");
  await card.getByTestId("petty-refund").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("المبلغ")).toHaveValue("200");
  await page.keyboard.press("Escape");
  // a return of 2,500 from Ahmed, who holds 675
  await page.locator("#acc-a1").getByRole("button", { name: "استرجاع نقد" }).click();
  await expect(dialog).toContainText(/عند أحمد سالم/);
  await dialog.getByLabel("المبلغ").fill("2500");
  await expect(dialog.getByTestId("petty-return-over")).toBeVisible();
  await dialog.getByLabel("المبلغ").fill("300");
  await expect(dialog.getByTestId("petty-return-over")).toHaveCount(0);
});
