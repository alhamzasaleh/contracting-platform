import { expect, test } from "@playwright/test";

/** One page per client (owner, Dec 2026, choice «ب»): all his projects, each opening its own page. */
test("the client's page lists his projects with their names and steps, each opens its page", async ({ page }) => {
  await page.goto("/dev/preview/client-page");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("عبدالله بدر السهلي");
  const rows = page.getByTestId("client-project");
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText("مجلس السهلي");
  await expect(rows.first()).toContainText("عرض سعر بانتظار ردك");
  await expect(rows.nth(1)).toContainText("العقد بانتظار توقيعك");
  await expect(rows.nth(2)).toContainText("تحت التنفيذ");
  await expect(rows.nth(3)).toContainText("في فترة الضمان");
  await rows.first().click();
  await expect(page).toHaveURL(/\/dev\/preview\/portal\/quote$/);
  await page.goto("/dev/preview/client-page/empty");
  await expect(page.getByText("ما فيه مشاريع مرسلة لك بعد.")).toBeVisible();
});

test("staff issue the client's page link from his file", async ({ page }) => {
  await page.goto("/dev/preview/clients/detail");
  const card = page.getByTestId("client-page-link");
  await expect(card).toContainText("صفحة العميل");
  await expect(card).toContainText("فتحها أول مرة");
  await card.getByRole("button", { name: "رابط جديد (يوقف القديم)" }).click();
  await expect(card.getByTestId("client-page-url")).toHaveText("https://lastcoat.sa/c/CL-2026-003/previewtoken0001");
  await expect(card.getByRole("link", { name: "أرسله بالواتساب" })).toBeVisible();
});

test("a malformed client-page link is refused before any lookup", async ({ page }) => {
  await page.goto("/c/CL-2026-001/short");
  await expect(page.getByText("الرابط غير صالح")).toBeVisible();
});
