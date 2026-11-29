import { expect, test } from "@playwright/test";

/** Supplier prices (owner, Nov 2026): the material page, the supplier page, specs, delete. */
test("material page: every supplier's price per pack, the preferred one, history, add a price", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products/MT-2026-004");
  await expect(page.getByRole("heading", { name: "دهان جدران داخلي مطفي" })).toBeVisible();
  const pack18 = page.getByTestId("material-pack").first();
  await expect(pack18.getByTestId("supplier-price")).toHaveCount(3);
  await expect(pack18.getByText("المفضّل", { exact: true })).toBeVisible();
  // the preferred supplier is dearer than the cheapest: said
  await expect(pack18.getByText(/المورد المفضّل أغلى من الأرخص/)).toBeVisible();
  await expect(pack18.getByText(/قبل الضريبة/).first()).toBeVisible();
  await pack18.getByRole("button", { name: "سجل الأسعار" }).click();
  await expect(pack18.getByTestId("price-history").locator("li")).toHaveCount(6);
  await expect(pack18.getByText("PO-2026-014")).toBeVisible();
  await pack18.getByRole("button", { name: "إضافة سعر مورد" }).click();
  await expect(page.getByRole("dialog").getByText("السعر شامل الضريبة")).toBeVisible();
  await expect(page.getByRole("dialog").getByLabel("المورد")).toBeVisible();
});

test("material page: a board's specs show as chips; the supplier name links to his page", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products/MT-2026-011");
  for (const chip of ["سماكة 12.5 مم", "مقاوم للرطوبة", "مقاس 120×240 سم"]) await expect(page.getByText(chip, { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "مستودع مواد البناء" }).first().click();
  await expect(page).toHaveURL(/\/catalogue\/suppliers\/SU-2026-002$/);
});

test("supplier page: what he sells, compared with the cheapest, and his history", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers/SU-2026-001");
  await expect(page.getByRole("heading", { name: "مؤسسة الدهانات الحديثة" })).toBeVisible();
  await expect(page.getByTestId("supplier-item")).toHaveCount(2);
  await expect(page.getByText(/فيه مورد أرخص بـ/)).toBeVisible();
  await page.getByTestId("supplier-item").first().getByRole("button", { name: "سجل الأسعار" }).click();
  await expect(page.getByTestId("price-history").locator("li")).toHaveCount(3);
  await expect(page.getByRole("link", { name: /دهان جدران داخلي مطفي/ }).first()).toHaveAttribute("href", "/dev/preview/catalogue/products/MT-2026-004");
});

test("deleting a material asks first and says what goes with it", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/products/MT-2026-004");
  await page.getByRole("button", { name: "حذف المادة" }).click();
  await expect(page.getByRole("dialog").getByText(/تنحذف المادة مع ماركاتها/)).toBeVisible();
});

test("the materials list and the suppliers list open these pages", async ({ page }) => {
  await page.goto("/dev/preview/catalogue/suppliers");
  await expect(page.getByRole("link", { name: "مؤسسة الدهانات الحديثة" })).toHaveAttribute("href", "/dev/preview/catalogue/suppliers/SU-2026-001");
  await page.goto("/dev/preview/catalogue/products");
  await expect(page.locator('a[href^="/dev/preview/catalogue/products/MT-"]').first()).toBeVisible();
});
