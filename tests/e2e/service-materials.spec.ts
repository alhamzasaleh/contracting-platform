import { expect, test } from "@playwright/test";

/**
 * Owner, Dec 2026: «where is the profit?», «I bought materials that weren't in the quote — does the
 * system learn them?», «the services show no materials».
 */
test("costs: the contract value and the actual profit with its percentage", async ({ page }) => {
  await page.goto("/dev/preview/purchases/costs");
  const line = page.getByTestId("profit-line").first();
  await expect(line).toContainText("قيمة العقد قبل الضريبة");
  await expect(line).toContainText("الربح الفعلي");
  await expect(line).toContainText("%");
  // the second project is losing money
  await expect(page.getByTestId("profit-line").nth(1)).toContainText("خسارة فعلية");
});

test("project page: the profit sits on its cost card", async ({ page }) => {
  await page.goto("/dev/preview/projects/detail");
  await expect(page.getByTestId("profit-line")).toContainText("الربح الفعلي");
});

test("service page: the materials of its pricing template, editable in Pricing", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/services/interior-paint");
  const card = page.getByTestId("service-materials");
  await expect(card).toContainText("المعجون");
  await expect(card).toContainText("دهان الجدران");
  await expect(card.getByRole("link", { name: "تعديل المواد في التسعير" })).toHaveAttribute("href", "/dev/preview/catalogue/calculator?service=interior");
  // the link opens Pricing on that service
  await card.getByRole("link", { name: "تعديل المواد في التسعير" }).click();
  await expect(page.getByText("دهان الجدران").first()).toBeVisible();
});

test("purchase: a material outside the bill of quantities joins the service's template", async ({ page }) => {
  await page.goto("/dev/preview/purchases/edit-draft");
  // the screws line stands for a list line: unlinked, it is outside the bill of quantities
  await page.getByTestId("covers-line").getByRole("button").click();
  await expect(page.getByText("خارج جدول الكميات").first()).toBeVisible();
  await page.getByRole("button", { name: "أضفها لقالب الخدمة" }).first().click();
  await expect(page.getByTestId("added-to-template")).toBeVisible();
});

test("pricing: a template's added material is listed, editable and removable", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/calculator");
  const extras = page.getByTestId("template-extras");
  await expect(extras).toContainText("مواد مضافة من المشتريات");
  await extras.getByRole("button", { name: "إزالة" }).click();
  await expect(page.getByTestId("template-extras")).toHaveCount(0);
});
