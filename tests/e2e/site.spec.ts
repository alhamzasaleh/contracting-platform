import { expect, test } from "@playwright/test";

/*
 * The public site (owner, Nov 2026): «طلب خدمة» checks the form in the browser with the
 * server's own rules, then shows the request number; staff confirm a request on
 * «طلبات الموقع» and land on the booked survey.
 */

test("a visitor sends a service request with a suggested day", async ({ page }) => {
  await page.goto("/dev/preview/site");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "تابع مشروعك" }).first()).toHaveAttribute("href", /^https:\/\/wa\.me\/966552972200\?text=/);
  await expect(page.getByRole("link", { name: "دخول الموظفين" }).first()).toHaveAttribute("href", "/dev/preview/login");

  const send = page.getByRole("button", { name: "أرسل الطلب" });
  await send.click();
  await expect(page.getByText("اختر خدمة وحدة على الأقل")).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);

  await page.getByLabel("الاسم").fill("فهد");
  await page.getByLabel("رقم الجوال").fill("0551110022");
  await page.getByLabel("المدينة").fill("الرياض");
  await page.getByRole("button", { name: "دهانات داخلية" }).click();
  await expect(page.getByRole("button", { name: "دهانات داخلية" })).toHaveAttribute("aria-pressed", "true");
  await send.click();
  await expect(page.getByRole("status")).toContainText("R-2026-004");
});

test("staff confirm a website request and open the booked survey", async ({ page }) => {
  await page.goto("/dev/preview/clients/requests");
  await expect(page.locator("#req-R-2026-003")).toBeVisible();
  // confirmed / rejected ones show under «الكل» only
  await expect(page.locator("#req-R-2026-001")).toHaveCount(0);
  await page.locator("#req-R-2026-003").getByRole("button", { name: "تأكيد وحجز المعاينة" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("رقمه مو مسجّل عندنا، فبننشئ عميلاً جديداً.")).toBeVisible();
  await dialog.getByLabel("الساعة").fill("16:30");
  await dialog.getByRole("button", { name: "تأكيد", exact: true }).click();
  await expect(dialog.getByRole("link", { name: "أرسل له الموعد بالواتساب" })).toHaveAttribute("href", /^https:\/\/wa\.me\/966551110022\?text=.*4%3A30/);
  await expect(dialog.getByRole("link", { name: "افتح المعاينة" })).toHaveAttribute("href", "/dev/preview/clients/CL-2026-003/surveys/SV-2026-004");
  await dialog.getByRole("button", { name: "إغلاق" }).last().click();
  await page.getByRole("radio", { name: "الكل" }).click();
  await expect(page.locator("#req-R-2026-001")).toContainText("أبو محمد العتيبي");
});
