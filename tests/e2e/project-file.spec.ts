import { expect, test } from "@playwright/test";

/** «ملف المشروع» (owner, Dec 2026): one page, the next step, tabs by state and permission. */
test("the owner's file: what needs action first, then the tabs", async ({ page }) => {
  await page.goto("/dev/preview/projects/file");
  await expect(page.getByTestId("needs")).toBeVisible();
  await expect(page.getByRole("tab")).toHaveText([/الآن/, "التنفيذ", "الدفعات", "العقد", "التكاليف"]);
  await page.getByRole("tab", { name: "الدفعات" }).click();
  await expect(page).toHaveURL(/tab=payments/);
  await expect(page.getByTestId("contract-payments")).toBeVisible();
  await page.getByRole("tab", { name: "العقد" }).click();
  await expect(page.locator("#client-page")).toBeVisible();
});

test("a link to #payments opens the payments tab", async ({ page }) => {
  await page.goto("/dev/preview/projects/file#payments");
  await expect(page.getByTestId("contract-payments")).toBeVisible();
});

test("every document under one button", async ({ page }) => {
  await page.goto("/dev/preview/projects/file");
  await page.getByTestId("file-documents").click();
  await expect(page.getByRole("menuitem", { name: /جدول الكميات/ })).toHaveAttribute("href", /\/print\/contracts\/C-.*\/materials$/);
  await expect(page.getByRole("menuitem", { name: /العقد \(طباعة/ })).toBeVisible();
});

test("the field supervisor: execution only, no amount anywhere", async ({ page }) => {
  await page.goto("/dev/preview/projects/file-field?tab=execution");
  await expect(page.getByRole("tab")).toHaveText([/الآن/, "التنفيذ"]);
  await expect(page.getByTestId("sub-progress").first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("ر.س");
});

test("phones keep the next step under the thumb", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, "phones only");
  await page.goto("/dev/preview/projects/file");
  await expect(page.getByTestId("next-bar")).toBeVisible();
});
