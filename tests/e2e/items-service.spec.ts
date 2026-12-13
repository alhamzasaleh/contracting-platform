import { expect, test } from "@playwright/test";

/**
 * Services priced by items (owner, Dec 2026: cameras from a subcontractor, sold with our margin;
 * the quote is the agreement — no contract).
 */
test("the items editor prices each line from its cost and the margin", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  const summary = page.getByTestId("items-summary");
  await expect(summary).toContainText("5,550.00");
  await expect(summary).toContainText("7,711.00");
  // a higher margin raises the price shown before saving
  await page.getByLabel("هامش الربح").fill("35");
  await expect(summary).not.toContainText("7,711.00");
  // the payments must total 100 %
  await page.getByTestId("items-payment").first().getByLabel("النسبة").fill("50");
  await expect(page.getByTestId("items-problems")).toBeVisible();
  await expect(page.getByTestId("items-save")).toBeDisabled();
});

test("«he adds VAT» per line puts his 15% into the cost while the company has no VAT number (owner, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  const summary = page.getByTestId("items-summary");
  await expect(summary).toContainText("5,550.00");
  // per line: his VAT on the lines his quote charged it on
  const boxes = page.getByTestId("items-sub-vat");
  for (const b of await boxes.all()) await b.check();
  await expect(summary).toContainText("6,382.50");
  await boxes.first().uncheck();
  await expect(summary).not.toContainText("6,382.50");
  for (const b of await boxes.all()) await b.uncheck();
  await expect(summary).toContainText("5,550.00");
});

test("a saved item marked «he adds VAT» brings his VAT into a new quote (munira, Dec 2026)", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items-editor");
  const summary = page.getByTestId("items-summary");
  await expect(summary).toContainText("5,550.00");
  await page.getByTestId("items-add-saved").selectOption("i6");
  // 300 + his 15 %
  await expect(summary).toContainText("5,895.00");
  await expect(page.getByTestId("items-sub-vat").last()).toBeChecked();
});

test("the items quote shows every item with its price and no contract button", async ({ page }) => {
  await page.goto("/dev/preview/quotations/items");
  await expect(page.getByTestId("items-table").first()).toContainText("DS-2CD2087G2-LU");
  await expect(page.getByTestId("items-cost")).toContainText("575.00");
  await expect(page.getByRole("link", { name: /إنشاء عقد/ })).toHaveCount(0);
});

test("on the client page accepting the items quote signs a simplified contract", async ({ page }) => {
  await page.goto("/dev/preview/portal/quote-items");
  await expect(page.getByText(/موافقتك توقيع على عقد توريد وتركيب/)).toBeVisible();
  await expect(page.getByTestId("items-terms")).toContainText("دفعة مقدمة");
});

test("after acceptance the client sees the simplified contract once", async ({ page }) => {
  await page.goto("/dev/preview/portal/order-items");
  await expect(page.getByTestId("order-document")).toBeVisible();
  await expect(page.getByTestId("items-table")).toHaveCount(1);
  await expect(page.getByText("تحميل العقد PDF")).toBeVisible();
  await expect(page.getByTestId("order-document")).toContainText("عقد توريد وتركيب");
  await expect(page.getByText(/أمر العمل|أمر عمل/)).toHaveCount(0);
});

test("a supply-and-install order in the project file: payments due as the order says, no sheets, no additional works", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-items?tab=payments");
  await expect(page.locator("main")).toContainText("عند الموافقة على العرض");
  await expect(page.locator("main")).not.toContainText("عند توقيع العقد");
  await expect(page.locator("#addenda")).toHaveCount(0);
  await page.goto("/dev/preview/projects/file-items?tab=execution");
  await expect(page.locator("#measurements")).toHaveCount(0);
});
