import { expect, test } from "@playwright/test";

/** Linked pages, batch 1 (owner, Nov 2026): money where it belongs. */
test("contract page: every payment's state, what's received and left, request and record", async ({ page }) => {
  await page.goto("/dev/preview/contracts/detail");
  const card = page.getByTestId("contract-payments");
  await expect(card.getByText("الدفعات", { exact: true })).toBeVisible();
  // the 4 contract payments + the signed sheet's settlement payment + the accepted additional work's own payment
  await expect(card.locator(":scope > ul > li")).toHaveCount(6);
  await expect(card.getByText(/AD-2026-001/)).toBeVisible();
  await expect(card.getByText(/المقبوض .* · المتبقي/)).toBeVisible();
  await expect(card.getByText(/المقبوض .* · الباقي/).first()).toBeVisible();
  await expect(card.getByText(/متأخرة 9 أيام/)).toBeVisible();
  // the state in words (never a missing translation key)
  await expect(card.getByText("مطلوبة", { exact: true }).first()).toBeVisible();
  await expect(card.getByText("لم تُطلب", { exact: true }).first()).toBeVisible();
  await expect(card.getByRole("button", { name: "طلب الدفعة" })).toHaveCount(1);
  await card.getByRole("button", { name: "تسجيل استلام" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("purchases: a supplier not paid yet is marked, filtered and totalled; one project's purchases", async ({ page }) => {
  await page.goto("/dev/preview/purchases");
  await expect(page.getByText("غير مدفوع للمورد", { exact: true })).toHaveCount(1);
  await page.getByRole("link", { name: /غير مدفوعة للمورد \(1\)/ }).click();
  await expect(page).toHaveURL(/unpaid=1/);
  await expect(page.getByTestId("unpaid-total")).toBeVisible();
  await expect(page.locator("ul > li")).toHaveCount(1);
  await page.goto("/dev/preview/purchases?project=C-2026-003");
  await expect(page.getByTestId("purchase-project-filter")).toContainText("C-2026-003");
});

test("client page: value after additions / settlement and the expected delivery", async ({ page }) => {
  await page.goto("/dev/preview/portal/work");
  const head = page.getByTestId("portal-headline");
  await expect(head.getByText("التسليم المتوقع")).toBeVisible();
  await expect(head.getByText(/المدة المتفق عليها/)).toBeVisible();
});

test("contract page says the value the client sees now; the project page shows the same payments", async ({ page }) => {
  await page.goto("/dev/preview/contracts/detail");
  await expect(page.getByTestId("value-now")).toContainText("قيمة العقد الحين");
  await expect(page.getByRole("link", { name: "مشتريات المشروع" })).toHaveAttribute("href", /\/purchases\?project=C-/);
  await page.goto("/dev/preview/projects/detail");
  const p = page.getByTestId("project-payments");
  await expect(p).toBeVisible();
  await expect(p.getByRole("link", { name: "الدفعات في العقد" })).toHaveAttribute("href", /\/projects\/C-.*\?tab=payments#payments$/);
});
